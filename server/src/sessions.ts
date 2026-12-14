import { publicId, randomToken, sha256 } from './crypto.js';
import type { ConnectionState, Lifecycle, PublicSessionInfo, QualityPreset, Role, StatsSummary } from '../../shared/protocol.js';

// Core build: sessions live in memory. A restart ends all sessions.
// The PostgreSQL/Prisma schema from the plan replaces this store in Phase 2.

export interface SessionEvent { at: string; type: string; detail?: string }

export interface Session {
  id: string;
  name: string;
  clientName?: string;
  reference?: string;
  remarks?: string;
  quality: QualityPreset;
  microphoneEnabled: boolean;
  pinHash?: string;
  pinFailures: number;
  inviteExpiresAt: number;
  maxDurationSec: number;
  createdAt: number;
  startedAt: number | null; // first time media went live
  endedAt: number | null;
  lifecycle: Lifecycle;
  connectionState: ConnectionState;
  senderReady: boolean;
  tokens: Record<Role, string>; // sha256 hashes only
  lastStats?: StatsSummary & { at: number };
  senderDevice?: { type: string; browser: string; os: string };
  events: SessionEvent[];
}

export interface CreateSessionInput {
  name: string;
  clientName?: string;
  reference?: string;
  remarks?: string;
  quality: QualityPreset;
  microphoneEnabled: boolean;
  pin?: string;
  inviteExpiresInSec: number;
  maxDurationSec: number;
}

export const MAX_PIN_FAILURES = 5;

export class SessionStore {
  private sessions = new Map<string, Session>();

  create(input: CreateSessionInput, now = Date.now()) {
    const id = publicId();
    const senderToken = randomToken();
    const viewerToken = randomToken();
    const s: Session = {
      id,
      name: input.name,
      clientName: input.clientName,
      reference: input.reference,
      remarks: input.remarks,
      quality: input.quality,
      microphoneEnabled: input.microphoneEnabled,
      pinHash: input.pin ? sha256(`${id}:${input.pin}`) : undefined,
      pinFailures: 0,
      inviteExpiresAt: now + input.inviteExpiresInSec * 1000,
      maxDurationSec: input.maxDurationSec,
      createdAt: now,
      startedAt: null,
      endedAt: null,
      lifecycle: 'created',
      connectionState: 'waiting_sender',
      senderReady: false,
      tokens: { sender: sha256(senderToken), viewer: sha256(viewerToken) },
      events: [],
    };
    this.sessions.set(id, s);
    this.event(s, 'created', undefined, now);
    return { session: s, senderToken, viewerToken };
  }

  get(id: string) { return this.sessions.get(id); }
  list() { return [...this.sessions.values()].sort((a, b) => b.createdAt - a.createdAt); }

  /** Returns the role the token grants for this session, or null. Never reveals why. */
  authorize(id: string, token: string, now = Date.now()): { session: Session; role: Role } | null {
    const s = this.sessions.get(id);
    if (!s || typeof token !== 'string' || token.length < 20) return null;
    if (!this.isJoinable(s, now)) return null;
    const h = sha256(token);
    if (h === s.tokens.sender) return { session: s, role: 'sender' };
    if (h === s.tokens.viewer) return { session: s, role: 'viewer' };
    return null;
  }

  isJoinable(s: Session, now = Date.now()) {
    if (s.lifecycle === 'ended' || s.lifecycle === 'expired') return false;
    // Before the session has started, the invitation expiry applies.
    // Once media has gone live, the maximum duration applies instead.
    if (s.startedAt === null) return now < s.inviteExpiresAt;
    return now < s.startedAt + s.maxDurationSec * 1000;
  }

  rotate(s: Session, role: Role) {
    const t = randomToken();
    s.tokens[role] = sha256(t);
    this.event(s, 'token_rotated', role);
    return t;
  }

  end(s: Session, lifecycle: 'ended' | 'expired', reason: string, now = Date.now()) {
    if (s.lifecycle === 'ended' || s.lifecycle === 'expired') return false;
    s.lifecycle = lifecycle;
    s.endedAt = now;
    s.connectionState = 'disconnected';
    s.senderReady = false;
    // Invalidate both tokens immediately.
    s.tokens = { sender: sha256(randomToken()), viewer: sha256(randomToken()) };
    this.event(s, lifecycle, reason, now);
    return true;
  }

  event(s: Session, type: string, detail?: string, now = Date.now()) {
    s.events.push({ at: new Date(now).toISOString(), type, detail });
    if (s.events.length > 500) s.events.shift();
  }

  /** Sessions whose invitation or maximum duration has passed. */
  due(now = Date.now()): Array<{ session: Session; reason: 'expired' | 'max_duration' }> {
    const out: Array<{ session: Session; reason: 'expired' | 'max_duration' }> = [];
    for (const s of this.sessions.values()) {
      if (s.lifecycle === 'ended' || s.lifecycle === 'expired') continue;
      if (s.startedAt === null && now >= s.inviteExpiresAt) out.push({ session: s, reason: 'expired' });
      else if (s.startedAt !== null && now >= s.startedAt + s.maxDurationSec * 1000) out.push({ session: s, reason: 'max_duration' });
    }
    return out;
  }

  /** Drop ended sessions older than 7 days from memory. */
  prune(now = Date.now()) {
    for (const [id, s] of this.sessions) {
      if (s.endedAt && now - s.endedAt > 7 * 86400_000) this.sessions.delete(id);
    }
  }
}

export function publicInfo(s: Session, organization: string): PublicSessionInfo {
  return {
    id: s.id,
    name: s.name,
    organization,
    microphoneEnabled: s.microphoneEnabled,
    quality: s.quality,
    lifecycle: s.lifecycle,
    connectionState: s.connectionState,
    startedAt: s.startedAt ? new Date(s.startedAt).toISOString() : null,
    maxDurationSec: s.maxDurationSec,
  };
}

export function adminView(s: Session) {
  return {
    id: s.id,
    name: s.name,
    clientName: s.clientName ?? null,
    reference: s.reference ?? null,
    remarks: s.remarks ?? null,
    quality: s.quality,
    microphoneEnabled: s.microphoneEnabled,
    hasPin: Boolean(s.pinHash),
    lifecycle: s.lifecycle,
    connectionState: s.connectionState,
    createdAt: new Date(s.createdAt).toISOString(),
    inviteExpiresAt: new Date(s.inviteExpiresAt).toISOString(),
    startedAt: s.startedAt ? new Date(s.startedAt).toISOString() : null,
    endedAt: s.endedAt ? new Date(s.endedAt).toISOString() : null,
    maxDurationSec: s.maxDurationSec,
    senderDevice: s.senderDevice ?? null,
    lastStats: s.lastStats ?? null,
    events: s.events.slice(-50),
  };
}
