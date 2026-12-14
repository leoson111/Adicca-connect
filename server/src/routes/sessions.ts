import type { FastifyInstance } from 'fastify';
import QRCode from 'qrcode';
import { z } from 'zod';
import type { Ctx } from '../app.js';
import { requireUser, isAdmin } from '../auth.js';
import { adminView } from '../sessions.js';
import { doc } from '../openapi.js';
import type { Prisma } from '../db.js';

const blank = z.literal('').transform(() => undefined);
export const createSessionSchema = z.object({
  name: z.string().trim().min(1, 'Session name is required').max(100),
  clientName: z.string().trim().max(100).optional().or(blank),
  reference: z.string().trim().max(64).optional().or(blank),
  remarks: z.string().trim().max(1000).optional().or(blank),
  quality: z.enum(['low', 'standard', 'high', 'max']).optional(),
  microphoneEnabled: z.boolean().default(true),
  obsEnabled: z.boolean().default(false),
  pin: z.string().regex(/^\d{4,8}$/, 'PIN must be 4 to 8 digits').optional().or(blank),
  inviteExpiresInSec: z.number().int().min(300).max(7 * 86400).optional(),
  maxDurationSec: z.number().int().min(300).max(24 * 3600).optional(),
});

const listQuery = z.object({
  q: z.string().max(100).optional(),
  status: z.enum(['open', 'closed', 'live', 'all']).default('open'),
  createdBy: z.string().uuid().optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  sort: z.enum(['createdAt', 'name', 'status', 'startedAt']).default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
const rotateSchema = z.object({ role: z.enum(['sender', 'viewer', 'obs']) });

const include = { createdBy: { select: { id: true, name: true } } } as const;

export function sessionRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, sessions, hub, audit, config } = ctx;
  const staff = requireUser();
  const origin = new URL(config.PUBLIC_URL).origin;
  const err = (code: string, message: string) => ({ error: { code, message } });

  const links = async (id: string, t: { sender?: string; viewer?: string; obs?: string }) => {
    const senderUrl = t.sender ? `${origin}/share/${id}#t=${t.sender}` : undefined;
    return {
      senderUrl,
      viewerUrl: t.viewer ? `${origin}/view/${id}#t=${t.viewer}` : undefined,
      obsUrl: t.obs ? `${origin}/obs/${id}#t=${t.obs}` : undefined,
      senderQr: senderUrl ? await QRCode.toDataURL(senderUrl, { margin: 1, width: 360 }) : undefined,
    };
  };

  /** Load a session the current user may manage, or reply 404 (never 403, to avoid revealing existence). */
  const load = async (req: { user?: { id: string; role: string } }, publicId: string) => {
    const row = await db.cameraSession.findUnique({ where: { publicId }, include }).catch(() => null);
    if (!row || !(isAdmin(req.user as never) || row.createdById === req.user?.id)) return null;
    return row;
  };

  doc('GET', '/api/sessions', { tag: 'Sessions', summary: 'List sessions with search, filters, sorting and pagination', auth: 'staff', query: listQuery });
  app.get('/api/sessions', { preHandler: staff }, async (req, reply) => {
    const q = listQuery.safeParse(req.query);
    if (!q.success) return reply.code(400).send(err('invalid_input', 'Invalid query'));
    const { page, pageSize, status, sort, order } = q.data;
    const where: Prisma.CameraSessionWhereInput = {};
    if (!isAdmin(req.user)) where.createdById = req.user!.id;
    else if (q.data.createdBy) where.createdById = q.data.createdBy;
    if (status === 'open') where.lifecycle = { in: ['CREATED', 'ACTIVE'] };
    if (status === 'closed') where.lifecycle = { in: ['ENDED', 'EXPIRED'] };
    if (status === 'live') where.AND = [{ lifecycle: { in: ['CREATED', 'ACTIVE'] } }, { connectionState: { in: ['LIVE', 'CONNECTING', 'RECONNECTING'] } }];
    if (q.data.q) {
      const s = q.data.q;
      where.OR = [{ sessionName: { contains: s, mode: 'insensitive' } }, { clientName: { contains: s, mode: 'insensitive' } }, { internalReference: { contains: s, mode: 'insensitive' } }, { publicId: { startsWith: s } }];
    }
    if (q.data.from || q.data.to) where.createdAt = { gte: q.data.from ? new Date(q.data.from) : undefined, lte: q.data.to ? new Date(q.data.to) : undefined };
    const orderBy: Prisma.CameraSessionOrderByWithRelationInput =
      sort === 'name' ? { sessionName: order } : sort === 'status' ? { connectionState: order } : sort === 'startedAt' ? { startedAt: { sort: order, nulls: 'last' } } : { createdAt: order };
    const [total, rows] = await Promise.all([
      db.cameraSession.count({ where }),
      db.cameraSession.findMany({ where, include, orderBy, skip: (page - 1) * pageSize, take: pageSize }),
    ]);
    return { sessions: rows.map((r) => ({ ...adminView(r, sessions.cached(r.publicId)), presence: hub.presence(r.publicId) })), total, page, pageSize };
  });

  doc('GET', '/api/dashboard', { tag: 'Sessions', summary: 'Dashboard summary cards', auth: 'staff' });
  app.get('/api/dashboard', { preHandler: staff }, async (req) => {
    const mine: Prisma.CameraSessionWhereInput = isAdmin(req.user) ? {} : { createdById: req.user!.id };
    const open: Prisma.CameraSessionWhereInput = { ...mine, lifecycle: { in: ['CREATED', 'ACTIVE'] } };
    const tz = config.DISPLAY_TIMEZONE;
    const todayLocal = new Date().toLocaleDateString('en-CA', { timeZone: tz });
    const offsetMin = tzOffsetMinutes(tz);
    const startOfToday = new Date(Date.parse(`${todayLocal}T00:00:00Z`) - offsetMin * 60_000);
    const [active, waiting, live, today, failures] = await Promise.all([
      db.cameraSession.count({ where: open }),
      db.cameraSession.count({ where: { ...open, connectionState: { in: ['WAITING_SENDER', 'SENDER_READY', 'CONNECTING'] } } }),
      db.cameraSession.count({ where: { ...open, connectionState: 'LIVE' } }),
      db.cameraSession.count({ where: { ...mine, createdAt: { gte: startOfToday } } }),
      db.sessionEvent.count({ where: { eventType: 'connection_failed', createdAt: { gte: startOfToday }, session: mine } }),
    ]);
    return { active, waiting, live, today, failures };
  });

  doc('POST', '/api/sessions', { tag: 'Sessions', summary: 'Create a camera session; returns sender, viewer (and OBS) links and a QR code', auth: 'staff', body: createSessionSchema });
  app.post('/api/sessions', { preHandler: staff, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = createSessionSchema.safeParse(req.body ?? {});
    if (!body.success) return reply.code(400).send(err('invalid_input', body.error.issues.map((i) => i.message).join('; ')));
    const settings = await ctx.settings.get();
    const open = await db.cameraSession.count({ where: { createdById: req.user!.id, lifecycle: { in: ['CREATED', 'ACTIVE'] } } });
    if (open >= settings.maxOpenSessionsPerStaff) return reply.code(409).send(err('limit', `You already have ${open} open sessions. End some before creating more.`));
    const d = body.data;
    const created = await sessions.create({
      name: d.name, clientName: d.clientName, reference: d.reference, remarks: d.remarks, pin: d.pin,
      quality: d.quality ?? settings.defaultQuality, microphoneEnabled: d.microphoneEnabled, obsEnabled: d.obsEnabled,
      inviteExpiresInSec: d.inviteExpiresInSec ?? settings.defaultInviteExpirySec, maxDurationSec: d.maxDurationSec ?? settings.defaultMaxDurationSec,
    }, req.user!);
    audit.record(req, { userId: req.user!.id, action: 'session_created', targetType: 'session', targetId: created.row.publicId, metadata: { name: d.name, obs: d.obsEnabled, pin: Boolean(d.pin) } });
    return reply.code(201).send({ session: adminView(created.row, created.session), ...(await links(created.row.publicId, { sender: created.senderToken, viewer: created.viewerToken, obs: created.obsToken })) });
  });

  doc('GET', '/api/sessions/:id', { tag: 'Sessions', summary: 'Session details with events and participants', auth: 'staff', params: ['id'] });
  app.get('/api/sessions/:id', { preHandler: staff }, async (req, reply) => {
    const row = await load(req, (req.params as { id: string }).id);
    if (!row) return reply.code(404).send(err('not_found', 'Session not found'));
    const [events, participants] = await Promise.all([
      db.sessionEvent.findMany({ where: { sessionId: row.id }, orderBy: { createdAt: 'asc' }, take: 500 }),
      db.sessionParticipant.findMany({ where: { sessionId: row.id }, orderBy: { connectedAt: 'asc' }, take: 200 }),
    ]);
    return {
      session: { ...adminView(row, sessions.cached(row.publicId)), presence: hub.presence(row.publicId) },
      events: events.map((e) => ({ at: e.createdAt.toISOString(), type: e.eventType, description: e.eventDescription, actor: e.actor })),
      participants: participants.map((p) => ({ role: p.participantRole.toLowerCase(), deviceType: p.deviceType, browser: p.browser, os: p.os, connectionType: p.connectionType, resolution: p.actualResolution, connectedAt: p.connectedAt.toISOString(), disconnectedAt: p.disconnectedAt?.toISOString() ?? null, status: p.connectionStatus })),
    };
  });

  doc('POST', '/api/sessions/:id/rotate', { tag: 'Sessions', summary: 'Issue a new sender, viewer or OBS link; the old one stops working at once', auth: 'staff', body: rotateSchema, params: ['id'] });
  app.post('/api/sessions/:id/rotate', { preHandler: staff }, async (req, reply) => {
    const row = await load(req, (req.params as { id: string }).id);
    const body = rotateSchema.safeParse(req.body);
    if (!body.success) return reply.code(400).send(err('invalid_input', 'role must be sender, viewer or obs'));
    const s = row ? await sessions.getLive(row.publicId) : null;
    if (!row || !s || !sessions.isJoinable(s)) return reply.code(404).send(err('not_found', 'Session not found or no longer open'));
    const token = await sessions.rotate(s, body.data.role);
    hub.kick(row.publicId, body.data.role);
    audit.record(req, { userId: req.user!.id, action: `link_rotated_${body.data.role}`, targetType: 'session', targetId: row.publicId });
    const fresh = await db.cameraSession.findUniqueOrThrow({ where: { id: row.id }, include });
    return { session: adminView(fresh, s), ...(await links(row.publicId, { [body.data.role]: token })) };
  });

  doc('POST', '/api/sessions/:id/obs/disable', { tag: 'Sessions', summary: 'Revoke OBS access for a session', auth: 'staff', params: ['id'] });
  app.post('/api/sessions/:id/obs/disable', { preHandler: staff }, async (req, reply) => {
    const row = await load(req, (req.params as { id: string }).id);
    const s = row ? await sessions.getLive(row.publicId) : null;
    if (!row || !s) return reply.code(404).send(err('not_found', 'Session not found or no longer open'));
    await sessions.disableObs(s);
    hub.kick(row.publicId, 'obs');
    audit.record(req, { userId: req.user!.id, action: 'obs_disabled', targetType: 'session', targetId: row.publicId });
    return { ok: true };
  });

  doc('POST', '/api/sessions/:id/end', { tag: 'Sessions', summary: 'End a session for all participants and revoke its links', auth: 'staff', params: ['id'] });
  app.post('/api/sessions/:id/end', { preHandler: staff }, async (req, reply) => {
    const row = await load(req, (req.params as { id: string }).id);
    if (!row) return reply.code(404).send(err('not_found', 'Session not found'));
    if (await sessions.end(row.publicId, 'ended', 'ended_by_staff', req.user!.id)) {
      hub.endSession(row.publicId, 'ended_by_staff');
      audit.record(req, { userId: req.user!.id, action: 'session_ended', targetType: 'session', targetId: row.publicId });
    }
    const fresh = await db.cameraSession.findUniqueOrThrow({ where: { id: row.id }, include });
    return { session: adminView(fresh) };
  });
}

function tzOffsetMinutes(tz: string) {
  const now = new Date();
  const local = new Date(now.toLocaleString('en-US', { timeZone: tz }));
  const utc = new Date(now.toLocaleString('en-US', { timeZone: 'UTC' }));
  return Math.round((local.getTime() - utc.getTime()) / 60_000);
}
