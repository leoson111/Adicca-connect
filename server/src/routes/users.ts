import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../app.js';
import { requireUser } from '../auth.js';
import { hashPassword, publicUser } from '../users.js';
import { doc } from '../openapi.js';

const createUser = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(254),
  role: z.enum(['SUPER_ADMIN', 'STAFF']).default('STAFF'),
  password: z.string().min(12, 'Password must be at least 12 characters').max(200),
});
const updateUser = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  role: z.enum(['SUPER_ADMIN', 'STAFF']).optional(),
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
  password: z.string().min(12, 'Password must be at least 12 characters').max(200).optional(),
  unlock: z.boolean().optional(),
});

export function userRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, audit, auth } = ctx;
  const admin = requireUser(['SUPER_ADMIN']);
  const err = (code: string, message: string) => ({ error: { code, message } });

  doc('GET', '/api/users', { tag: 'Users', summary: 'List staff accounts', auth: 'admin' });
  app.get('/api/users', { preHandler: admin }, async () => {
    const users = await db.user.findMany({ orderBy: [{ status: 'asc' }, { name: 'asc' }] });
    const counts = await db.cameraSession.groupBy({ by: ['createdById'], _count: true });
    const byUser = new Map(counts.map((c) => [c.createdById, c._count]));
    return { users: users.map((u) => ({ ...publicUser(u), sessionCount: byUser.get(u.id) ?? 0 })) };
  });

  doc('POST', '/api/users', { tag: 'Users', summary: 'Create a staff account', auth: 'admin', body: createUser });
  app.post('/api/users', { preHandler: admin }, async (req, reply) => {
    const body = createUser.safeParse(req.body);
    if (!body.success) return reply.code(400).send(err('invalid_input', body.error.issues.map((i) => i.message).join('; ')));
    const email = body.data.email.toLowerCase();
    if (await db.user.findUnique({ where: { email } })) return reply.code(409).send(err('conflict', 'A user with this email already exists'));
    const u = await db.user.create({ data: { name: body.data.name, email, role: body.data.role, passwordHash: await hashPassword(body.data.password) } });
    audit.record(req, { userId: req.user!.id, action: 'user_created', targetType: 'user', targetId: u.id, metadata: { email, role: u.role } });
    return reply.code(201).send({ user: publicUser(u) });
  });

  doc('PATCH', '/api/users/:id', { tag: 'Users', summary: 'Update name, role, status or password; unlock', auth: 'admin', body: updateUser, params: ['id'] });
  app.patch('/api/users/:id', { preHandler: admin }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = updateUser.safeParse(req.body);
    if (!body.success) return reply.code(400).send(err('invalid_input', body.error.issues.map((i) => i.message).join('; ')));
    const target = await db.user.findUnique({ where: { id } }).catch(() => null);
    if (!target) return reply.code(404).send(err('not_found', 'User not found'));
    const self = target.id === req.user!.id;
    if (self && (body.data.role === 'STAFF' || body.data.status === 'DISABLED')) return reply.code(400).send(err('invalid_input', 'You cannot demote or disable your own account'));
    if ((body.data.role === 'STAFF' || body.data.status === 'DISABLED') && target.role === 'SUPER_ADMIN') {
      const admins = await db.user.count({ where: { role: 'SUPER_ADMIN', status: 'ACTIVE' } });
      if (admins <= 1) return reply.code(400).send(err('invalid_input', 'At least one active Super Administrator is required'));
    }
    const u = await db.user.update({
      where: { id },
      data: {
        name: body.data.name, role: body.data.role, status: body.data.status,
        ...(body.data.password ? { passwordHash: await hashPassword(body.data.password) } : {}),
        ...(body.data.unlock ? { failedLoginCount: 0, lockedUntil: null } : {}),
      },
    });
    if (body.data.status === 'DISABLED' || body.data.password || body.data.role) await auth.revokeAllFor(id);
    const changes = Object.fromEntries(Object.entries(body.data).filter(([k, v]) => v !== undefined && k !== 'password'));
    audit.record(req, { userId: req.user!.id, action: 'user_updated', targetType: 'user', targetId: id, metadata: { ...changes, passwordReset: Boolean(body.data.password) } });
    return { user: publicUser(u) };
  });

  doc('POST', '/api/users/:id/logout', { tag: 'Users', summary: 'Force sign-out of all devices', auth: 'admin', params: ['id'] });
  app.post('/api/users/:id/logout', { preHandler: admin }, async (req) => {
    const { id } = req.params as { id: string };
    await auth.revokeAllFor(id);
    audit.record(req, { userId: req.user!.id, action: 'user_forced_logout', targetType: 'user', targetId: id });
    return { ok: true };
  });
}
