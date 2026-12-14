import { hash, verify } from '@node-rs/argon2';
import type { Db } from './db.js';
import type { Config } from './config.js';

// Argon2id with OWASP-recommended parameters (19 MiB, 2 iterations).
const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (p: string) => hash(p, ARGON);
export const verifyPassword = (h: string, p: string) => verify(h, p).catch(() => false);

// A fixed hash so a login for an unknown email costs the same time as a real one.
let dummyHash: Promise<string> | null = null;
export const dummyVerify = async (p: string) => { dummyHash ??= hashPassword('dummy-password-for-timing'); await verifyPassword(await dummyHash, p); };

export const passwordPolicy = (p: string) => p.length >= 12 && p.length <= 200;

export async function bootstrapSuperAdmin(db: Db, config: Config, log: { info: (m: string) => void; warn: (m: string) => void }) {
  const count = await db.user.count();
  if (count > 0) return;
  if (!config.SUPER_ADMIN_EMAIL || !config.SUPER_ADMIN_PASSWORD) {
    log.warn('No users exist. Set SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD to create the first Super Administrator.');
    return;
  }
  await db.user.create({
    data: { email: config.SUPER_ADMIN_EMAIL.toLowerCase(), name: config.SUPER_ADMIN_NAME, role: 'SUPER_ADMIN', passwordHash: await hashPassword(config.SUPER_ADMIN_PASSWORD) },
  });
  log.info(`Created first Super Administrator ${config.SUPER_ADMIN_EMAIL}`);
}

export const publicUser = (u: { id: string; name: string; email: string; role: string; status: string; lastLoginAt: Date | null; createdAt: Date; lockedUntil?: Date | null }) => ({
  id: u.id, name: u.name, email: u.email, role: u.role, status: u.status,
  lastLoginAt: u.lastLoginAt?.toISOString() ?? null, createdAt: u.createdAt.toISOString(),
  locked: Boolean(u.lockedUntil && u.lockedUntil > new Date()),
});
