import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureTls, LEAF_DAYS, parseHosts } from './lib/tls.js';
import { createKit, seedFamily, type Kit } from './test/kit.js';

const hasOpenssl = (() => { try { execFileSync('openssl', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fv-tls-')); dirs.push(d); return path.join(d, 'tls'); };
let kit: Kit | null = null;
afterEach(async () => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  await kit?.close(); kit = null;
});

describe('Adresses du certificat', () => {
  it('accepte une adresse IPv4 et des noms, enlève les doublons', () => {
    expect(parseHosts(' 192.168.1.222, monpi ,MonPi.local,monpi')).toEqual(['192.168.1.222', 'monpi', 'monpi.local']);
  });
  it('refuse le vide et les valeurs dangereuses', () => {
    for (const bad of ['', ' , ', '192.168.1.300', 'pi home', 'a,b;rm -rf', '-evil', 'x\nIP:1.2.3.4']) expect(() => parseHosts(bad)).toThrow();
  });
});

describe.skipIf(!hasOpenssl)('Certificat de la maison', () => {
  const HOSTS = ['192.168.1.222', 'monpi', 'localhost', '127.0.0.1'];

  it('crée une autorité et un certificat serveur valables pour iPhone et Android', () => {
    const dir = tmp();
    const { material: m, renewed } = ensureTls(dir, HOSTS);
    expect(renewed).toBe('authority');
    const ca = new crypto.X509Certificate(m.caDer);
    const leaf = new crypto.X509Certificate(m.cert);
    expect(ca.ca).toBe(true);
    expect(leaf.ca).toBe(false);
    expect(leaf.verify(ca.publicKey)).toBe(true);
    expect(leaf.subjectAltName).toContain('IP Address:192.168.1.222');
    expect(leaf.subjectAltName).toContain('DNS:monpi');
    expect(leaf.keyUsage ?? []).toContain('1.3.6.1.5.5.7.3.1'); // serverAuth
    const days = (new Date(leaf.validTo).getTime() - new Date(leaf.validFrom).getTime()) / 86_400_000;
    expect(days).toBeLessThanOrEqual(825);
    expect(Math.round(days)).toBe(LEAF_DAYS);
    expect(m.caFingerprint).toBe(ca.fingerprint256);
    // Clés privées lisibles seulement par FAMIVERSE
    if (process.platform !== 'win32') {
      for (const f of ['ca.key', 'server.key']) expect(fs.statSync(path.join(dir, f)).mode & 0o077).toBe(0);
    }
    // Aucun fichier de travail oublié
    expect(fs.readdirSync(dir).sort()).toEqual(['ca.crt', 'ca.key', 'hosts.json', 'server.crt', 'server.key']);
  });

  it('garde la même autorité ; refait le certificat serveur si les adresses changent ou s’il expire bientôt', () => {
    const dir = tmp();
    const a = ensureTls(dir, HOSTS).material;
    const b = ensureTls(dir, HOSTS);
    expect(b.renewed).toBeNull();
    expect(b.material.cert.equals(a.cert)).toBe(true);

    const c = ensureTls(dir, [...HOSTS, '192.168.1.50']);
    expect(c.renewed).toBe('server');
    expect(c.material.caFingerprint).toBe(a.caFingerprint);
    expect(new crypto.X509Certificate(c.material.cert).subjectAltName).toContain('IP Address:192.168.1.50');

    const soon = new Date(new Date(c.material.notAfter).getTime() - 10 * 86_400_000);
    const d = ensureTls(dir, [...HOSTS, '192.168.1.50'], soon);
    expect(d.renewed).toBe('server');
    expect(d.material.caFingerprint).toBe(a.caFingerprint);
  }, 30_000);

  it('une vraie connexion HTTPS réussit avec le certificat de la maison, et échoue sans lui', async () => {
    const { material: m } = ensureTls(tmp(), HOSTS);
    const server = https.createServer({ key: m.key, cert: m.cert }, (_req, res) => res.end('ok'));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as AddressInfo).port;
    const caPem = new crypto.X509Certificate(m.caDer).toString();
    const get = (opts: https.RequestOptions) => new Promise<string>((ok, ko) => {
      https.get({ host: '127.0.0.1', port, path: '/', ...opts }, (res) => { let s = ''; res.on('data', (c) => { s += c; }); res.on('end', () => ok(s)); }).on('error', ko);
    });
    try {
      expect(await get({ ca: caPem, servername: 'localhost' })).toBe('ok');
      await expect(get({})).rejects.toThrow(/certificate/i);
    } finally { server.close(); }
  });

  it('le certificat se télécharge sans connexion ; l’état HTTPS est réservé aux parents', async () => {
    kit = await createKit();
    const f = await seedFamily(kit);
    // HTTPS éteint
    expect((await kit.call('GET', '/famiverse-maison.crt')).status).toBe(404);
    expect((await kit.call('GET', '/api/system/https', { cookie: f.papa })).json).toMatchObject({ enabled: false });
    // HTTPS allumé
    const { material } = ensureTls(tmp(), HOSTS);
    kit.ctx.tls = material;
    const res = await kit.app.inject({ method: 'GET', url: '/famiverse-maison.crt', headers: { host: 'famiverse.test' } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/x-x509-ca-cert');
    expect(res.rawPayload.equals(material.caDer)).toBe(true);
    expect(res.rawPayload.toString('latin1')).not.toContain('PRIVATE KEY');
    const st = await kit.call('GET', '/api/system/https', { cookie: f.papa });
    expect(st.json).toMatchObject({ enabled: true, hosts: HOSTS, caFingerprint: material.caFingerprint, notAfter: material.notAfter });
    expect((await kit.call('GET', '/api/system/https', { cookie: f.lina })).status).toBe(403);
    expect((await kit.call('GET', '/api/system/https')).status).toBe(401);
  }, 30_000);
});
