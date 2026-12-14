import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import { z } from 'zod';
import { HEARTBEAT_TIMEOUT_MS, type ClientMessage, type ConnectionState, type Role, type ServerMessage } from '../../shared/protocol.js';
import { MAX_PIN_FAILURES, SessionStore, publicInfo, type Session } from './sessions.js';
import { sha256 } from './crypto.js';
import type { Config } from './config.js';
import { iceServersFor } from './turn.js';

const desc = z.object({ type: z.enum(['offer', 'answer', 'pranswer', 'rollback']), sdp: z.string().max(60_000).optional() });
const cand = z.object({ candidate: z.string().max(2000).optional(), sdpMid: z.string().max(64).nullable().optional(), sdpMLineIndex: z.number().int().nullable().optional(), usernameFragment: z.string().max(256).nullable().optional() });
const quality = z.enum(['low', 'standard', 'high', 'max']);
const num = z.number().finite().optional();

const clientMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('join'), sessionId: z.string().min(10).max(64), token: z.string().min(20).max(128), pin: z.string().max(12).optional(),
    device: z.object({ type: z.string().max(32), browser: z.string().max(64), os: z.string().max(64) }).optional() }),
  z.object({ type: z.literal('ready') }),
  z.object({ type: z.literal('stopped') }),
  z.object({ type: z.literal('signal'), gen: z.number().int().min(0).max(1e9), description: desc.optional(), candidate: cand.nullable().optional() }),
  z.object({ type: z.literal('conn'), state: z.enum(['connecting', 'live', 'reconnecting', 'failed']) }),
  z.object({ type: z.literal('stats'), stats: z.object({ width: num, height: num, fps: num, bitrateKbps: num, rttMs: num, packetLossPct: num,
    connectionType: z.enum(['direct', 'relay', 'unknown']).optional(), pcState: z.string().max(32).optional() }) }),
  z.object({ type: z.literal('request-quality'), quality }),
  z.object({ type: z.literal('request-restart') }),
  z.object({ type: z.literal('ping') }),
]);

interface Peer { ws: WebSocket; role: Role; session: Session; lastSeen: number }
interface Room { sender?: Peer; viewer?: Peer }

const SENDER_ONLY = new Set(['ready', 'stopped']);
const VIEWER_ONLY = new Set(['conn', 'stats', 'request-quality', 'request-restart']);

export class SignallingHub {
  private rooms = new Map<string, Room>();

  constructor(private store: SessionStore, private config: Config, private log: FastifyInstance['log']) {}

  private send(ws: WebSocket | undefined, msg: ServerMessage) {
    if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  }

  private room(id: string) {
    let r = this.rooms.get(id);
    if (!r) { r = {}; this.rooms.set(id, r); }
    return r;
  }

  private setState(s: Session, state: ConnectionState) {
    if (s.connectionState === state) return;
    s.connectionState = state;
    this.store.event(s, `state:${state}`);
    const r = this.rooms.get(s.id);
    const msg: ServerMessage = { type: 'state', connectionState: state, lifecycle: s.lifecycle };
    this.send(r?.sender?.ws, msg);
    this.send(r?.viewer?.ws, msg);
  }

  /** Recompute connection state from who is present and ready. "Live" is only set by the viewer's media report. */
  private recompute(s: Session) {
    const r = this.rooms.get(s.id) ?? {};
    if (!r.sender) {
      this.setState(s, s.startedAt ? 'disconnected' : 'waiting_sender');
    } else if (!s.senderReady) {
      this.setState(s, s.startedAt ? 'disconnected' : 'waiting_sender');
    } else if (!r.viewer) {
      this.setState(s, 'sender_ready');
    } else if (s.connectionState !== 'live' && s.connectionState !== 'reconnecting') {
      this.setState(s, 'connecting');
    }
  }

  private maybeStart(s: Session) {
    const r = this.rooms.get(s.id);
    if (r?.sender && r.viewer && s.senderReady) {
      this.send(r.sender.ws, { type: 'start' });
      this.recompute(s);
    }
  }

