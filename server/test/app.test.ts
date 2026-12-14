import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { AddressInfo } from 'node:net';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { ServerMessage } from '../../shared/protocol.js';

const PASSWORD = 'correct horse battery staple';
let ctx: Awaited<ReturnType<typeof buildApp>>;
let base: string;

beforeEach(async () => {
  const config = loadConfig({ NODE_ENV: 'test', ADMIN_PASSWORD: PASSWORD, PUBLIC_URL: 'http://localhost:5173', TURN_SECRET: 'x'.repeat(40), TURN_URLS: 'turn:turn.test:3478', STATIC_DIR: '/nonexistent' });
  ctx = await buildApp({ config });
  await ctx.app.listen({ port: 0, host: '127.0.0.1' });
  base = `127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`;
});
afterEach(async () => { await ctx.app.close(); });

async function login() {
  const r = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: PASSWORD } });
  expect(r.statusCode).toBe(200);
  const c = r.cookies.find((c) => c.name === 'ac_admin')!;
  expect(c.httpOnly).toBe(true);
  return `ac_admin=${c.value}`;
}

async function createSession(cookie: string, extra: Record<string, unknown> = {}) {
  const r = await ctx.app.inject({ method: 'POST', url: '/api/sessions', headers: { cookie, 'x-adicca-csrf': '1' }, payload: { name: 'Test', ...extra } });
  expect(r.statusCode).toBe(201);
  const body = r.json();
  const token = (u: string) => u.split('#t=')[1];
  return { id: body.session.id as string, sender: token(body.senderUrl), viewer: token(body.viewerUrl), body };
}

function client() {
  const ws = new WebSocket(`ws://${base}/ws`, { origin: 'http://localhost:5173' });
  const inbox: ServerMessage[] = [];
  const waiters: Array<() => void> = [];
  ws.on('message', (d) => { inbox.push(JSON.parse(d.toString())); waiters.splice(0).forEach((w) => w()); });
  const opened = new Promise<void>((res) => ws.on('open', () => res()));
  const closed = new Promise<number>((res) => ws.on('close', (code) => res(code)));
  const next = async (type: ServerMessage['type'], timeout = 2000) => {
    const deadline = Date.now() + timeout;
    for (;;) {
      const i = inbox.findIndex((m) => m.type === type);
      if (i >= 0) return inbox.splice(i, 1)[0];
      if (Date.now() > deadline) throw new Error(`timeout waiting for ${type}; got ${JSON.stringify(inbox)}`);
      await new Promise<void>((res) => { waiters.push(res); setTimeout(res, 50); });
    }
  };
  const send = (m: unknown) => ws.send(JSON.stringify(m));
  return { ws, inbox, opened, closed, next, send };
}

describe('admin API', () => {
  it('requires login', async () => {
    const r = await ctx.app.inject({ method: 'GET', url: '/api/sessions' });
    expect(r.statusCode).toBe(401);
  });
  it('rejects a wrong password', async () => {
    const r = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: 'nope' } });
    expect(r.statusCode).toBe(401);
  });
  it('requires the CSRF header on state changes', async () => {
    const cookie = await login();
    const r = await ctx.app.inject({ method: 'POST', url: '/api/sessions', headers: { cookie }, payload: { name: 'x' } });
    expect(r.statusCode).toBe(403);
  });
  it('creates a session with separate sender and viewer tokens and a QR code', async () => {
    const cookie = await login();
    const s = await createSession(cookie);
    expect(s.sender).toBeTruthy();
    expect(s.viewer).toBeTruthy();
    expect(s.sender).not.toBe(s.viewer);
    expect(s.body.senderQr).toMatch(/^data:image\/png;base64,/);
    expect(JSON.stringify(s.body.session)).not.toContain(s.sender);
  });
  it('validates input', async () => {
    const cookie = await login();
    const r = await ctx.app.inject({ method: 'POST', url: '/api/sessions', headers: { cookie, 'x-adicca-csrf': '1' }, payload: { name: '', pin: 'abc' } });
    expect(r.statusCode).toBe(400);
  });
});

