import { z } from 'zod';

// All deployment-specific values come from the environment. Nothing about the
// production domain is hard-coded.
const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().default(8080),
  // Public origin of the app, e.g. https://adiccaconnect.com
  PUBLIC_URL: z.string().url().default('http://localhost:5173'),
  ORGANIZATION_NAME: z.string().default('ADICCA'),
  // Admin password for the core build (single operator account).
  ADMIN_PASSWORD: z.string().min(12, 'ADMIN_PASSWORD must be at least 12 characters'),
  // Shared secret with Coturn (use-auth-secret / static-auth-secret).
  TURN_SECRET: z.string().min(32, 'TURN_SECRET must be at least 32 characters').optional(),
  // Comma-separated ICE URLs, e.g. "stun:turn.example.com:3478,turn:turn.example.com:3478?transport=udp,..."
  TURN_URLS: z.string().default(''),
  STUN_URLS: z.string().default('stun:stun.l.google.com:19302'),
  TURN_CREDENTIAL_TTL_SEC: z.coerce.number().int().min(300).default(7200),
  STATIC_DIR: z.string().optional(),
  TRUST_PROXY: z.coerce.boolean().default(false),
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
