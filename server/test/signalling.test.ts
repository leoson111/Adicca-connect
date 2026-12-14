import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { H, client, createSession, login, startApp, wait, type TestApp } from './helpers.js';

let t: TestApp; let admin: string;
beforeAll(async () => { t = await startApp(); admin = await login(t); });
afterAll(async () => { await t.app.close(); });

describe('signalling authorization', () => {
  it('an invalid token and an unknown session get the identical answer', async () => {
    const s = await createSession(t, admin);
    const a = client(t); await a.opened;
    a.send({ type: 'join', sessionId: s.id, token: 'x'.repeat(43) });
    const e = await a.next('error');
    expect(e).toMatchObject({ code: 'invalid_link' });
    const b = client(t); await b.opened;
    b.send({ type: 'join', sessionId: 'doesnotexist123', token: 'x'.repeat(43) });
    expect(await b.next('error')).toEqual(e);
  });

  it('a token from another session is rejected (no cross-session access)', async () => {
    const s1 = await createSession(t, admin); const s2 = await createSession(t, admin);
    const a = client(t); await a.opened;
    a.send({ type: 'join', sessionId: s2.id, token: s1.viewer });
    expect(await a.next('error')).toMatchObject({ code: 'invalid_link' });
  });

  it('a websocket from a foreign origin is rejected', async () => {
    const ws = new WebSocket(`ws://${t.base}/ws`, { origin: 'https://evil.example' });
    expect(await new Promise<number>((res) => ws.on('close', (c) => res(c)))).toBe(4003);
  });

  it('anonymous viewers without a token are rejected; signed-in owners may view', async () => {
    const s = await createSession(t, admin);
    const anon = client(t); await anon.opened;
    anon.send({ type: 'join', sessionId: s.id });
    expect(await anon.next('error')).toMatchObject({ code: 'invalid_link' });
    const staff = client(t, admin); await staff.opened;
    staff.send({ type: 'join', sessionId: s.id });
    expect(await staff.next('joined')).toMatchObject({ role: 'viewer' });
  });

  it('a signed-in staff member cannot view another staff member\'s session', async () => {
    await t.app.inject({ method: 'POST', url: '/api/users', headers: H(admin), payload: { name: 'Other', email: 'other@example.com', password: 'staff-password-123' } });
    const other = await login(t, 'other@example.com', 'staff-password-123');
    const s = await createSession(t, admin);
    const c = client(t, other); await c.opened;
    c.send({ type: 'join', sessionId: s.id });
    expect(await c.next('error')).toMatchObject({ code: 'invalid_link' });
  });

  it('relays only within one session, starts only after consent, and Live needs a media report', async () => {
    const s1 = await createSession(t, admin); const s2 = await createSession(t, admin);
    const snd = client(t); const vw = client(t); const other = client(t);
    await Promise.all([snd.opened, vw.opened, other.opened]);
    snd.send({ type: 'join', sessionId: s1.id, token: s1.sender, device: { type: 'desktop', browser: 'test', os: 'test' } });
    const j = await snd.next('joined');
    expect(j.role).toBe('sender');
    expect(j.iceServers.some((x) => x.username && x.credential)).toBe(true);
    vw.send({ type: 'join', sessionId: s1.id, token: s1.viewer });
    expect(await vw.next('joined')).toMatchObject({ role: 'viewer', peers: ['sender'], senderReady: false });
    other.send({ type: 'join', sessionId: s2.id, token: s2.viewer });
    await other.next('joined');

    await wait(150);
    expect(snd.inbox.find((m) => m.type === 'start')).toBeUndefined();

    snd.send({ type: 'ready' });
    expect(await snd.next('start')).toMatchObject({ peer: 'viewer' });
    await vw.next('peer-ready');
    expect(t.ctx.sessions.cached(s1.id)!.connectionState).toBe('connecting');

    snd.send({ type: 'signal', gen: 1, to: 'viewer', description: { type: 'offer', sdp: 'v=0' } });
    expect(await vw.next('signal')).toMatchObject({ from: 'sender', description: { type: 'offer' } });
    await wait(150);
    expect(other.inbox.find((m) => m.type === 'signal')).toBeUndefined();

    vw.send({ type: 'ready' }); // ignored: sender-only
    vw.send({ type: 'conn', state: 'live' });
    for (let i = 0; i < 50 && t.ctx.sessions.cached(s1.id)?.connectionState !== 'live'; i++) await wait(20);
    expect(t.ctx.sessions.cached(s1.id)!.connectionState).toBe('live');
    await wait(100);
    const row = await t.ctx.db.cameraSession.findUniqueOrThrow({ where: { publicId: s1.id } });
    expect(row.lifecycle).toBe('ACTIVE');
    expect(row.startedAt).not.toBeNull();

    // Guest stops: sender-ready cleared, no automatic restart.
    snd.send({ type: 'stopped' });
    await vw.next('peer-stopped');
    await wait(100);
    expect(t.ctx.sessions.cached(s1.id)!.senderReady).toBe(false);
  });

  it('OBS endpoint works only when enabled and is revocable', async () => {
    const s = await createSession(t, admin, { obsEnabled: true });
    const snd = client(t); const obs = client(t);
    await Promise.all([snd.opened, obs.opened]);
    snd.send({ type: 'join', sessionId: s.id, token: s.sender });
    expect((await snd.next('joined')).session.obsEnabled).toBe(true);
    snd.send({ type: 'ready' });
    obs.send({ type: 'join', sessionId: s.id, token: s.obs });
    expect(await obs.next('joined')).toMatchObject({ role: 'obs' });
    expect(await snd.next('start')).toMatchObject({ peer: 'obs' });
    await t.app.inject({ method: 'POST', url: `/api/sessions/${s.id}/obs/disable`, headers: H(admin) });
    expect(await obs.next('session-ended')).toMatchObject({ reason: 'revoked' });
    const again = client(t); await again.opened;
    again.send({ type: 'join', sessionId: s.id, token: s.obs });
    expect(await again.next('error')).toMatchObject({ code: 'invalid_link' });
  });

  it('ending a session notifies everyone and invalidates the links', async () => {
    const s = await createSession(t, admin);
    const snd = client(t); await snd.opened;
    snd.send({ type: 'join', sessionId: s.id, token: s.sender });
    await snd.next('joined');
    await t.app.inject({ method: 'POST', url: `/api/sessions/${s.id}/end`, headers: H(admin) });
    expect(await snd.next('session-ended')).toMatchObject({ reason: 'ended_by_staff' });
    const again = client(t); await again.opened;
    again.send({ type: 'join', sessionId: s.id, token: s.sender });
    expect(await again.next('error')).toMatchObject({ code: 'invalid_link' });
  });

  it('expired invitations are rejected and expire automatically', async () => {
    const s = await createSession(t, admin);
    await t.ctx.db.cameraSession.update({ where: { publicId: s.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    t.ctx.sessions.cached(s.id)!.expiresAt = Date.now() - 1000;
    const a = client(t); await a.opened;
    a.send({ type: 'join', sessionId: s.id, token: s.sender });
    expect(await a.next('error')).toMatchObject({ code: 'invalid_link' });
    for (let i = 0; i < 80; i++) {
      const r = await t.ctx.db.cameraSession.findUniqueOrThrow({ where: { publicId: s.id } });
      if (r.lifecycle === 'EXPIRED') return;
      await wait(100);
    }
    throw new Error('session was not marked expired');
  });

  it('PIN is enforced with lockout after 5 wrong attempts', async () => {
    const s = await createSession(t, admin, { pin: '4321' });
    const a = client(t); await a.opened;
    a.send({ type: 'join', sessionId: s.id, token: s.sender });
    expect(await a.next('error')).toMatchObject({ code: 'pin_required' });
    for (let i = 0; i < 4; i++) { a.send({ type: 'join', sessionId: s.id, token: s.sender, pin: '0000' }); expect(await a.next('error')).toMatchObject({ code: 'pin_invalid' }); }
    a.send({ type: 'join', sessionId: s.id, token: s.sender, pin: '0000' });
    expect(await a.next('error')).toMatchObject({ code: 'pin_locked' });
    const b = client(t); await b.opened;
    b.send({ type: 'join', sessionId: s.id, token: s.sender, pin: '4321' });
    expect(await b.next('error')).toMatchObject({ code: 'pin_locked' });
  });

  it('rotating the sender link disconnects and invalidates the old one', async () => {
    const s = await createSession(t, admin);
    const a = client(t); await a.opened;
    a.send({ type: 'join', sessionId: s.id, token: s.sender });
    await a.next('joined');
    const r = await t.app.inject({ method: 'POST', url: `/api/sessions/${s.id}/rotate`, headers: H(admin), payload: { role: 'sender' } });
    expect(r.statusCode).toBe(200);
    expect(r.json().senderUrl).toContain('#t=');
    expect(await a.next('session-ended')).toMatchObject({ reason: 'revoked' });
    const b = client(t); await b.opened;
    b.send({ type: 'join', sessionId: s.id, token: s.sender });
    expect(await b.next('error')).toMatchObject({ code: 'invalid_link' });
  });

  it('a session survives a server restart (links keep working)', async () => {
    const s = await createSession(t, admin);
    const { buildApp } = await import('../src/app.js');
    const { loadConfig } = await import('../src/config.js');
    // A second, freshly started server instance on the same database.
    const fresh = await buildApp({ config: loadConfig({ NODE_ENV: 'test', DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgresql://postgres@127.0.0.1:5432/adicca_test', PUBLIC_URL: 'http://localhost:5173', STATIC_DIR: '/nonexistent' }) });
    expect(await fresh.ctx.sessions.authorizeToken(s.id, s.sender)).toMatchObject({ role: 'sender' });
    expect(await fresh.ctx.sessions.authorizeToken(s.id, s.viewer)).toMatchObject({ role: 'viewer' });
    await fresh.app.close();
  });
});
