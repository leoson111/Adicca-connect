import { publicId as newPublicId, randomToken, sha256 } from './crypto.js';
import type { Db, Prisma } from './db.js';
import type { ConnectionState, Lifecycle, PublicSessionInfo, QualityPreset, Role, StatsSummary } from '../../shared/protocol.js';
import type { AuthUser } from './auth.js';

// Sessions are stored in PostgreSQL. Open sessions are also kept in a small
// in-memory cache because signalling touches them on every message.

export const MAX_PIN_FAILURES = 5;
const up = (v: string) => v.toUpperCase() as never;
const low = <T extends string>(v: string) => v.toLowerCase() as T;

export interface LiveSession {
  id: string;
  publicId: string;
  name: string;
  createdById: string;
  lifecycle: Lifecycle;
  connectionState: ConnectionState;
  quality: QualityPreset;
  microphoneEnabled: boolean;
  obsEnabled: boolean;
  pinHash: string | null;
  pinFailures: number;
  expiresAt: number;
  startedAt: number | null;
  maxDurationSec: number;
  senderReady: boolean;
  liveReceivers: Set<Role>;
}

export interface CreateSessionInput {
  name: string;
  clientName?: string;
  reference?: string;
  remarks?: string;
  quality: QualityPreset;
  microphoneEnabled: boolean;
  obsEnabled: boolean;
  pin?: string;
  inviteExpiresInSec: number;
  maxDurationSec: number;
}

type Row = Prisma.CameraSessionGetPayload<{ include: { createdBy: { select: { id: true; name: true } } } }>;

export class SessionService {
  private live = new Map<string, LiveSession>();

  constructor(private db: Db, private log: { error: (o: object, m: string) => void }) {}

  private bg(p: Promise<unknown>) { p.catch((err) => this.log.error({ err }, 'session persistence failed')); }

  private toLive(r: Row | Prisma.CameraSessionGetPayload<object>): LiveSession {
    return {
      id: r.id, publicId: r.publicId, name: r.sessionName, createdById: r.createdById,
      lifecycle: low(r.lifecycle), connectionState: low(r.connectionState), quality: low(r.requestedQuality),
      microphoneEnabled: r.microphoneEnabled, obsEnabled: r.obsEnabled, pinHash: r.pinHash, pinFailures: r.pinFailures,
      expiresAt: r.expiresAt.getTime(), startedAt: r.startedAt?.getTime() ?? null, maxDurationSec: r.maximumDurationSec,
      senderReady: false, liveReceivers: new Set(),
    };
  }

  /** After a restart nobody is connected: reset connection states of open sessions. */
  async recoverAfterRestart() {
    await this.db.cameraSession.updateMany({ where: { lifecycle: 'CREATED' }, data: { connectionState: 'WAITING_SENDER' } });
    await this.db.cameraSession.updateMany({ where: { lifecycle: 'ACTIVE' }, data: { connectionState: 'DISCONNECTED' } });
  }

  async create(input: CreateSessionInput, user: AuthUser, now = Date.now()) {
    const publicId = newPublicId();
    const tokens: Record<string, string> = { SENDER: randomToken(), VIEWER: randomToken() };
    if (input.obsEnabled) tokens.OBS = randomToken();
    const row = await this.db.cameraSession.create({
      data: {
        publicId, sessionName: input.name, clientName: input.clientName, internalReference: input.reference, remarks: input.remarks,
        createdById: user.id, requestedQuality: up(input.quality), microphoneEnabled: input.microphoneEnabled, obsEnabled: input.obsEnabled,
        pinHash: input.pin ? sha256(`${publicId}:${input.pin}`) : null,
        expiresAt: new Date(now + input.inviteExpiresInSec * 1000), maximumDurationSec: input.maxDurationSec,
        tokens: { create: Object.entries(tokens).map(([role, t]) => ({ role: role as 'SENDER' | 'VIEWER' | 'OBS', tokenHash: sha256(t) })) },
        events: { create: { eventType: 'created', actor: 'STAFF', eventDescription: `Created by ${user.name}` } },
      },
      include: { createdBy: { select: { id: true, name: true } } },
    });
    const s = this.toLive(row);
    this.live.set(publicId, s);
    return { row, session: s, senderToken: tokens.SENDER, viewerToken: tokens.VIEWER, obsToken: tokens.OBS as string | undefined };
  }

  async getLive(publicId: string): Promise<LiveSession | null> {
    const cached = this.live.get(publicId);
    if (cached) return cached;
    if (typeof publicId !== 'string' || publicId.length > 32) return null;
    const row = await this.db.cameraSession.findUnique({ where: { publicId } });
    if (!row || (row.lifecycle !== 'CREATED' && row.lifecycle !== 'ACTIVE')) return null;
    const s = this.toLive(row);
    this.live.set(publicId, s);
    return s;
  }

