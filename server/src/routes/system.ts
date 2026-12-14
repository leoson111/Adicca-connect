import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import net from 'node:net';
import os from 'node:os';
import type { Ctx } from '../app.js';
import { requireUser } from '../auth.js';
import { settingsSchema } from '../settings.js';
import { splitList } from '../config.js';
import { iceServersFor } from '../turn.js';
import { doc, openapiDocument } from '../openapi.js';

const auditQuery = z.object({
  action: z.string().max(60).optional(),
  userId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(10).max(200).default(50),
});
const turnQuery = z.object({ session: z.string().min(10).max(32) });

const startedAt = Date.now();

function tcpCheck(host: string, port: number, timeoutMs = 2000): Promise<number | null> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const sock = net.connect({ host, port });
    const done = (v: number | null) => { sock.destroy(); resolve(v); };
    sock.setTimeout(timeoutMs, () => done(null));
    sock.once('connect', () => done(Date.now() - t0));
    sock.once('error', () => done(null));
  });
}

export function systemRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, hub, audit, config, sessions } = ctx;
  const admin = requireUser(['SUPER_ADMIN']);
  const staff = requireUser();
  const err = (code: string, message: string) => ({ error: { code, message } });

  doc('GET', '/api/health', { tag: 'System', summary: 'Liveness and database check (public, no details)', auth: 'none' });
  app.get('/api/health', async (_req, reply) => {
    try { await db.$queryRaw`SELECT 1`; return { status: 'ok' }; }
    catch { return reply.code(503).send({ status: 'degraded' }); }
  });

  doc('GET', '/api/system/health', { tag: 'System', summary: 'Detailed server health', auth: 'admin' });
  app.get('/api/system/health', { preHandler: admin }, async () => {
    const t0 = Date.now();
    let dbOk = true;
    try { await db.$queryRaw`SELECT 1`; } catch { dbOk = false; }
    const dbMs = Date.now() - t0;
    const turnUrls = splitList(config.TURN_URLS);
    const turnHost = turnUrls.map((u) => /^turns?:([^:?]+)(?::(\d+))?/.exec(u)).find(Boolean);
    const turnMs = turnHost ? await tcpCheck(turnHost[1], Number(turnHost[2] ?? 3478)) : null;
    const mem = process.memoryUsage();
    return {
      server: { uptimeSec: Math.round((Date.now() - startedAt) / 1000), node: process.version, rssMb: Math.round(mem.rss / 1e6), heapMb: Math.round(mem.heapUsed / 1e6), load: os.loadavg(), cpus: os.cpus().length, freeMemMb: Math.round(os.freemem() / 1e6), totalMemMb: Math.round(os.totalmem() / 1e6) },
      database: { ok: dbOk, latencyMs: dbMs },
      signalling: { sockets: hub.activeSockets(), rooms: hub.activeRooms(), liveSessions: sessions.liveCount() },
      turn: { configured: Boolean(turnUrls.length && config.TURN_SECRET), host: turnHost?.[1] ?? null, reachable: turnMs !== null, latencyMs: turnMs, urls: turnUrls },
      checkedAt: new Date().toISOString(),
    };
  });

  doc('GET', '/api/turn/credentials', { tag: 'System', summary: 'Temporary TURN credentials for a session (also delivered over signalling)', auth: 'staff', query: turnQuery });
  app.get('/api/turn/credentials', { preHandler: staff, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const q = turnQuery.safeParse(req.query);
    if (!q.success) return reply.code(400).send(err('invalid_input', 'session is required'));
    const s = await sessions.getLive(q.data.session);
    if (!s || !sessions.canAccess(req.user, s)) return reply.code(404).send(err('not_found', 'Session not found'));
    return { iceServers: iceServersFor(config, s.publicId), ttlSec: config.TURN_CREDENTIAL_TTL_SEC };
  });

  doc('GET', '/api/settings', { tag: 'Settings', summary: 'System settings', auth: 'staff' });
  app.get('/api/settings', { preHandler: staff }, async () => ({ settings: await ctx.settings.get() }));

  const settingsPatch = settingsSchema.partial();
  doc('PUT', '/api/settings', { tag: 'Settings', summary: 'Update system settings', auth: 'admin', body: settingsPatch });
  app.put('/api/settings', { preHandler: admin }, async (req, reply) => {
    const body = settingsPatch.safeParse(req.body);
    if (!body.success) return reply.code(400).send(err('invalid_input', body.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')));
    const next = await ctx.settings.update(body.data, req.user!.id);
    audit.record(req, { userId: req.user!.id, action: 'settings_updated', targetType: 'settings', metadata: body.data });
    return { settings: next };
  });

  doc('GET', '/api/audit-logs', { tag: 'System', summary: 'Audit log', auth: 'admin', query: auditQuery });
  app.get('/api/audit-logs', { preHandler: admin }, async (req, reply) => {
    const q = auditQuery.safeParse(req.query);
    if (!q.success) return reply.code(400).send(err('invalid_input', 'Invalid query'));
    const where = { action: q.data.action ? { startsWith: q.data.action } : undefined, userId: q.data.userId };
    const [total, rows] = await Promise.all([
      db.auditLog.count({ where }),
      db.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.data.page - 1) * q.data.pageSize, take: q.data.pageSize, include: { user: { select: { name: true, email: true } } } }),
    ]);
    return { total, page: q.data.page, pageSize: q.data.pageSize, logs: rows.map((r) => ({ id: r.id, at: r.createdAt.toISOString(), user: r.user ? `${r.user.name} (${r.user.email})` : null, action: r.action, targetType: r.targetType, targetId: r.targetId, result: r.result, ip: r.ipAddress, metadata: r.metadata })) };
  });

  doc('GET', '/api/openapi.json', { tag: 'System', summary: 'This OpenAPI document', auth: 'none' });
  app.get('/api/openapi.json', async () => openapiDocument(new URL(config.PUBLIC_URL).origin));
}
