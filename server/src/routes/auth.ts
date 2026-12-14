import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../app.js';
import { AUTH_COOKIE, LOCK_AFTER, LOCK_MS, requireUser } from '../auth.js';
import { dummyVerify, hashPassword, passwordPolicy, publicUser, verifyPassword } from '../users.js';
import { doc } from '../openapi.js';

const loginSchema = z.object({ email: z.string().email().max(254), password: z.string().min(1).max(200) });
const changePasswordSchema = z.object({ currentPassword: z.string().max(200), newPassword: z.string().min(12).max(200) });

export function authRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, auth, audit, config } = ctx;
  const secure = config.PUBLIC_URL.startsWith('https://');
  const err = (code: string, message: string) => ({ error: { code, message } });

  doc('POST', '/api/auth/login', { tag: 'Auth', summary: 'Sign in with email and password', auth: 'none', body: loginSchema });
  app.post('/api/auth/login', { config: { rateLimit: { max: config.LOGIN_RATE_LIMIT, timeWindow: '15 minutes' } } }, async (req, reply) => {
    const body = loginSchema.safeParse(req.body);
    if (!body.success) return reply.code(400).send(err('invalid_input', 'Email and password are required'));
    const email = body.data.email.toLowerCase();
    const user = await db.user.findUnique({ where: { email } });
    const now = new Date();
    if (!user) {
      await dummyVerify(body.data.password);
      audit.record(req, { action: 'login', result: 'DENIED', metadata: { reason: 'unknown_email' } });
      return reply.code(401).send(err('invalid_credentials', 'Incorrect email or password'));
    }
    if (user.lockedUntil && user.lockedUntil > now) {
      audit.record(req, { userId: user.id, action: 'login', result: 'DENIED', metadata: { reason: 'locked' } });
      return reply.code(429).send(err('locked', 'Too many failed attempts. Try again in 15 minutes.'));
    }
    const ok = await verifyPassword(user.passwordHash, body.data.password);
    if (!ok || user.status !== 'ACTIVE') {
      const failed = user.failedLoginCount + 1;
      await db.user.update({ where: { id: user.id }, data: { failedLoginCount: failed, lockedUntil: failed >= LOCK_AFTER ? new Date(now.getTime() + LOCK_MS) : null } });
      audit.record(req, { userId: user.id, action: 'login', result: 'DENIED', metadata: { reason: ok ? 'disabled' : 'bad_password' } });
      return reply.code(401).send(err('invalid_credentials', ok ? 'This account is disabled' : 'Incorrect email or password'));
    }
    await db.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: now } });
    const token = await auth.createSession(user.id, req);
    reply.setCookie(AUTH_COOKIE, token, { httpOnly: true, secure, sameSite: 'strict', path: '/', maxAge: 12 * 3600 });
    audit.record(req, { userId: user.id, action: 'login' });
    return { user: publicUser(user) };
  });

  doc('POST', '/api/auth/logout', { tag: 'Auth', summary: 'Sign out', auth: 'none' });
  app.post('/api/auth/logout', async (req, reply) => {
    await auth.revoke(req.cookies[AUTH_COOKIE]);
    if (req.user) audit.record(req, { userId: req.user.id, action: 'logout' });
    reply.clearCookie(AUTH_COOKIE, { path: '/' });
    return { ok: true };
  });

  doc('GET', '/api/auth/me', { tag: 'Auth', summary: 'Current user', auth: 'staff' });
  app.get('/api/auth/me', { preHandler: requireUser() }, async (req) => {
    const settings = await ctx.settings.get();
    return { user: { id: req.user!.id, name: req.user!.name, email: req.user!.email, role: req.user!.role }, organization: settings.organizationName, settings, timezone: config.DISPLAY_TIMEZONE };
  });

  doc('POST', '/api/auth/password', { tag: 'Auth', summary: 'Change own password', auth: 'staff', body: changePasswordSchema });
  app.post('/api/auth/password', { preHandler: requireUser(), config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (req, reply) => {
    const body = changePasswordSchema.safeParse(req.body);
    if (!body.success || !passwordPolicy(body.data.newPassword)) return reply.code(400).send(err('invalid_input', 'New password must be 12 to 200 characters'));
    const user = await db.user.findUniqueOrThrow({ where: { id: req.user!.id } });
    if (!(await verifyPassword(user.passwordHash, body.data.currentPassword))) return reply.code(400).send(err('invalid_credentials', 'Current password is incorrect'));
    await db.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(body.data.newPassword) } });
    // Sign out other devices.
    await db.authSession.updateMany({ where: { userId: user.id, revokedAt: null, NOT: { id: req.user!.sessionId } }, data: { revokedAt: new Date() } });
    audit.record(req, { userId: user.id, action: 'password_changed', targetType: 'user', targetId: user.id });
    return { ok: true };
  });
}
