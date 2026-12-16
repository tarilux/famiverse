import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetPinFromConsole } from './lib/recovery.js';
import { createKit, seedFamily, type Kit } from './test/kit.js';

describe('Administration', () => {
  let kit: Kit;
  let f: Awaited<ReturnType<typeof seedFamily>>;
  let mamanId: number;
  let maman: string;
  beforeAll(async () => {
    kit = await createKit();
    f = await seedFamily(kit);
    const r = await kit.call('POST', '/api/parents', { cookie: f.papa, body: { firstName: 'Maman', pin: '615283' } });
    expect(r.status).toBe(201);
    mamanId = r.json.parent.id;
    maman = await kit.login(mamanId, '615283');
  });
  afterAll(async () => kit.close());

  const lock = (id: number) => kit.ctx.db.prepare("UPDATE user SET pin_failed_count = 5, pin_locked_until = '2999-01-01T00:00:00Z' WHERE id = ?").run(id);

  it('vue d’ensemble : famille, compteurs, système, appareils connectés', async () => {
    const r = await kit.call('GET', '/api/admin/overview', { cookie: f.papa });
    expect(r.status).toBe(200);
    expect(r.json.family).toMatchObject({ name: 'Test' });
    expect(r.json.counts).toMatchObject({ childrenActive: 2, parents: 2 });
    expect(r.json.system.storage.database).toBeGreaterThan(0);
    expect(r.json.system.jobs.backup).toMatchObject({ time: '03:30' });
    expect(['ready', 'absent', 'simulated', 'disabled']).toContain(r.json.system.printer.state ?? r.json.system.printer);
    const sessions = r.json.sessions as { userId: number; current: boolean }[];
    expect(sessions.filter((s) => s.current)).toHaveLength(1);
    expect(sessions.find((s) => s.current)!.userId).toBe(f.papaId);
    expect(new Set(sessions.map((s) => s.userId))).toEqual(new Set([f.papaId, mamanId, f.linaId, f.adamId]));
  });

  it('un enfant n’a pas accès à l’administration', async () => {
    for (const [m, u] of [['GET', '/api/admin/overview'], ['GET', '/api/admin/check'], ['POST', `/api/admin/users/${f.adamId}/unlock`]] as const) {
      expect((await kit.call(m, u, { cookie: f.lina })).status).toBe(403);
    }
  });

  it('débloquer un enfant bloqué : il peut se reconnecter', async () => {
    lock(f.linaId);
    expect((await kit.call('POST', '/api/auth/login', { body: { userId: f.linaId, pin: '1111' } })).status).toBe(423);
    const o = await kit.call('GET', '/api/admin/overview', { cookie: maman });
    expect(o.json.locked).toEqual([expect.objectContaining({ id: f.linaId, name: 'Lina', fails: 5 })]);
    expect((await kit.call('POST', `/api/admin/users/${f.linaId}/unlock`, { cookie: maman })).status).toBe(200);
    expect((await kit.call('GET', '/api/admin/overview', { cookie: maman })).json.locked).toEqual([]);
    expect((await kit.call('POST', '/api/auth/login', { body: { userId: f.linaId, pin: '1111' } })).status).toBe(200);
    const a = kit.ctx.db.prepare("SELECT actor_id FROM audit_log WHERE action = 'auth.unlock' AND entity_id = ?").get(f.linaId) as { actor_id: number };
    expect(a.actor_id).toBe(mamanId);
  });

  it('sur un autre parent, seul le super administrateur peut agir', async () => {
    lock(f.papaId);
    expect((await kit.call('POST', `/api/admin/users/${f.papaId}/unlock`, { cookie: maman })).json.error.code).toBe('auth.super_admin_only');
    const papaSession = ((await kit.call('GET', '/api/admin/overview', { cookie: maman })).json.sessions as { id: number; userId: number }[])
      .find((s) => s.userId === f.papaId)!;
    expect((await kit.call('POST', `/api/admin/sessions/${papaSession.id}/revoke`, { cookie: maman })).status).toBe(403);
    kit.ctx.db.prepare('UPDATE user SET pin_failed_count = 0, pin_locked_until = NULL WHERE id = ?').run(f.papaId);
    // Le super administrateur, lui, peut débloquer Maman.
    lock(mamanId);
    expect((await kit.call('POST', `/api/admin/users/${mamanId}/unlock`, { cookie: f.papa })).status).toBe(200);
  });

  it('déconnecter un appareil ; impossible de couper sa propre session', async () => {
    const adam2 = await kit.login(f.adamId, '2222');
    expect((await kit.call('GET', '/api/auth/me', { cookie: adam2 })).status).toBe(200);
    const sessions = (await kit.call('GET', '/api/admin/overview', { cookie: f.papa })).json.sessions as { id: number; userId: number; current: boolean }[];
    const latestAdam = sessions.filter((s) => s.userId === f.adamId).sort((a, b) => b.id - a.id)[0];
    expect((await kit.call('POST', `/api/admin/sessions/${latestAdam.id}/revoke`, { cookie: f.papa })).status).toBe(200);
    expect((await kit.call('GET', '/api/auth/me', { cookie: adam2 })).status).toBe(401);
    expect((await kit.call('GET', '/api/auth/me', { cookie: f.adam })).status).toBe(200);
    const own = sessions.find((s) => s.current)!;
    const r = await kit.call('POST', `/api/admin/sessions/${own.id}/revoke`, { cookie: f.papa });
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe('admin.current_session');
  });

  it('contrôle de cohérence : base saine et soldes = registre ; détecte un solde faussé', async () => {
    const ok = await kit.call('GET', '/api/admin/check', { cookie: f.papa });
    expect(ok.json).toMatchObject({ ok: true, integrity: 'ok', foreignKeys: 0 });
    expect(ok.json.balances).toHaveLength(2);
    kit.ctx.db.prepare('UPDATE child_balance SET coins_balance = coins_balance + 7 WHERE child_id = ?').run(f.linaId);
    const bad = await kit.call('GET', '/api/admin/check', { cookie: f.papa });
    expect(bad.json.ok).toBe(false);
    expect(bad.json.balances.find((b: { childId: number }) => b.childId === f.linaId)).toMatchObject({ ok: false, coins: 7, ledgerCoins: 0 });
    kit.ctx.db.prepare('UPDATE child_balance SET coins_balance = coins_balance - 7 WHERE child_id = ?').run(f.linaId);
  });

  it('secours sur le Pi : code oublié remplacé par un code provisoire, profil débloqué, appareils déconnectés', async () => {
    lock(f.papaId);
    const { user, pin } = await resetPinFromConsole(kit.ctx.db, 'papa');
    expect(user.id).toBe(f.papaId);
    expect(pin).toMatch(/^\d{6}$/);
    expect((await kit.call('GET', '/api/auth/me', { cookie: f.papa })).status).toBe(401);
    expect((await kit.call('POST', '/api/auth/login', { body: { userId: f.papaId, pin: '274819' } })).status).toBe(401);
    expect((await kit.call('POST', '/api/auth/login', { body: { userId: f.papaId, pin } })).status).toBe(200);
    await expect(resetPinFromConsole(kit.ctx.db, 'Personne')).rejects.toThrow(/Aucun profil/);
  });
});
