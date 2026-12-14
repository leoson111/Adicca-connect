// Signalling protocol shared by the server and the browser pages.
// The server binds every socket to ONE session and ONE role at join time;
// no later message can name a different session.

/** sender = guest camera; viewer = authorised staff viewer; obs = OBS Browser Source endpoint. */
export type Role = 'sender' | 'viewer' | 'obs';
export type ReceiverRole = Exclude<Role, 'sender'>;
export const RECEIVER_ROLES: ReceiverRole[] = ['viewer', 'obs'];

export type QualityPreset = 'low' | 'standard' | 'high' | 'max';

export const QUALITY_PRESETS: Record<QualityPreset, { label: string; short: string; width?: number; height?: number; fps?: number; maxBitrate: number }> = {
  low: { label: 'Low (360p)', short: '360p', width: 640, height: 360, fps: 30, maxBitrate: 600_000 },
  standard: { label: 'Standard (720p)', short: '720p', width: 1280, height: 720, fps: 30, maxBitrate: 2_500_000 },
  high: { label: 'High (1080p)', short: '1080p', width: 1920, height: 1080, fps: 30, maxBitrate: 4_500_000 },
  // "Maximum" is capped at 1080p30 by default to protect phones.
  max: { label: 'Maximum (device, up to 1080p)', short: 'Max', width: 1920, height: 1080, fps: 30, maxBitrate: 6_000_000 },
};

export type Lifecycle = 'created' | 'active' | 'ended' | 'expired';

export type ConnectionState =
  | 'waiting_sender'
  | 'sender_ready'
  | 'connecting'
  | 'live'
  | 'reconnecting'
  | 'disconnected'
  | 'failed';

export interface PublicSessionInfo {
  id: string;
  name: string;
  organization: string;
  microphoneEnabled: boolean;
  quality: QualityPreset;
  lifecycle: Lifecycle;
  connectionState: ConnectionState;
  startedAt: string | null;
  maxDurationSec: number;
  obsEnabled: boolean;
}

export interface StatsSummary {
  width?: number;
  height?: number;
  fps?: number;
  bitrateKbps?: number;
  rttMs?: number;
  packetLossPct?: number;
  connectionType?: 'direct' | 'relay' | 'unknown';
  pcState?: string;
}

// ---------- client -> server ----------
export type ClientMessage =
  // token: invitation token from the link. Staff viewers may omit it and rely on their login cookie.
  | { type: 'join'; sessionId: string; token?: string; pin?: string; device?: { type: string; browser: string; os: string } }
  | { type: 'ready' } // sender: guest pressed Start Sharing
  | { type: 'stopped' } // sender: guest pressed Stop Sharing
  // gen = the sender's peer-connection generation for that receiver; a new gen means "new RTCPeerConnection".
  // Sender sets `to`; receivers never set it (they only talk to the sender).
  | { type: 'signal'; gen: number; to?: ReceiverRole; description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit | null }
  | { type: 'conn'; state: 'connecting' | 'live' | 'reconnecting' | 'failed' } // receiver reports media state
  | { type: 'stats'; stats: StatsSummary } // receiver
  | { type: 'request-quality'; quality: QualityPreset } // viewer
  | { type: 'request-scale'; factor: number } // receiver: ask sender to scale this receiver's stream down (grid tiles)
  | { type: 'request-restart' } // receiver asks sender to ICE-restart
  | { type: 'ping' };

// ---------- server -> client ----------
export type ServerMessage =
  | { type: 'joined'; role: Role; session: PublicSessionInfo; iceServers: RTCIceServer[]; peers: Role[]; senderReady: boolean }
  | { type: 'peer-joined'; role: Role }
  | { type: 'peer-left'; role: Role }
  | { type: 'peer-ready' } // to receivers: sender is sharing
  | { type: 'peer-stopped' } // to receivers: sender stopped sharing
  | { type: 'start'; peer: ReceiverRole } // to sender: create a fresh offer for this receiver
  | { type: 'restart'; peer: ReceiverRole } // to sender: ICE restart requested by this receiver
  | { type: 'signal'; gen: number; from: Role; description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit | null }
  | { type: 'quality'; quality: QualityPreset } // to sender
  | { type: 'scale'; peer: ReceiverRole; factor: number } // to sender
  | { type: 'state'; connectionState: ConnectionState; lifecycle: Lifecycle }
  | { type: 'session-ended'; reason: 'ended_by_staff' | 'expired' | 'max_duration' | 'revoked' }
  | { type: 'error'; code: 'invalid_link' | 'pin_required' | 'pin_invalid' | 'pin_locked' | 'bad_message' | 'not_joined' | 'role_conflict' | 'rate_limited'; message: string }
  | { type: 'pong' };

export const HEARTBEAT_INTERVAL_MS = 10_000;
export const HEARTBEAT_TIMEOUT_MS = 25_000;
