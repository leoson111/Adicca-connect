import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Db, UserRole } from './db.js';
import { randomToken, sha256 } from './crypto.js';

export const AUTH_COOKIE = 'ac_session';
export const CSRF_HEADER = 'x-adicca-csrf';
const IDLE_MS = 12 * 3600_000;
export const LOCK_AFTER = 8;
export const LOCK_MS = 15 * 60_000;

export interface AuthUser { id: string; name: string; email: string; role: UserRole; sessionId: string }

declare module 'fastify' {
  interface FastifyRequest { user?: AuthUser }
}

export class AuthService {
  constructor(private db: Db) {}

  async createSession(userId: string, req: FastifyRequest) {
    const token = randomToken();
    await this.db.authSession.create({
      data: { userId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + IDLE_MS), ipAddress: req.ip, userAgent: req.headers['user-agent']?.slice(0, 400) },
    });
    return token;
  }

  /** Resolve the signed-in user from the cookie; extends idle expiry. */
  async resolve(token: string | undefined): Promise<AuthUser | null> {
    if (!token || token.length < 20) return null;
    const s = await this.db.authSession.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
    const now = new Date();
    if (!s || s.revokedAt || s.expiresAt < now || s.user.status !== 'ACTIVE') return null;
    if (s.expiresAt.getTime() - now.getTime() < IDLE_MS - 60_000) {
      await this.db.authSession.update({ where: { id: s.id }, data: { expiresAt: new Date(now.getTime() + IDLE_MS) } });
    }
    return { id: s.user.id, name: s.user.name, email: s.user.email, role: s.user.role, sessionId: s.id };
  }

  async revoke(token: string | undefined) {
    if (!token) return;
    await this.db.authSession.updateMany({ where: { tokenHash: sha256(token), revokedAt: null }, data: { revokedAt: new Date() } });
  }

  async revokeAllFor(userId: string) {
    await this.db.authSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }
}

const err = (code: string, message: string) => ({ error: { code, message } });

/** Attach req.user when a valid cookie is present. */
export function authHook(auth: AuthService) {
  return async (req: FastifyRequest) => {
    const u = await auth.resolve(req.cookies?.[AUTH_COOKIE]);
    if (u) req.user = u;
  };
}

export function requireUser(roles?: UserRole[]) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.user) return reply.code(401).send(err('unauthorized', 'Sign in required'));
    if (roles && !roles.includes(req.user.role)) return reply.code(403).send(err('forbidden', 'You do not have permission for this action'));
    // CSRF: state-changing requests must carry a custom header. Browsers cannot add it
    // cross-origin without a CORS preflight, which this API never allows.
    if (req.method !== 'GET' && req.headers[CSRF_HEADER] !== '1') return reply.code(403).send(err('csrf', 'Missing CSRF header'));
  };
}

export const isAdmin = (u?: AuthUser) => u?.role === 'SUPER_ADMIN';