describe('signalling authorization', () => {
  it('rejects an invalid token without revealing whether the session exists', async () => {
    const cookie = await login();
    const s = await createSession(cookie);
    const a = client(); await a.opened;
    a.send({ type: 'join', sessionId: s.id, token: 'x'.repeat(43) });
    const e = await a.next('error');
    expect(e).toMatchObject({ code: 'invalid_link' });
    const b = client(); await b.opened;
    b.send({ type: 'join', sessionId: 'doesnotexist123', token: 'x'.repeat(43) });
    expect(await b.next('error')).toEqual(e);
  });

  it('rejects a token from another session (no cross-session access)', async () => {
    const cookie = await login();
    const s1 = await createSession(cookie);
    const s2 = await createSession(cookie);
    const a = client(); await a.opened;
    a.send({ type: 'join', sessionId: s2.id, token: s1.viewer });
    expect(await a.next('error')).toMatchObject({ code: 'invalid_link' });
  });

  it('rejects a websocket from a foreign origin', async () => {
    const ws = new WebSocket(`ws://${base}/ws`, { origin: 'https://evil.example' });
    const code = await new Promise<number>((res) => ws.on('close', (c) => res(c)));
    expect(code).toBe(4003);
  });

  it('relays signalling only between the two peers of one session and starts only after consent', async () => {
    const cookie = await login();
    const s1 = await createSession(cookie);
    const s2 = await createSession(cookie);
    const snd = client(); const vw = client(); const other = client();
    await Promise.all([snd.opened, vw.opened, other.opened]);
    snd.send({ type: 'join', sessionId: s1.id, token: s1.sender, device: { type: 'desktop', browser: 'test', os: 'test' } });
    const j = await snd.next('joined');
    expect(j).toMatchObject({ role: 'sender' });
    if (j.type === 'joined') expect(j.iceServers.some((x) => x.username && x.credential)).toBe(true);
    vw.send({ type: 'join', sessionId: s1.id, token: s1.viewer });
    expect(await vw.next('joined')).toMatchObject({ role: 'viewer', peerPresent: true, peerReady: false });
    other.send({ type: 'join', sessionId: s2.id, token: s2.viewer });
    await other.next('joined');

    // No start before the guest presses Start Sharing.
    await new Promise((r) => setTimeout(r, 150));
    expect(snd.inbox.find((m) => m.type === 'start')).toBeUndefined();

    snd.send({ type: 'ready' });
    await snd.next('start');
    await vw.next('peer-ready');

    snd.send({ type: 'signal', gen: 1, description: { type: 'offer', sdp: 'v=0' } });
    expect(await vw.next('signal')).toMatchObject({ description: { type: 'offer' } });
    await new Promise((r) => setTimeout(r, 150));
    expect(other.inbox.find((m) => m.type === 'signal')).toBeUndefined();

    // Viewer cannot send sender-only messages.
    vw.send({ type: 'ready' });
    vw.send({ type: 'conn', state: 'live' });
    for (let i = 0; i < 40 && ctx.store.get(s1.id)!.connectionState !== 'live'; i++) await new Promise((r) => setTimeout(r, 25));
    expect(ctx.store.get(s1.id)!.connectionState).toBe('live');
    expect(ctx.store.get(s1.id)!.lifecycle).toBe('active');
  });

  it('ending a session notifies peers and invalidates the links', async () => {
    const cookie = await login();
    const s = await createSession(cookie);
    const snd = client(); await snd.opened;
    snd.send({ type: 'join', sessionId: s.id, token: s.sender });
    await snd.next('joined');
    const r = await ctx.app.inject({ method: 'POST', url: `/api/sessions/${s.id}/end`, headers: { cookie, 'x-adicca-csrf': '1' } });
    expect(r.statusCode).toBe(200);
    expect(await snd.next('session-ended')).toMatchObject({ reason: 'ended_by_staff' });
    const again = client(); await again.opened;
    again.send({ type: 'join', sessionId: s.id, token: s.sender });
    expect(await again.next('error')).toMatchObject({ code: 'invalid_link' });
  });

  it('rejects an expired invitation', async () => {
    const cookie = await login();
    const s = await createSession(cookie);
    ctx.store.get(s.id)!.inviteExpiresAt = Date.now() - 1;
    const a = client(); await a.opened;
    a.send({ type: 'join', sessionId: s.id, token: s.sender });
    expect(await a.next('error')).toMatchObject({ code: 'invalid_link' });
  });

  it('enforces the PIN and locks after repeated failures', async () => {
    const cookie = await login();
    const s = await createSession(cookie, { pin: '4321' });
    const a = client(); await a.opened;
    a.send({ type: 'join', sessionId: s.id, token: s.sender });
    expect(await a.next('error')).toMatchObject({ code: 'pin_required' });
    for (let i = 0; i < 4; i++) { a.send({ type: 'join', sessionId: s.id, token: s.sender, pin: '0000' }); expect(await a.next('error')).toMatchObject({ code: 'pin_invalid' }); }
    a.send({ type: 'join', sessionId: s.id, token: s.sender, pin: '0000' });
    expect(await a.next('error')).toMatchObject({ code: 'pin_locked' });
    const b = client(); await b.opened;
    b.send({ type: 'join', sessionId: s.id, token: s.sender, pin: '4321' });
    expect(await b.next('error')).toMatchObject({ code: 'pin_locked' });
  });

  it('rotating the sender token disconnects the old link', async () => {
    const cookie = await login();
    const s = await createSession(cookie);
    const a = client(); await a.opened;
    a.send({ type: 'join', sessionId: s.id, token: s.sender });
    await a.next('joined');
    const r = await ctx.app.inject({ method: 'POST', url: `/api/sessions/${s.id}/rotate`, headers: { cookie, 'x-adicca-csrf': '1' }, payload: { role: 'sender' } });
    expect(r.statusCode).toBe(200);
    expect(await a.next('session-ended')).toMatchObject({ reason: 'revoked' });
    const b = client(); await b.opened;
    b.send({ type: 'join', sessionId: s.id, token: s.sender });
    expect(await b.next('error')).toMatchObject({ code: 'invalid_link' });
  });
});
