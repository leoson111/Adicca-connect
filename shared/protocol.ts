// Signalling protocol shared by the server and the browser pages.
// The server binds every socket to ONE session and ONE role at join time;
// no later message can name a different session.

export type Role = 'sender' | 'viewer';

export type QualityPreset = 'low' | 'standard' | 'high' | 'max';

export const QUALITY_PRESETS: Record<QualityPreset, { label: string; width?: number; height?: number; fps?: number; maxBitrate: number }> = {
  low: { label: 'Low (360p)', width: 640, height: 360, fps: 30, maxBitrate: 600_000 },
  standard: { label: 'Standard (720p)', width: 1280, height: 720, fps: 30, maxBitrate: 2_500_000 },
  high: { label: 'High (1080p)', width: 1920, height: 1080, fps: 30, maxBitrate: 4_500_000 },
  // "Maximum" is capped at 1080p30 by default to protect phones (see plan, risks).
  max: { label: 'Maximum (device, up to 1080p)', width: 1920, height: 1080, fps: 30, maxBitrate: 6_000_000 },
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
  | { type: 'join'; sessionId: string; token: string; pin?: string; device?: { type: string; browser: string; os: string } }
  | { type: 'ready' } // sender: guest pressed Start Sharing
  | { type: 'stopped' } // sender: guest pressed Stop Sharing
  // gen = the sender's peer-connection generation; a new gen means "new RTCPeerConnection".
  | { type: 'signal'; gen: number; description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit | null }
  | { type: 'conn'; state: 'connecting' | 'live' | 'reconnecting' | 'failed' } // viewer reports media state
  | { type: 'stats'; stats: StatsSummary } // viewer
  | { type: 'request-quality'; quality: QualityPreset } // viewer
  | { type: 'request-restart' } // viewer asks sender to ICE-restart / renegotiate
  | { type: 'ping' };

// ---------- server -> client ----------
export type ServerMessage =
  | { type: 'joined'; role: Role; session: PublicSessionInfo; iceServers: RTCIceServer[]; peerPresent: boolean; peerReady: boolean }
  | { type: 'peer-joined'; role: Role }
  | { type: 'peer-left'; role: Role }
  | { type: 'peer-ready' } // to viewer: sender is sharing
  | { type: 'peer-stopped' } // to viewer: sender stopped sharing
  | { type: 'start'; relayOnly?: boolean } // to sender: create a fresh offer
  | { type: 'restart' } // to sender: ICE restart requested by viewer
  | { type: 'signal'; gen: number; description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit | null }
  | { type: 'quality'; quality: QualityPreset } // to sender
  | { type: 'state'; connectionState: ConnectionState; lifecycle: Lifecycle }
  | { type: 'session-ended'; reason: 'ended_by_staff' | 'expired' | 'max_duration' | 'revoked' }
  | { type: 'error'; code: 'invalid_link' | 'pin_required' | 'pin_invalid' | 'pin_locked' | 'bad_message' | 'not_joined' | 'role_conflict' | 'rate_limited'; message: string }
  | { type: 'pong' };

export const HEARTBEAT_INTERVAL_MS = 10_000;
export const HEARTBEAT_TIMEOUT_MS = 25_000;
