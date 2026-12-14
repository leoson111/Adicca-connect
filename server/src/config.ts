import { z } from 'zod';

// All deployment-specific values come from the environment. Nothing about the
// production domain is hard-coded.
const bool = z.union([z.boolean(), z.string()]).transform((v) => v === true || v === 'true' || v === '1').default(false);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().default(8080),
  PUBLIC_URL: z.string().url().default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  // First Super Administrator, created only when the users table is empty.
  SUPER_ADMIN_EMAIL: z.string().email().optional(),
  SUPER_ADMIN_PASSWORD: z.string().min(12, 'SUPER_ADMIN_PASSWORD must be at least 12 characters').optional(),
  SUPER_ADMIN_NAME: z.string().default('Super Administrator'),
  // Shared secret with Coturn (static-auth-secret).
  TURN_SECRET: z.string().min(32, 'TURN_SECRET must be at least 32 characters').optional(),
  TURN_URLS: z.string().default(''),
  STUN_URLS: z.string().default('stun:stun.l.google.com:19302'),
  TURN_CREDENTIAL_TTL_SEC: z.coerce.number().int().min(300).default(7200),
  STATIC_DIR: z.string().optional(),
  TRUST_PROXY: bool,
  // Login attempts per IP per 15 minutes.
  LOGIN_RATE_LIMIT: z.coerce.number().int().min(1).default(10),
  DISPLAY_TIMEZONE: z.string().default('Asia/Kuala_Lumpur'),
  // Extra WebSocket origins to accept (comma separated). Only for proxies that rewrite
  // the Origin header, such as GitHub Codespaces port forwarding. Leave empty in production.
  EXTRA_WS_ORIGINS: z.string().default('').transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration:\n${issues}`);
  }
  return parsed.data;
}

export function splitList(v: string): string[] {
  return v.split(',').map((s) => s.trim()).filter(Boolean);
}
