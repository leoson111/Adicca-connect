import type { WebSocket } from 'ws';
import { z } from 'zod';
import { HEARTBEAT_TIMEOUT_MS, RECEIVER_ROLES, type ClientMessage, type ConnectionState, type ReceiverRole, type Role, type ServerMessage } from '../../shared/protocol.js';
import { MAX_PIN_FAILURES, SessionService, publicInfo, type LiveSession } from './sessions.js';
import { sha256 } from './crypto.js';
import type { Config } from './config.js';
import type { AuthUser } from './auth.js';
import { iceServersFor } from './turn.js';

const desc = z.object({ type: z.enum(['offer', 'answer', 'pranswer', 'rollback']), sdp: z.string().max(60_000).optional() });
const cand = z.object({ candidate: z.string().max(2000).optional(), sdpMid: z.string().max(64).nullable().optional(), sdpMLineIndex: z.number().int().nullable().optional(), usernameFragment: z.string().max(256).nullable().optional() });
const num = z.number().finite().optional();
const receiver = z.enum(['viewer', 'obs']);

const clientMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('join'), sessionId: z.string().min(10).max(32), token: z.string().min(20).max(128).optional(), pin: z.string().max(12).optional(),
    device: z.object({ type: z.string().max(32), browser: z.string().max(64), os: z.string().max(64) }).optional() }),
  z.object({ type: z.literal('ready') }),
  z.object({ type: z.literal('stopped') }),
  z.object({ type: z.literal('signal'), gen: z.number().int().min(0).max(1e9), to: receiver.optional(), description: desc.optional(), candidate: cand.nullable().optional() }),
  z.object({ type: z.literal('conn'), state: z.enum(['connecting', 'live', 'reconnecting', 'failed']) }),
  z.object({ type: z.literal('stats'), stats: z.object({ width: num, height: num, fps: num, bitrateKbps: num, rttMs: num, packetLossPct: num,
    connectionType: z.enum(['direct', 'relay', 'unknown']).optional(), pcState: z.string().max(32).optional() }) }),
  z.object({ type: z.literal('request-quality'), quality: z.enum(['low', 'standard', 'high', 'max']) }),
  z.object({ type: z.literal('request-scale'), factor: z.number().min(1).max(8) }),
  z.object({ type: z.literal('request-restart') }),
  z.object({ type: z.literal('ping') }),
]);

interface Peer { ws: WebSocket; role: Role; session: LiveSession; lastSeen: number; participantId?: string; conn?: string }
type Room = Partial<Record<Role, Peer>>;

const SENDER_ONLY = new Set(['ready', 'stopped']);
const RECEIVER_ONLY = new Set(['conn', 'stats', 'request-quality', 'request-scale', 'request-restart']);
const ACTOR: Record<Role, 'SENDER' | 'VIEWER' | 'OBS'> = { sender: 'SENDER', viewer: 'VIEWER', obs: 'OBS' };

export class SignallingHub {
  private rooms = new Map<string, Room>();

  constructor(
    private sessions: SessionService,
    private config: Config,
    private org: () => Promise<string>,
    private log: { info: (o: object, m: string) => void; warn: (o: object, m: string) => void },
  ) {}

  private send(ws: WebSocket | undefined, msg: ServerMessage) {
    if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  }
  private broadcast(id: string, msg: ServerMessage, except?: Role) {
    const r = this.rooms.get(id);
    if (!r) return;
    for (const role of ['sender', 'viewer', 'obs'] as Role[]) if (role !== except) this.send(r[role]?.ws, msg);
  }
  private room(id: string) {
    let r = this.rooms.get(id);
    if (!r) { r = {}; this.rooms.set(id, r); }
    return r;
  }

  private setState(s: LiveSession, state: ConnectionState) {
    if (!this.sessions.setState(s, state)) return;
    this.sessions.event(s, `state:${state}`);
    this.broadcast(s.publicId, { type: 'state', connectionState: state, lifecycle: s.lifecycle });
  }

  /** Recompute connection state from presence. "Live" is only set by a receiver's media report. */
  private recompute(s: LiveSession) {
    const r = this.rooms.get(s.publicId) ?? {};
    const receivers = RECEIVER_ROLES.filter((x) => r[x]);
    if (!r.sender || !s.senderReady) {
      s.liveReceivers.clear();
      this.setState(s, s.startedAt ? 'disconnected' : 'waiting_sender');
    } else if (receivers.length === 0) {
      s.liveReceivers.clear();
      this.setState(s, 'sender_ready');
    } else if (s.liveReceivers.size > 0) {
      this.setState(s, 'live');
    } else if (s.connectionState !== 'reconnecting' && s.connectionState !== 'failed') {
      this.setState(s, 'connecting');
    }
  }

  private maybeStart(s: LiveSession, only?: ReceiverRole) {
    const r = this.rooms.get(s.publicId);
    if (!r?.sender || !s.senderReady) return;
    for (const role of RECEIVER_ROLES) {
      if (r[role] && (!only || only === role)) this.send(r.sender.ws, { type: 'start', peer: role });
    }
    this.recompute(s);
  }

