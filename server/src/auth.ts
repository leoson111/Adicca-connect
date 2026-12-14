import type { FastifyReply, FastifyRequest } from 'fastify';
import { randomToken, safeEqual, sha256 } from './crypto.js';

// Core build: one operator account protected by ADMIN_PASSWORD.
// Login sessions are server-side, referenced by an HttpOnly cookie.
// Phase 2 replaces this with staff accounts (Argon2id) in PostgreSQL.

export const ADMIN_COOKIE = 'ac_admin';
export const CSRF_HEADER = 'x-adicca-csrf';
const SESSION_TTL_MS = 12 * 3600_000;
const LOCK_AFTER = 8;
const LOCK_MS = 15 * 60_000;

export class AdminAuth {
  private sessions = new Map<string, number>(); // sha256(token) -> expiresAt
  private failures = new Map<string, { count: number; lockedUntil: number }>();

  constructor(private password: string) {}

  login(ip: string, password: string, now = Date.now()): { ok: true; token: string } | { ok: false; locked: boolean } {
    const f = this.failures.get(ip);
    if (f && f.lockedUntil > now) return { ok: false, locked: true };
    if (typeof password !== 'string' || !safeEqual(password, this.password)) {
      const count = (f?.count ?? 0) + 1;
      this.failures.set(ip, { count, lockedUntil: count >= LOCK_AFTER ? now + LOCK_MS : 0 });
      return { ok: false, locked: count >= LOCK_AFTER };
    }
    this.failures.delete(ip);
    const token = randomToken();
    this.sessions.set(sha256(token), now + SESSION_TTL_MS);
    return { ok: true, token };
  }

  check(token: string | undefined, now = Date.now()) {
    if (!token) return false;
    const h = sha256(token);
    const exp = this.sessions.get(h);
    if (!exp) return false;
    if (exp < now) { this.sessions.delete(h); return false; }
    this.sessions.set(h, now + SESSION_TTL_MS); // sliding idle expiry
    return true;
  }

  logout(token: string | undefined) { if (token) this.sessions.delete(sha256(token)); }
}

export function requireAdmin(auth: AdminAuth) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    if (!auth.check(req.cookies[ADMIN_COOKIE])) {
      return reply.code(401).send({ error: { code: 'unauthorized', message: 'Sign in required' } });
    }
    // CSRF: state-changing requests must carry a custom header. Browsers cannot
    // add it cross-origin without a CORS preflight, which this API never allows.
    if (req.method !== 'GET' && req.headers[CSRF_HEADER] !== '1') {
      return reply.code(403).send({ error: { code: 'csrf', message: 'Missing CSRF header' } });
    }
  };
}
