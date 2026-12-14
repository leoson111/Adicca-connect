import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** 32 bytes from the OS CSPRNG, base64url. Used for role tokens and login sessions. */
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

/** Short, unguessable public id for URLs (16 random bytes ~ 22 chars). */
export const publicId = () => randomBytes(16).toString('base64url');

export const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** Coturn "TURN REST API" credentials: username = expiry:label, password = base64(HMAC-SHA1(secret, username)). */
export function turnCredentials(secret: string, label: string, ttlSec: number, now = Date.now()) {
  const username = `${Math.floor(now / 1000) + ttlSec}:${label}`;
  const credential = createHmac('sha1', secret).update(username).digest('base64');
  return { username, credential };
}