  handle(ws: WebSocket, ip: string, user: AuthUser | null) {
    let peer: Peer | null = null;
    let joining = false;
    let tokens = 40; // token bucket: 40 burst, 20/s refill
    let last = Date.now();
    const joinTimer = setTimeout(() => { if (!peer) ws.close(4001, 'join timeout'); }, 15_000);

    ws.on('message', async (raw) => {
      const now = Date.now();
      tokens = Math.min(40, tokens + ((now - last) / 1000) * 20);
      last = now;
      if (tokens < 1) { this.send(ws, { type: 'error', code: 'rate_limited', message: 'Too many messages' }); return; }
      tokens -= 1;

      let m: ClientMessage;
      try {
        const r = clientMessage.safeParse(JSON.parse(raw.toString()));
        if (!r.success) throw new Error('invalid');
        m = r.data as ClientMessage;
      } catch {
        this.send(ws, { type: 'error', code: 'bad_message', message: 'Invalid message' });
        return;
      }

      if (m.type === 'ping') { if (peer) peer.lastSeen = now; this.send(ws, { type: 'pong' }); return; }

      if (m.type === 'join') {
        if (peer || joining) return;
        joining = true;
        try { await this.join(ws, ip, user, m, (p) => { peer = p; clearTimeout(joinTimer); }); } finally { joining = false; }
        return;
      }

      if (!peer) { this.send(ws, { type: 'error', code: 'not_joined', message: 'Join first' }); return; }
      peer.lastSeen = now;
      const s = peer.session;
      if (s.lifecycle === 'ended' || s.lifecycle === 'expired') return;
      if (SENDER_ONLY.has(m.type) && peer.role !== 'sender') return;
      if (RECEIVER_ONLY.has(m.type) && peer.role === 'sender') return;
      if (m.type === 'request-quality' && peer.role !== 'viewer') return;
      const room = this.room(s.publicId);

      switch (m.type) {
        case 'ready':
          s.senderReady = true;
          this.sessions.event(s, 'sharing_started', undefined, 'SENDER');
          this.broadcast(s.publicId, { type: 'peer-ready' }, 'sender');
          this.recompute(s);
          this.maybeStart(s);
          break;
        case 'stopped':
          s.senderReady = false;
          this.sessions.event(s, 'sharing_stopped', 'Stopped by the guest', 'SENDER');
          this.broadcast(s.publicId, { type: 'peer-stopped' }, 'sender');
          this.recompute(s);
          break;
        case 'signal':
          // Only within this session's room. Sender addresses one receiver; receivers only reach the sender.
          if (peer.role === 'sender') {
            if (m.to) this.send(room[m.to]?.ws, { type: 'signal', gen: m.gen, from: 'sender', description: m.description, candidate: m.candidate });
          } else {
            this.send(room.sender?.ws, { type: 'signal', gen: m.gen, from: peer.role, description: m.description, candidate: m.candidate });
          }
          break;
        case 'conn':
          if (m.state === 'live') {
            s.liveReceivers.add(peer.role);
            this.sessions.markStarted(s, now);
            this.setState(s, 'live');
            if (peer.participantId) this.sessions.participantUpdate(peer.participantId, { connectionStatus: 'live' });
          } else {
            s.liveReceivers.delete(peer.role);
            if (s.senderReady && s.liveReceivers.size === 0) this.setState(s, m.state);
            if (m.state === 'failed') this.sessions.event(s, 'connection_failed', peer.role, ACTOR[peer.role]);
          }
          break;
        case 'stats': {
          const st = m.stats;
          if (peer.role === 'viewer') this.sessions.saveStats(s, st);
          const conn = `${st.connectionType ?? ''}|${st.width ?? ''}x${st.height ?? ''}`;
          if (peer.participantId && conn !== peer.conn) {
            peer.conn = conn;
            this.sessions.participantUpdate(peer.participantId, { connectionType: st.connectionType, actualResolution: st.width ? `${st.width}x${st.height}` : undefined });
          }
          break;
        }
        case 'request-quality':
          this.sessions.setQuality(s, m.quality);
          this.sessions.event(s, 'quality_requested', m.quality, 'VIEWER');
          this.send(room.sender?.ws, { type: 'quality', quality: m.quality });
          break;
        case 'request-scale':
          this.send(room.sender?.ws, { type: 'scale', peer: peer.role as ReceiverRole, factor: m.factor });
          break;
        case 'request-restart':
          if (room.sender && s.senderReady) this.send(room.sender.ws, { type: 'restart', peer: peer.role as ReceiverRole });
          break;
      }
    });

    ws.on('close', () => {
      clearTimeout(joinTimer);
      if (!peer) return;
      const p: Peer = peer;
      const room = this.rooms.get(p.session.publicId);
      if (p.participantId) this.sessions.participantLeft(p.participantId, 'closed');
      if (room && room[p.role] === p) {
        delete room[p.role];
        const s = p.session;
        this.sessions.event(s, `${p.role}_left`, undefined, ACTOR[p.role]);
        this.broadcast(s.publicId, { type: 'peer-left', role: p.role });
        if (p.role === 'sender') s.senderReady = false;
        else s.liveReceivers.delete(p.role);
        if (s.lifecycle !== 'ended' && s.lifecycle !== 'expired') this.recompute(s);
        if (!room.sender && !room.viewer && !room.obs) { this.rooms.delete(s.publicId); this.sessions.evict(s.publicId); }
      }
    });
  }