  isJoinable(s: LiveSession, now = Date.now()) {
    if (s.lifecycle === 'ended' || s.lifecycle === 'expired') return false;
    // Before media has gone live the invitation expiry applies; afterwards the maximum duration.
    if (s.startedAt === null) return now < s.expiresAt;
    return now < s.startedAt + s.maxDurationSec * 1000;
  }

  /** Role granted by an invitation token for this session, or null. Never reveals why. */
  async authorizeToken(publicId: string, token: string): Promise<{ session: LiveSession; role: Role } | null> {
    if (typeof token !== 'string' || token.length < 20 || token.length > 128) return null;
    const t = await this.db.sessionToken.findUnique({ where: { tokenHash: sha256(token) }, include: { session: { select: { publicId: true } } } });
    if (!t || t.revokedAt || t.session.publicId !== publicId || (t.expiresAt && t.expiresAt.getTime() < Date.now())) return null;
    const s = await this.getLive(publicId);
    if (!s || !this.isJoinable(s)) return null;
    if (t.role === 'OBS' && !s.obsEnabled) return null;
    this.bg(this.db.sessionToken.update({ where: { id: t.id }, data: { lastUsedAt: new Date() } }));
    return { session: s, role: low<Role>(t.role) };
  }

  canAccess(user: AuthUser | undefined | null, s: { createdById: string }) {
    return Boolean(user && (user.role === 'SUPER_ADMIN' || user.id === s.createdById));
  }

  setState(s: LiveSession, state: ConnectionState) {
    if (s.connectionState === state) return false;
    s.connectionState = state;
    this.bg(this.db.cameraSession.update({ where: { id: s.id }, data: { connectionState: up(state) } }));
    return true;
  }

  markStarted(s: LiveSession, now = Date.now()) {
    if (s.startedAt) return;
    s.startedAt = now;
    s.lifecycle = 'active';
    this.bg(this.db.cameraSession.update({ where: { id: s.id }, data: { startedAt: new Date(now), lifecycle: 'ACTIVE' } }));
  }

  setQuality(s: LiveSession, q: QualityPreset) {
    s.quality = q;
    this.bg(this.db.cameraSession.update({ where: { id: s.id }, data: { requestedQuality: up(q) } }));
  }

  async pinFailed(s: LiveSession) {
    s.pinFailures += 1;
    await this.db.cameraSession.update({ where: { id: s.id }, data: { pinFailures: s.pinFailures } });
  }

  event(s: { id: string }, type: string, description?: string, actor: 'SYSTEM' | 'SENDER' | 'VIEWER' | 'OBS' | 'STAFF' = 'SYSTEM') {
    this.bg(this.db.sessionEvent.create({ data: { sessionId: s.id, eventType: type.slice(0, 40), eventDescription: description?.slice(0, 400), actor } }));
  }

  saveSenderDevice(s: LiveSession, device: object) {
    this.bg(this.db.cameraSession.update({ where: { id: s.id }, data: { senderDevice: device as never } }));
  }

  saveStats(s: LiveSession, stats: StatsSummary) {
    this.bg(this.db.cameraSession.update({ where: { id: s.id }, data: { lastStats: { ...stats, at: new Date().toISOString() } as never } }));
  }

  async participantJoined(s: LiveSession, role: Role, device?: { type: string; browser: string; os: string }, userId?: string) {
    const p = await this.db.sessionParticipant.create({
      data: { sessionId: s.id, participantRole: up(role), userId, deviceType: device?.type, browser: device?.browser, os: device?.os },
    });
    return p.id;
  }

  participantUpdate(id: string, data: { connectionType?: string; actualResolution?: string; connectionStatus?: string }) {
    this.bg(this.db.sessionParticipant.update({ where: { id }, data }));
  }

  participantLeft(id: string, reason: string) {
    this.bg(this.db.sessionParticipant.update({ where: { id }, data: { disconnectedAt: new Date(), disconnectReason: reason, connectionStatus: 'disconnected' } }));
  }

  async rotate(s: LiveSession, role: 'sender' | 'viewer' | 'obs') {
    const t = randomToken();
    await this.db.$transaction([
      this.db.sessionToken.updateMany({ where: { sessionId: s.id, role: up(role), revokedAt: null }, data: { revokedAt: new Date() } }),
      this.db.sessionToken.create({ data: { sessionId: s.id, role: up(role), tokenHash: sha256(t) } }),
    ]);
    if (role === 'obs' && !s.obsEnabled) {
      s.obsEnabled = true;
      await this.db.cameraSession.update({ where: { id: s.id }, data: { obsEnabled: true } });
    }
    this.event(s, 'token_rotated', role, 'STAFF');
    return t;
  }

