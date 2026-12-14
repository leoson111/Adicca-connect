import { z } from 'zod';
import type { Db } from './db.js';

// Non-secret, editable settings. Secrets never go here; they stay in environment variables.
export const settingsSchema = z.object({
  organizationName: z.string().trim().min(1).max(80).default('CIDB KYC'),
  defaultQuality: z.enum(['low', 'standard', 'high', 'max']).default('standard'),
  defaultInviteExpirySec: z.number().int().min(300).max(7 * 86400).default(3600),
  defaultMaxDurationSec: z.number().int().min(300).max(24 * 3600).default(7200),
  maxOpenSessionsPerStaff: z.number().int().min(1).max(100).default(20),
  sessionDataRetentionDays: z.number().int().min(7).max(3650).default(365),
  auditRetentionDays: z.number().int().min(30).max(3650).default(730),
});
export type Settings = z.infer<typeof settingsSchema>;

export class SettingsService {
  private cache: Settings | null = null;
  constructor(private db: Db) {}

  async get(): Promise<Settings> {
    if (this.cache) return this.cache;
    const rows = await this.db.systemSetting.findMany();
    const raw: Record<string, unknown> = {};
    for (const r of rows) raw[r.settingKey] = r.settingValue;
    const parsed = settingsSchema.safeParse(raw);
    this.cache = parsed.success ? parsed.data : settingsSchema.parse({});
    return this.cache;
  }

  async update(patch: Partial<Settings>, userId: string) {
    const next = settingsSchema.parse({ ...(await this.get()), ...patch });
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) continue;
      await this.db.systemSetting.upsert({
        where: { settingKey: k },
        create: { settingKey: k, settingValue: (next as Record<string, unknown>)[k] as never, updatedById: userId },
        update: { settingValue: (next as Record<string, unknown>)[k] as never, updatedById: userId },
      });
    }
    this.cache = next;
    return next;
  }
}
