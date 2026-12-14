import type { FastifyRequest } from 'fastify';
import type { Db } from './db.js';

export interface AuditEntry {
  userId?: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  result?: 'SUCCESS' | 'DENIED';
  metadata?: Record<string, unknown>;
}

export class AuditService {
  constructor(private db: Db, private log: { error: (o: object, m: string) => void }) {}

  record(req: FastifyRequest | null, e: AuditEntry) {
    // Never put tokens or passwords in metadata.
    this.db.auditLog.create({
      data: {
        userId: e.userId ?? null,
        action: e.action,
        targetType: e.targetType,
        targetId: e.targetId,
        result: e.result ?? 'SUCCESS',
        ipAddress: req?.ip,
        userAgent: req?.headers['user-agent']?.slice(0, 400),
        metadata: (e.metadata ?? undefined) as never,
      },
    }).catch((err) => this.log.error({ err }, 'audit write failed'));
  }
}
