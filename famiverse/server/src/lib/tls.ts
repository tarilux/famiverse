// HTTPS sur le réseau de la maison, avec un « certificat de la maison » (autorité locale).
// Le certificat de l'autorité (ca.crt, public) est installé une fois sur chaque appareil ;
// le certificat du serveur est fabriqué et renouvelé tout seul à partir d'elle.
// Les clés privées restent dans <données>/tls (droits 600) et ne sortent jamais du Raspberry Pi.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** Durée du certificat du serveur : iPhone et iPad refusent plus de 825 jours. */
export const LEAF_DAYS = 800;
/** Renouvelé tout seul quand il reste moins de 30 jours. */
export const RENEW_BEFORE_DAYS = 30;
const CA_DAYS = 3650;

export interface TlsMaterial {
  key: Buffer;
  cert: Buffer;
  /** Certificat de l'autorité, format DER (fichier à installer sur les appareils). */
  caDer: Buffer;
  /** Empreinte SHA-256 de l'autorité, pour vérifier le fichier installé. */
  caFingerprint: string;
  caName: string;
  notAfter: string;
  hosts: string[];
}

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const HOSTNAME = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i;

/** « 192.168.1.10, monpi » → liste vérifiée (adresses IPv4 et noms simples uniquement). */
export function parseHosts(s: string): string[] {
  const list = [...new Set(s.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean))];
  if (list.length === 0) throw new Error('TLS_HOSTS vide : indiquez au moins l’adresse du Raspberry Pi.');
  // Une suite de chiffres et de points doit être une vraie adresse IPv4 (192.168.1.300 est refusé).
  for (const h of list) if (IPV4.test(h) ? false : /^[\d.]+$/.test(h) || !HOSTNAME.test(h)) throw new Error(`TLS_HOSTS : « ${h} » n’est ni une adresse IPv4 ni un nom valide.`);
  return list;
}

function openssl(args: string[], cwd: string) {
  execFileSync('openssl', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 });
}

function writeTemp(dir: string, name: string, text: string) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, text, { mode: 0o600 });
  return p;
}

function createAuthority(dir: string, now: Date) {
  const name = `FAMIVERSE - certificat de la maison (${now.toISOString().slice(0, 10)})`;
  const cnf = writeTemp(dir, 'ca.cnf', [
    '[req]', 'prompt = no', 'distinguished_name = dn', 'x509_extensions = ext',
    '[dn]', `CN = ${name}`, 'O = FAMIVERSE',
    '[ext]', 'basicConstraints = critical,CA:TRUE,pathlen:0', 'keyUsage = critical,keyCertSign,cRLSign', 'subjectKeyIdentifier = hash',
  ].join('\n'));
  openssl(['req', '-x509', '-new', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', String(CA_DAYS),
    '-config', cnf, '-keyout', 'ca.key.new', '-out', 'ca.crt.new'], dir);
  fs.chmodSync(path.join(dir, 'ca.key.new'), 0o600);
  fs.renameSync(path.join(dir, 'ca.key.new'), path.join(dir, 'ca.key'));
  fs.renameSync(path.join(dir, 'ca.crt.new'), path.join(dir, 'ca.crt'));
  fs.rmSync(cnf, { force: true });
}

function createServerCert(dir: string, hosts: string[]) {
  const san = hosts.map((h) => (IPV4.test(h) ? `IP:${h}` : `DNS:${h}`)).join(',');
  const req = writeTemp(dir, 'server.cnf', ['[req]', 'prompt = no', 'distinguished_name = dn', '[dn]', 'CN = FAMIVERSE', 'O = FAMIVERSE'].join('\n'));
  const ext = writeTemp(dir, 'server-ext.cnf', [
    'basicConstraints = CA:FALSE', 'keyUsage = critical,digitalSignature,keyEncipherment', 'extendedKeyUsage = serverAuth',
    `subjectAltName = ${san}`, 'subjectKeyIdentifier = hash', 'authorityKeyIdentifier = keyid,issuer',
  ].join('\n'));
  try {
    openssl(['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-config', req, '-keyout', 'server.key.new', '-out', 'server.csr'], dir);
    openssl(['x509', '-req', '-in', 'server.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key', '-set_serial', `0x${crypto.randomBytes(16).toString('hex')}`,
      '-days', String(LEAF_DAYS), '-sha256', '-extfile', ext, '-out', 'server.crt.new'], dir);
    fs.chmodSync(path.join(dir, 'server.key.new'), 0o600);
    fs.renameSync(path.join(dir, 'server.key.new'), path.join(dir, 'server.key'));
    fs.renameSync(path.join(dir, 'server.crt.new'), path.join(dir, 'server.crt'));
    fs.writeFileSync(path.join(dir, 'hosts.json'), JSON.stringify(hosts));
  } finally {
    for (const f of [req, ext, path.join(dir, 'server.csr')]) fs.rmSync(f, { force: true });
  }
}

/**
 * Prépare (ou renouvelle) les certificats. L'autorité est créée une seule fois : la recréer obligerait
 * à la réinstaller sur tous les appareils. Le certificat du serveur est refait s'il manque, s'il expire
 * bientôt, s'il ne vient pas de l'autorité actuelle, ou si la liste des adresses a changé.
 */
export function ensureTls(dir: string, hosts: string[], now = new Date()): { material: TlsMaterial; renewed: 'authority' | 'server' | null } {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const has = (f: string) => fs.existsSync(path.join(dir, f));
  let renewed: 'authority' | 'server' | null = null;
  if (!has('ca.key') || !has('ca.crt')) { createAuthority(dir, now); renewed = 'authority'; }
  const ca = new crypto.X509Certificate(fs.readFileSync(path.join(dir, 'ca.crt')));

  let needServer = renewed === 'authority' || !has('server.key') || !has('server.crt') || !has('hosts.json');
  if (!needServer) {
    const cur = new crypto.X509Certificate(fs.readFileSync(path.join(dir, 'server.crt')));
    const before = JSON.parse(fs.readFileSync(path.join(dir, 'hosts.json'), 'utf8')) as string[];
    const daysLeft = (new Date(cur.validTo).getTime() - now.getTime()) / 86_400_000;
    needServer = daysLeft < RENEW_BEFORE_DAYS || !cur.verify(ca.publicKey) || before.join(',') !== hosts.join(',');
  }
  if (needServer) { createServerCert(dir, hosts); renewed ??= 'server'; }

  const cert = fs.readFileSync(path.join(dir, 'server.crt'));
  const x = new crypto.X509Certificate(cert);
  return {
    renewed,
    material: {
      key: fs.readFileSync(path.join(dir, 'server.key')),
      cert,
      caDer: ca.raw,
      caFingerprint: ca.fingerprint256,
      caName: /CN=([^\n]+)/.exec(ca.subject)?.[1] ?? 'FAMIVERSE',
      notAfter: new Date(x.validTo).toISOString(),
      hosts,
    },
  };
}
