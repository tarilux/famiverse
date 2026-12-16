import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultGateway, trustedProxy } from './lib/proxy.js';
import { createKit, HOST, seedFamily, type Kit } from './test/kit.js';

const GW = '172.22.0.1';
let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
beforeAll(async () => { kit = await createKit({ trustedProxy: GW }); f = await seedFamily(kit); }, 60_000);
afterAll(async () => kit.close());

const login = (pin: string, remoteAddress: string, forwarded?: string, userId = 999) => kit.app.inject({
  method: 'POST', url: '/api/auth/login', remoteAddress, headers: { host: HOST, ...(forwarded ? { 'x-forwarded-for': forwarded } : {}) }, payload: { userId, pin },
});

describe('Accès à distance (Tailscale)', () => {
  it('lit la passerelle du conteneur', () => {
    const route = 'Iface\tDestination\tGateway \tFlags\neth0\t00000000\t010016AC\t0003\neth0\t000016AC\t00000000\t0001\n';
    expect(defaultGateway(route)).toBe(GW);
    expect(defaultGateway('Iface\tDestination\tGateway\n')).toBeNull();
    expect(trustedProxy(undefined)).toBeNull();
    expect(trustedProxy('10.0.0.1')).toBe('10.0.0.1');
  });

  it('trop de codes faux depuis un téléphone distant ne bloquent que ce téléphone', async () => {
    for (let i = 0; i < 20; i++) expect((await login('0000', GW, '100.88.1.1')).statusCode).toBe(401);
    expect((await login('0000', GW, '100.88.1.1')).statusCode).toBe(429);
    expect((await login('274819', GW, '100.88.1.2', f.papaId)).statusCode).toBe(200);
    expect((await login('274819', '192.168.1.50', undefined, f.papaId)).statusCode).toBe(200);
  });

  it('un appareil de la maison ne peut pas se cacher derrière une fausse adresse', async () => {
    for (let i = 0; i < 20; i++) await login('0000', '192.168.1.60', `100.99.0.${i}`);
    expect((await login('0000', '192.168.1.60', '100.99.0.200')).statusCode).toBe(429);
    expect((await login('0000', GW, '100.99.0.5')).statusCode).toBe(401);
    // Seule la dernière adresse, ajoutée par Tailscale, compte.
    expect((await login('0000', GW, '100.99.0.7, 100.88.1.1')).statusCode).toBe(429);
  });
});
