import WebSocket from 'ws';
import type { AddressInfo } from 'node:net';
import { expect } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { ServerMessage } from '../../shared/protocol.js';

export const ADMIN = { email: 'admin@example.com', password: 'correct horse battery staple' };
const DB = process.env.TEST_DATABASE_URL ?? 'postgresql://postgres@127.0.0.1:5432/adicca_test';

export async function startApp() {
  const config = loadConfig({
    NODE_ENV: 'test', DATABASE_URL: DB, PUBLIC_URL: 'http://localhost:5173',
    SUPER_ADMIN_EMAIL: ADMIN.email, SUPER_ADMIN_PASSWORD: ADMIN.password,
    TURN_SECRET: 'x'.repeat(40), TURN_URLS: 'turn:127.0.0.1:3478', STATIC_DIR: '/nonexistent', LOGIN_RATE_LIMIT: '1000',
  });
  // Clean slate for every test file.
  const { createDb } = await import('../src/db.js');
  const db = createDb(DB);
  await db.$executeRawUnsafe('TRUNCATE users, auth_sessions, sessions, session_tokens, session_participants, session_events, audit_logs, system_settings CASCADE');
  const built = await buildApp({ config, db });
  await built.app.listen({ port: 0, host: '127.0.0.1' });
  const base = `127.0.0.1:${(built.app.server.address() as AddressInfo).port}`;
  return { ...built, base };
}

export type TestApp = Awaited<ReturnType<typeof startApp>>;

export async function login(t: TestApp, email = ADMIN.email, password = ADMIN.password) {
  const r = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
  expect(r.statusCode, r.body).toBe(200);
  const c = r.cookies.find((c) => c.name === 'ac_session')!;
  expect(c.httpOnly).toBe(true);
  return `ac_session=${c.value}`;
}

export const H = (cookie: string) => ({ cookie, 'x-adicca-csrf': '1' });

export async function createSession(t: TestApp, cookie: string, extra: Record<string, unknown> = {}) {
  const r = await t.app.inject({ method: 'POST', url: '/api/sessions', headers: H(cookie), payload: { name: 'Test', ...extra } });
  expect(r.statusCode, r.body).toBe(201);
  const body = r.json();
  const token = (u?: string) => u?.split('#t=')[1];
  return { id: body.session.id as string, sender: token(body.senderUrl)!, viewer: token(body.viewerUrl)!, obs: token(body.obsUrl), body };
}

export function client(t: TestApp, cookie?: string) {
  const ws = new WebSocket(`ws://${t.base}/ws`, { origin: 'http://localhost:5173', headers: cookie ? { cookie } : {} });
  const inbox: ServerMessage[] = [];
  ws.on('message', (d) => inbox.push(JSON.parse(d.toString())));
  const opened = new Promise<void>((res) => ws.on('open', () => res()));
  const next = async <K extends ServerMessage['type']>(type: K, timeout = 3000): Promise<Extract<ServerMessage, { type: K }>> => {
    const deadline = Date.now() + timeout;
    for (;;) {
      const i = inbox.findIndex((m) => m.type === type);
      if (i >= 0) return inbox.splice(i, 1)[0] as never;
      if (Date.now() > deadline) throw new Error(`timeout waiting for ${type}; got ${JSON.stringify(inbox)}`);
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  const send = (m: unknown) => ws.send(JSON.stringify(m));
  return { ws, inbox, opened, next, send };
}

export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