  handle(ws: WebSocket, ip: string) {
    let peer: Peer | null = null;
    let tokens = 30; // simple token bucket: 30 burst, 15/s refill
    let last = Date.now();
    const joinTimer = setTimeout(() => { if (!peer) ws.close(4001, 'join timeout'); }, 10_000);

    ws.on('message', (raw) => {
      const now = Date.now();
      tokens = Math.min(30, tokens + ((now - last) / 1000) * 15);
      last = now;
      if (tokens < 1) { this.send(ws, { type: 'error', code: 'rate_limited', message: 'Too many messages' }); return; }
      tokens -= 1;

      let parsed: ClientMessage;
      try {
        const r = clientMessage.safeParse(JSON.parse(raw.toString()));
        if (!r.success) throw new Error('invalid');
        parsed = r.data as ClientMessage;
      } catch {
        this.send(ws, { type: 'error', code: 'bad_message', message: 'Invalid message' });
        return;
      }

      if (parsed.type === 'ping') { if (peer) peer.lastSeen = now; this.send(ws, { type: 'pong' }); return; }

      if (parsed.type === 'join') {
        if (peer) return; // a socket joins once
        const auth = this.store.authorize(parsed.sessionId, parsed.token);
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
          if (!parsed.pin) { this.send(ws, { type: 'error', code: 'pin_required', message: 'Enter the PIN you were given.' }); return; }
          if (sha256(`${session.id}:${parsed.pin}`) !== session.pinHash) {
            session.pinFailures += 1;
            this.store.event(session, 'pin_failed');
            this.send(ws, { type: 'error', code: session.pinFailures >= MAX_PIN_FAILURES ? 'pin_locked' : 'pin_invalid', message: 'That PIN is not correct.' });
            return;
          }
        }
        clearTimeout(joinTimer);
        const room = this.room(session.id);
        const existing = room[role];
        if (existing) {
          // Same role re-joining (page refresh or second tab): newest wins.
          this.send(existing.ws, { type: 'error', code: 'role_conflict', message: 'This link was opened somewhere else.' });
          existing.ws.close(4009, 'replaced');
          if (role === 'sender') session.senderReady = false; // never resume sharing without a new press
        }
        peer = { ws, role, session, lastSeen: now };
        room[role] = peer;
        if (role === 'sender' && parsed.device) session.senderDevice = parsed.device;
        this.store.event(session, `${role}_joined`, parsed.device ? `${parsed.device.type} ${parsed.device.browser}` : undefined);
        const other = role === 'sender' ? room.viewer : room.sender;
        this.send(ws, {
          type: 'joined', role, session: publicInfo(session, this.config.ORGANIZATION_NAME),
          iceServers: iceServersFor(this.config, session.id),
          peerPresent: Boolean(other), peerReady: role === 'viewer' && session.senderReady,
        });
        this.send(other?.ws, { type: 'peer-joined', role });
        this.recompute(session);
        if (role === 'viewer') this.maybeStart(session);
        return;
      }

      if (!peer) { this.send(ws, { type: 'error', code: 'not_joined', message: 'Join first' }); return; }
      peer.lastSeen = now;
      const s = peer.session;
      if (s.lifecycle === 'ended' || s.lifecycle === 'expired') return;
      if (SENDER_ONLY.has(parsed.type) && peer.role !== 'sender') return;
      if (VIEWER_ONLY.has(parsed.type) && peer.role !== 'viewer') return;
      const room = this.room(s.id);
      const other = peer.role === 'sender' ? room.viewer : room.sender;

      switch (parsed.type) {
        case 'ready':
          s.senderReady = true;
          this.store.event(s, 'sharing_started');
          this.send(room.viewer?.ws, { type: 'peer-ready' });
          this.recompute(s);
          this.maybeStart(s);
          break;
        case 'stopped':
          s.senderReady = false;
          this.store.event(s, 'sharing_stopped');
          this.send(room.viewer?.ws, { type: 'peer-stopped' });
          if (s.connectionState === 'live' || s.connectionState === 'connecting' || s.connectionState === 'reconnecting') this.setState(s, 'disconnected');
          this.recompute(s);
          break;
        case 'signal':
          // Relay only within this session's room, only to the other role.
          this.send(other?.ws, { type: 'signal', gen: parsed.gen, description: parsed.description, candidate: parsed.candidate });
          break;
        case 'conn':
          if (parsed.state === 'live') {
            if (!s.startedAt) { s.startedAt = now; s.lifecycle = 'active'; }
            this.setState(s, 'live');
          } else if (s.senderReady) {
            this.setState(s, parsed.state === 'connecting' ? 'connecting' : parsed.state);
          }
          break;
        case 'stats':
          s.lastStats = { ...parsed.stats, at: now };
          break;
        case 'request-quality':
          s.quality = parsed.quality;
          this.store.event(s, 'quality_requested', parsed.quality);
          this.send(room.sender?.ws, { type: 'quality', quality: parsed.quality });
          break;
        case 'request-restart':
          if (room.sender && s.senderReady) this.send(room.sender.ws, { type: 'restart' });
          break;
      }
    });

    ws.on('close', () => {
      clearTimeout(joinTimer);
      if (!peer) return;
      const room = this.rooms.get(peer.session.id);
      if (room && room[peer.role] === peer) {
        delete room[peer.role];
        const s = peer.session;
        this.store.event(s, `${peer.role}_left`);
        const other = peer.role === 'sender' ? room.viewer : room.sender;
        this.send(other?.ws, { type: 'peer-left', role: peer.role });
        if (peer.role === 'sender') s.senderReady = false;
        if (s.lifecycle !== 'ended' && s.lifecycle !== 'expired') this.recompute(s);
        if (!room.sender && !room.viewer) this.rooms.delete(s.id);
      }
    });
  }

  /** Close sockets that missed heartbeats. */
  sweep(now = Date.now()) {
    for (const room of this.rooms.values()) {
      for (const p of [room.sender, room.viewer]) {
        if (p && now - p.lastSeen > HEARTBEAT_TIMEOUT_MS) p.ws.terminate();
      }
    }
  }

  endSession(s: Session, reason: 'ended_by_staff' | 'expired' | 'max_duration' | 'revoked') {
    const room = this.rooms.get(s.id);
    if (!room) return;
    for (const p of [room.sender, room.viewer]) {
      if (!p) continue;
      this.send(p.ws, { type: 'session-ended', reason });
      p.ws.close(4000, 'session ended');
    }
    this.rooms.delete(s.id);
  }

  /** Disconnect one role (used after token rotation). */
  kick(s: Session, role: Role) {
    const p = this.rooms.get(s.id)?.[role];
    if (p) { this.send(p.ws, { type: 'session-ended', reason: 'revoked' }); p.ws.close(4003, 'revoked'); }
  }

  activeSockets() {
    let n = 0;
    for (const r of this.rooms.values()) n += (r.sender ? 1 : 0) + (r.viewer ? 1 : 0);
    return n;
  }
}