  async disableObs(s: LiveSession) {
    s.obsEnabled = false;
    await this.db.$transaction([
      this.db.cameraSession.update({ where: { id: s.id }, data: { obsEnabled: false } }),
      this.db.sessionToken.updateMany({ where: { sessionId: s.id, role: 'OBS', revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    this.event(s, 'obs_disabled', undefined, 'STAFF');
  }

  async end(publicId: string, lifecycle: 'ended' | 'expired', reason: string, endedById?: string, now = Date.now()) {
    const s = this.live.get(publicId);
    const row = await this.db.cameraSession.findUnique({ where: { publicId } });
    if (!row || row.lifecycle === 'ENDED' || row.lifecycle === 'EXPIRED') return false;
    await this.db.$transaction([
      this.db.cameraSession.update({ where: { id: row.id }, data: { lifecycle: up(lifecycle), connectionState: 'DISCONNECTED', endedAt: new Date(now), endedById, endReason: reason } }),
      this.db.sessionToken.updateMany({ where: { sessionId: row.id, revokedAt: null }, data: { revokedAt: new Date(now) } }),
      this.db.sessionEvent.create({ data: { sessionId: row.id, eventType: lifecycle, eventDescription: reason, actor: endedById ? 'STAFF' : 'SYSTEM' } }),
    ]);
    if (s) { s.lifecycle = lifecycle; s.connectionState = 'disconnected'; s.senderReady = false; }
    this.live.delete(publicId);
    return true;
  }

  /** Open sessions whose invitation or maximum duration has passed. */
  async due(now = Date.now()) {
    const out: Array<{ publicId: string; reason: 'expired' | 'max_duration' }> = [];
    const rows = await this.db.cameraSession.findMany({ where: { lifecycle: { in: ['CREATED', 'ACTIVE'] } }, select: { publicId: true, expiresAt: true, startedAt: true, maximumDurationSec: true } });
    for (const r of rows) {
      const s = this.live.get(r.publicId);
      const started = s?.startedAt ?? r.startedAt?.getTime() ?? null;
      if (started === null && now >= r.expiresAt.getTime()) out.push({ publicId: r.publicId, reason: 'expired' });
      else if (started !== null && now >= started + r.maximumDurationSec * 1000) out.push({ publicId: r.publicId, reason: 'max_duration' });
    }
    return out;
  }

  /** Remove cached sessions nobody is using (they reload from the database on demand). */
  evict(publicId: string) { const s = this.live.get(publicId); if (s && !s.senderReady) this.live.delete(publicId); }

  cached(publicId: string) { return this.live.get(publicId); }
  liveCount() { return [...this.live.values()].filter((s) => s.connectionState === 'live').length; }

  async purge(sessionDays: number, auditDays: number) {
    const cut = new Date(Date.now() - sessionDays * 86400_000);
    await this.db.sessionEvent.deleteMany({ where: { createdAt: { lt: cut } } });
    await this.db.sessionParticipant.deleteMany({ where: { connectedAt: { lt: cut } } });
    await this.db.cameraSession.deleteMany({ where: { createdAt: { lt: cut }, lifecycle: { in: ['ENDED', 'EXPIRED'] } } });
    await this.db.auditLog.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - auditDays * 86400_000) } } });
    await this.db.authSession.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 7 * 86400_000) } } });
  }
}

export function publicInfo(s: LiveSession, organization: string): PublicSessionInfo {
  return {
    id: s.publicId, name: s.name, organization, microphoneEnabled: s.microphoneEnabled, quality: s.quality,
    lifecycle: s.lifecycle, connectionState: s.connectionState, startedAt: s.startedAt ? new Date(s.startedAt).toISOString() : null,
    maxDurationSec: s.maxDurationSec, obsEnabled: s.obsEnabled,
  };
}

/** Admin/staff view of a stored session. Merges live in-memory state when present. */
export function adminView(r: Row, live?: LiveSession) {
  return {
    id: r.publicId,
    name: r.sessionName,
    clientName: r.clientName,
    reference: r.internalReference,
    remarks: r.remarks,
    createdBy: { id: r.createdBy.id, name: r.createdBy.name },
    quality: (live?.quality ?? low(r.requestedQuality)) as QualityPreset,
    microphoneEnabled: r.microphoneEnabled,
    obsEnabled: live?.obsEnabled ?? r.obsEnabled,
    hasPin: Boolean(r.pinHash),
    lifecycle: (live?.lifecycle ?? low(r.lifecycle)) as Lifecycle,
    connectionState: (live?.connectionState ?? low(r.connectionState)) as ConnectionState,
    createdAt: r.createdAt.toISOString(),
    inviteExpiresAt: r.expiresAt.toISOString(),
    startedAt: live?.startedAt ? new Date(live.startedAt).toISOString() : r.startedAt?.toISOString() ?? null,
    endedAt: r.endedAt?.toISOString() ?? null,
    endReason: r.endReason,
    maxDurationSec: r.maximumDurationSec,
    senderDevice: r.senderDevice as { type: string; browser: string; os: string } | null,
    lastStats: r.lastStats as (StatsSummary & { at: string }) | null,
  };
}
