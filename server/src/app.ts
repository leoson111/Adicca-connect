import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import QRCode from 'qrcode';
import { z } from 'zod';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Config } from './config.js';
import { SessionStore, adminView } from './sessions.js';
import { AdminAuth, ADMIN_COOKIE, requireAdmin } from './auth.js';
import { SignallingHub } from './signalling.js';

const createSchema = z.object({
  name: z.string().trim().min(1).max(100),
  clientName: z.string().trim().max(100).optional().or(z.literal('').transform(() => undefined)),
  reference: z.string().trim().max(64).optional().or(z.literal('').transform(() => undefined)),
  remarks: z.string().trim().max(1000).optional().or(z.literal('').transform(() => undefined)),
  quality: z.enum(['low', 'standard', 'high', 'max']).default('standard'),
  microphoneEnabled: z.boolean().default(true),
  pin: z.string().regex(/^\d{4,8}$/, 'PIN must be 4 to 8 digits').optional().or(z.literal('').transform(() => undefined)),
  inviteExpiresInSec: z.number().int().min(300).max(7 * 86400).default(3600),
  maxDurationSec: z.number().int().min(300).max(24 * 3600).default(2 * 3600),
});

export interface AppDeps { config: Config; store?: SessionStore }

export async function buildApp({ config, store = new SessionStore() }: AppDeps) {
  const app: FastifyInstance = Fastify({
    trustProxy: config.TRUST_PROXY,
    bodyLimit: 64 * 1024,
    logger: config.NODE_ENV === 'test' ? false : {
      level: 'info',
      // Never log tokens, cookies or credentials.
      redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
      serializers: { req: (r) => ({ method: r.method, url: r.url.split('#')[0].split('?')[0], ip: r.ip }) },
    },
  });

  const auth = new AdminAuth(config.ADMIN_PASSWORD);
  const hub = new SignallingHub(store, config, app.log);
  const publicOrigin = new URL(config.PUBLIC_URL).origin;
  const secureCookie = config.PUBLIC_URL.startsWith('https://');

  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        mediaSrc: ["'self'", 'blob:'],
        connectSrc: ["'self'", publicOrigin.replace(/^http/, 'ws')],
        frameAncestors: ["'none'"],
      },
    },
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginEmbedderPolicy: false,
  });
  await app.register(rateLimit, { global: true, max: 300, timeWindow: '1 minute' });
  await app.register(websocket, { options: { maxPayload: 64 * 1024 } });

  const admin = requireAdmin(auth);
  const err = (code: string, message: string) => ({ error: { code, message } });

  // ---------- health ----------
  app.get('/api/health', async () => ({ status: 'ok', time: new Date().toISOString(), sockets: hub.activeSockets() }));

  // ---------- admin auth ----------
  app.post('/api/auth/login', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (req, reply) => {
    const body = z.object({ password: z.string().max(256) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send(err('invalid_input', 'Password required'));
    const r = auth.login(req.ip, body.data.password);
    if (!r.ok) return reply.code(r.locked ? 429 : 401).send(err(r.locked ? 'locked' : 'invalid_credentials', r.locked ? 'Too many attempts. Try again in 15 minutes.' : 'Incorrect password'));
    reply.setCookie(ADMIN_COOKIE, r.token, { httpOnly: true, secure: secureCookie, sameSite: 'strict', path: '/', maxAge: 12 * 3600 });
    return { ok: true };
  });
  app.post('/api/auth/logout', async (req, reply) => {
    auth.logout(req.cookies[ADMIN_COOKIE]);
    reply.clearCookie(ADMIN_COOKIE, { path: '/' });
    return { ok: true };
  });
  app.get('/api/auth/me', async (req, reply) => {
    if (!auth.check(req.cookies[ADMIN_COOKIE])) return reply.code(401).send(err('unauthorized', 'Sign in required'));
    return { role: 'admin', organization: config.ORGANIZATION_NAME };
  });

  // ---------- sessions (admin) ----------
  const links = (id: string, senderToken?: string, viewerToken?: string) => ({
    senderUrl: senderToken ? `${publicOrigin}/share/${id}#t=${senderToken}` : undefined,
    viewerUrl: viewerToken ? `${publicOrigin}/view/${id}#t=${viewerToken}` : undefined,
  });

  app.post('/api/sessions', { preHandler: admin }, async (req, reply) => {
    const body = createSchema.safeParse(req.body ?? {});
    if (!body.success) return reply.code(400).send(err('invalid_input', body.error.issues.map((i) => i.message).join('; ')));
    const { session, senderToken, viewerToken } = store.create(body.data);
    const l = links(session.id, senderToken, viewerToken);
    const qr = await QRCode.toDataURL(l.senderUrl!, { margin: 1, width: 320 });
    return reply.code(201).send({ session: adminView(session), ...l, senderQr: qr });
  });

  app.get('/api/sessions', { preHandler: admin }, async () => {
    const now = Date.now();
    const all = store.list();
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' });
    return {
      sessions: all.map(adminView),
      summary: {
        active: all.filter((s) => s.lifecycle === 'created' || s.lifecycle === 'active').length,
        waiting: all.filter((s) => s.connectionState === 'waiting_sender' && s.lifecycle !== 'ended' && s.lifecycle !== 'expired').length,
        live: all.filter((s) => s.connectionState === 'live').length,
        today: all.filter((s) => new Date(s.createdAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }) === today).length,
        failures: all.filter((s) => s.connectionState === 'failed').length,
      },
      serverTime: new Date(now).toISOString(),
    };
  });

  app.get('/api/sessions/:id', { preHandler: admin }, async (req, reply) => {
    const s = store.get((req.params as { id: string }).id);
    if (!s) return reply.code(404).send(err('not_found', 'Session not found'));
    return { session: adminView(s) };
  });

  app.post('/api/sessions/:id/rotate', { preHandler: admin }, async (req, reply) => {
    const s = store.get((req.params as { id: string }).id);
    const body = z.object({ role: z.enum(['sender', 'viewer']) }).safeParse(req.body);
    if (!s || !store.isJoinable(s)) return reply.code(404).send(err('not_found', 'Session not found or no longer active'));
    if (!body.success) return reply.code(400).send(err('invalid_input', 'role must be sender or viewer'));
    const t = store.rotate(s, body.data.role);
    hub.kick(s, body.data.role);
    const l = body.data.role === 'sender' ? links(s.id, t) : links(s.id, undefined, t);
    const qr = l.senderUrl ? await QRCode.toDataURL(l.senderUrl, { margin: 1, width: 320 }) : undefined;
    return { session: adminView(s), ...l, senderQr: qr };
  });

  app.post('/api/sessions/:id/end', { preHandler: admin }, async (req, reply) => {
    const s = store.get((req.params as { id: string }).id);
    if (!s) return reply.code(404).send(err('not_found', 'Session not found'));
    if (store.end(s, 'ended', 'ended_by_staff')) hub.endSession(s, 'ended_by_staff');
    return { session: adminView(s) };
  });

  // ---------- signalling ----------
  app.get('/ws', { websocket: true }, (socket, req) => {
    const origin = req.headers.origin;
    const devOk = config.NODE_ENV !== 'production' && origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    if (origin !== publicOrigin && !devOk) {
      app.log.warn({ origin }, 'websocket origin rejected');
      socket.close(4003, 'origin');
      return;
    }
    hub.handle(socket, req.ip);
  });

  // ---------- timers ----------
  const timer = setInterval(() => {
    hub.sweep();
    for (const { session, reason } of store.due()) {
      if (store.end(session, reason === 'expired' ? 'expired' : 'ended', reason)) hub.endSession(session, reason);
    }
    store.prune();
  }, 5_000);
  app.addHook('onClose', async () => clearInterval(timer));

  // ---------- static frontend ----------
  const staticDir = config.STATIC_DIR ?? path.resolve(process.cwd(), '../web/dist');
  if (existsSync(staticDir)) {
    await app.register(fastifyStatic, { root: staticDir, wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api') || req.url.startsWith('/ws')) return reply.code(404).send(err('not_found', 'Not found'));
      return reply.sendFile('index.html');
    });
  }

  return { app, store, hub };
}
