import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, H, createSession, login, startApp, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(async () => { await t.app.close(); });

describe('authentication', () => {
  it('bootstraps the first Super Administrator and signs in', async () => {
    const c = await login(t);
    const me = await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: c } });
    expect(me.json().user).toMatchObject({ email: ADMIN.email, role: 'SUPER_ADMIN' });
  });
  it('stores the password with Argon2id, never in plain text', async () => {
    const u = await t.ctx.db.user.findUniqueOrThrow({ where: { email: ADMIN.email } });
    expect(u.passwordHash.startsWith('$argon2id$')).toBe(true);
  });
  it('rejects wrong passwords and unknown emails with the same message', async () => {
    const a = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: ADMIN.email, password: 'wrong-password-123' } });
    const b = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'nobody@example.com', password: 'wrong-password-123' } });
    expect(a.statusCode).toBe(401); expect(b.statusCode).toBe(401);
    expect(a.json()).toEqual(b.json());
  });
  it('requires sign-in and the CSRF header', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/api/sessions' })).statusCode).toBe(401);
    const c = await login(t);
    expect((await t.app.inject({ method: 'POST', url: '/api/sessions', headers: { cookie: c }, payload: { name: 'x' } })).statusCode).toBe(403);
  });
  it('signs out server-side (cookie no longer works)', async () => {
    const c = await login(t);
    await t.app.inject({ method: 'POST', url: '/api/auth/logout', headers: H(c) });
    expect((await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: c } })).statusCode).toBe(401);
  });
  it('writes audit log entries for logins', async () => {
    const n = await t.ctx.db.auditLog.count({ where: { action: 'login' } });
    expect(n).toBeGreaterThan(0);
  });
});

describe('roles and access control', () => {
  let admin: string; let staffA: string; let staffB: string;
  beforeAll(async () => {
    admin = await login(t);
    for (const [name, email] of [['Staff A', 'a@example.com'], ['Staff B', 'b@example.com']]) {
      const r = await t.app.inject({ method: 'POST', url: '/api/users', headers: H(admin), payload: { name, email, password: 'staff-password-123', role: 'STAFF' } });
      expect(r.statusCode, r.body).toBe(201);
    }
    staffA = await login(t, 'a@example.com', 'staff-password-123');
    staffB = await login(t, 'b@example.com', 'staff-password-123');
  });

  it('staff cannot manage users, settings or audit logs', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/api/users', headers: { cookie: staffA } })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'PUT', url: '/api/settings', headers: H(staffA), payload: { organizationName: 'X' } })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: '/api/audit-logs', headers: { cookie: staffA } })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: '/api/system/health', headers: { cookie: staffA } })).statusCode).toBe(403);
  });

  it('staff see only their own sessions; admins see all', async () => {
    const a = await createSession(t, staffA, { name: 'A1' });
    await createSession(t, staffB, { name: 'B1' });
    const listA = (await t.app.inject({ method: 'GET', url: '/api/sessions?status=all', headers: { cookie: staffA } })).json();
    expect(listA.sessions.map((s: { name: string }) => s.name)).toEqual(['A1']);
    const listAdmin = (await t.app.inject({ method: 'GET', url: '/api/sessions?status=all', headers: { cookie: admin } })).json();
    expect(listAdmin.total).toBeGreaterThanOrEqual(2);
    // Staff B cannot read, rotate or end Staff A's session (404, not 403, so existence is not revealed).
    expect((await t.app.inject({ method: 'GET', url: `/api/sessions/${a.id}`, headers: { cookie: staffB } })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'POST', url: `/api/sessions/${a.id}/end`, headers: H(staffB) })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'POST', url: `/api/sessions/${a.id}/rotate`, headers: H(staffB), payload: { role: 'viewer' } })).statusCode).toBe(404);
  });

  it('disabling a user signs them out immediately', async () => {
    const users = (await t.app.inject({ method: 'GET', url: '/api/users', headers: { cookie: admin } })).json().users;
    const b = users.find((u: { email: string }) => u.email === 'b@example.com');
    const r = await t.app.inject({ method: 'PATCH', url: `/api/users/${b.id}`, headers: H(admin), payload: { status: 'DISABLED' } });
    expect(r.statusCode).toBe(200);
    expect((await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: staffB } })).statusCode).toBe(401);
    const relog = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'b@example.com', password: 'staff-password-123' } });
    expect(relog.statusCode).toBe(401);
  });

  it('the last Super Administrator cannot be removed', async () => {
    const me = (await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: admin } })).json().user;
    const r = await t.app.inject({ method: 'PATCH', url: `/api/users/${me.id}`, headers: H(admin), payload: { role: 'STAFF' } });
    expect(r.statusCode).toBe(400);
  });
});

describe('sessions', () => {
  it('creates a session with separate hashed tokens and a QR code', async () => {
    const c = await login(t);
    const s = await createSession(t, c, { obsEnabled: true });
    expect(new Set([s.sender, s.viewer, s.obs]).size).toBe(3);
    expect(s.body.senderQr).toMatch(/^data:image\/png;base64,/);
    const rows = await t.ctx.db.sessionToken.findMany({ where: { session: { publicId: s.id } } });
    expect(rows).toHaveLength(3);
    for (const r of rows) expect([s.sender, s.viewer, s.obs]).not.toContain(r.tokenHash);
  });
  it('validates input', async () => {
    const c = await login(t);
    const r = await t.app.inject({ method: 'POST', url: '/api/sessions', headers: H(c), payload: { name: '', pin: 'abc' } });
    expect(r.statusCode).toBe(400);
  });
  it('applies default settings and records history', async () => {
    const c = await login(t);
    await t.app.inject({ method: 'PUT', url: '/api/settings', headers: H(c), payload: { defaultQuality: 'high', organizationName: 'ADICCA Test' } });
    const s = await createSession(t, c);
    expect(s.body.session.quality).toBe('high');
    await t.app.inject({ method: 'POST', url: `/api/sessions/${s.id}/end`, headers: H(c) });
    const d = (await t.app.inject({ method: 'GET', url: `/api/sessions/${s.id}`, headers: { cookie: c } })).json();
    expect(d.session.lifecycle).toBe('ended');
    expect(d.events.map((e: { type: string }) => e.type)).toEqual(expect.arrayContaining(['created', 'ended']));
    const closed = (await t.app.inject({ method: 'GET', url: '/api/sessions?status=closed', headers: { cookie: c } })).json();
    expect(closed.sessions.some((x: { id: string }) => x.id === s.id)).toBe(true);
  });
  it('dashboard summary and OpenAPI document are served', async () => {
    const c = await login(t);
    const d = (await t.app.inject({ method: 'GET', url: '/api/dashboard', headers: { cookie: c } })).json();
    expect(d).toHaveProperty('active');
    const o = (await t.app.inject({ method: 'GET', url: '/api/openapi.json' })).json();
    expect(o.paths['/api/sessions'].post.requestBody).toBeDefined();
  });
});

describe('rate limiting', () => {
  it('limits login attempts per IP', async () => {
    const { buildApp } = await import('../src/app.js');
    const { loadConfig } = await import('../src/config.js');
    const x = await buildApp({ config: loadConfig({ NODE_ENV: 'test', DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgresql://postgres@127.0.0.1:5432/adicca_test', PUBLIC_URL: 'http://localhost:5173', STATIC_DIR: '/nonexistent', LOGIN_RATE_LIMIT: '3' }) });
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await x.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'z@example.com', password: 'nope-nope-nope' } })).statusCode);
    expect(codes.slice(-1)[0]).toBe(429);
    await x.app.close();
  });
});