  private async join(ws: WebSocket, ip: string, user: AuthUser | null, m: Extract<ClientMessage, { type: 'join' }>, bind: (p: Peer) => void) {
    let auth: { session: LiveSession; role: Role } | null = null;
    if (m.token) auth = await this.sessions.authorizeToken(m.sessionId, m.token);
    else if (user) {
      // Signed-in staff may view sessions they own; Super Administrators may view any session.
      const s = await this.sessions.getLive(m.sessionId);
      if (s && this.sessions.isJoinable(s) && this.sessions.canAccess(user, s)) auth = { session: s, role: 'viewer' };
    }
    if (!auth) {
      this.log.info({ ip }, 'signalling join rejected');
      this.send(ws, { type: 'error', code: 'invalid_link', message: 'This link is invalid or has expired.' });
      ws.close(4003, 'invalid');
      return;
    }
    const { session, role } = auth;
    if (role === 'sender' && session.pinHash) {
      if (session.pinFailures >= MAX_PIN_FAILURES) {
        this.send(ws, { type: 'error', code: 'pin_locked', message: 'Too many wrong PIN attempts. Ask for a new invitation.' });
        ws.close(4003, 'pin locked');
        return;
      }
      if (!m.pin) { this.send(ws, { type: 'error', code: 'pin_required', message: 'Enter the PIN you were given.' }); return; }
      if (sha256(`${session.publicId}:${m.pin}`) !== session.pinHash) {
        await this.sessions.pinFailed(session);
        this.sessions.event(session, 'pin_failed', undefined, 'SENDER');
        this.send(ws, { type: 'error', code: session.pinFailures >= MAX_PIN_FAILURES ? 'pin_locked' : 'pin_invalid', message: 'That PIN is not correct.' });
        return;
      }
    }
    if (ws.readyState !== ws.OPEN) return;
    const room = this.room(session.publicId);
    const existing = room[role];
    if (existing) {
      // Same role re-joining (page refresh or another tab): newest wins.
      this.send(existing.ws, { type: 'error', code: 'role_conflict', message: 'This link was opened somewhere else.' });
      existing.ws.close(4009, 'replaced');
      if (role === 'sender') session.senderReady = false; // never resume sharing without a new press
      else session.liveReceivers.delete(role);
    }
    const peer: Peer = { ws, role, session, lastSeen: Date.now() };
    room[role] = peer;
    bind(peer);
    if (role === 'sender' && m.device) this.sessions.saveSenderDevice(session, m.device);
    this.sessions.participantJoined(session, role, m.device, m.token ? undefined : user?.id).then((id) => { peer.participantId = id; }).catch(() => {});
    this.sessions.event(session, `${role}_joined`, m.device ? `${m.device.type}, ${m.device.browser}, ${m.device.os}` : user && !m.token ? user.name : undefined, ACTOR[role]);
    const peers = (['sender', 'viewer', 'obs'] as Role[]).filter((r) => r !== role && room[r]);
    this.send(ws, {
      type: 'joined', role, session: publicInfo(session, await this.org()), iceServers: iceServersFor(this.config, session.publicId),
      peers, senderReady: session.senderReady,
    });
    this.broadcast(session.publicId, { type: 'peer-joined', role }, role);
    this.recompute(session);
    if (role !== 'sender') this.maybeStart(session, role);
  }

  /** Close sockets that missed heartbeats. */
  sweep(now = Date.now()) {
    for (const room of this.rooms.values()) {
      for (const p of Object.values(room)) if (p && now - p.lastSeen > HEARTBEAT_TIMEOUT_MS) p.ws.terminate();
    }
  }

  endSession(publicId: string, reason: 'ended_by_staff' | 'expired' | 'max_duration' | 'revoked') {
    const room = this.rooms.get(publicId);
    if (!room) return;
    for (const p of Object.values(room)) {
      if (!p) continue;
      this.send(p.ws, { type: 'session-ended', reason });
      p.ws.close(4000, 'session ended');
    }
    this.rooms.delete(publicId);
  }

  /** Disconnect one role (after token rotation or OBS revocation). */
  kick(publicId: string, role: Role) {
    const p = this.rooms.get(publicId)?.[role];
    if (p) { this.send(p.ws, { type: 'session-ended', reason: 'revoked' }); p.ws.close(4003, 'revoked'); }
  }

  presence(publicId: string): Role[] {
    const r = this.rooms.get(publicId);
    return r ? (Object.keys(r) as Role[]).filter((k) => r[k]) : [];
  }

  activeSockets() {
    let n = 0;
    for (const r of this.rooms.values()) n += Object.values(r).filter(Boolean).length;
    return n;
  }
  activeRooms() { return this.rooms.size; }
}
