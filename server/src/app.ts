import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Config } from './config.js';
import { createDb, type Db } from './db.js';
import { SessionService } from './sessions.js';
import { AuthService, AUTH_COOKIE, authHook } from './auth.js';
import { SignallingHub } from './signalling.js';
import { SettingsService } from './settings.js';
import { AuditService } from './audit.js';
import { bootstrapSuperAdmin } from './users.js';
import { authRoutes } from './routes/auth.js';
import { userRoutes } from './routes/users.js';
import { sessionRoutes } from './routes/sessions.js';
import { systemRoutes } from './routes/system.js';

export interface Ctx {
  config: Config;
  db: Db;
  auth: AuthService;
  sessions: SessionService;
  hub: SignallingHub;
  settings: SettingsService;
  audit: AuditService;
}

export async function buildApp({ config, db = createDb(config.DATABASE_URL) }: { config: Config; db?: Db }) {
  const app: FastifyInstance = Fastify({
    trustProxy: config.TRUST_PROXY,
    bodyLimit: 64 * 1024,
    logger: config.NODE_ENV === 'test' ? false : {
      level: 'info',
      // Never log tokens, cookies or credentials. URLs are logged without query strings.
      redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
      serializers: { req: (r) => ({ method: r.method, url: r.url.split('?')[0], ip: r.ip }) },
    },
  });

  const settings = new SettingsService(db);
  const audit = new AuditService(db, app.log);
  const auth = new AuthService(db);
  const sessions = new SessionService(db, app.log);
  const hub = new SignallingHub(sessions, config, async () => (await settings.get()).organizationName, app.log);
  const ctx: Ctx = { config, db, auth, sessions, hub, settings, audit };

  await bootstrapSuperAdmin(db, config, app.log);
  await sessions.recoverAfterRestart();

  const publicOrigin = new URL(config.PUBLIC_URL).origin;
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
  await app.register(rateLimit, { global: true, max: 600, timeWindow: '1 minute' });
  await app.register(websocket, { options: { maxPayload: 64 * 1024 } });
  app.addHook('onRequest', authHook(auth));

  authRoutes(app, ctx);
  userRoutes(app, ctx);
  sessionRoutes(app, ctx);
  systemRoutes(app, ctx);

  // ---------- signalling ----------
  app.get('/ws', { websocket: true }, (socket, req) => {
    const origin = req.headers.origin;
    const devOk = config.NODE_ENV !== 'production' && origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    if (origin !== publicOrigin && !devOk && !(origin && config.EXTRA_WS_ORIGINS.includes(origin))) {
      app.log.warn({ origin }, 'websocket origin rejected');
      socket.close(4003, 'origin');
      return;
    }
    hub.handle(socket, req.ip, req.user ?? null);
  });
  void AUTH_COOKIE;

  // ---------- timers ----------
  const tick = setInterval(async () => {
    hub.sweep();
    try {
      for (const { publicId, reason } of await sessions.due()) {
        if (await sessions.end(publicId, reason === 'expired' ? 'expired' : 'ended', reason)) hub.endSession(publicId, reason);
      }
    } catch (err) { app.log.error({ err }, 'expiry sweep failed'); }
  }, 5_000);
  const daily = setInterval(async () => {
    try { const s = await settings.get(); await sessions.purge(s.sessionDataRetentionDays, s.auditRetentionDays); }
    catch (err) { app.log.error({ err }, 'retention purge failed'); }
  }, 6 * 3600_000);
  app.addHook('onClose', async () => { clearInterval(tick); clearInterval(daily); await db.$disconnect(); });

  // ---------- static frontend ----------
  const staticDir = config.STATIC_DIR ?? path.resolve(process.cwd(), '../web/dist');
  if (existsSync(staticDir)) {
    await app.register(fastifyStatic, { root: staticDir, wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api') || req.url.startsWith('/ws')) return reply.code(404).send({ error: { code: 'not_found', message: 'Not found' } });
      // The OBS page must be embeddable by OBS; everything else keeps frame-ancestors 'none'.
      return reply.sendFile('index.html');
    });
  }

  return { app, ctx };
}
