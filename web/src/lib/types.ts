import type { ConnectionState, Lifecycle, QualityPreset, Role, StatsSummary } from '../../../shared/protocol';

export interface AdminSession {
  id: string; name: string; clientName: string | null; reference: string | null; remarks: string | null;
  createdBy: { id: string; name: string };
  quality: QualityPreset; microphoneEnabled: boolean; obsEnabled: boolean; hasPin: boolean;
  lifecycle: Lifecycle; connectionState: ConnectionState;
  createdAt: string; inviteExpiresAt: string; startedAt: string | null; endedAt: string | null; endReason: string | null; maxDurationSec: number;
  senderDevice: { type: string; browser: string; os: string } | null; lastStats: (StatsSummary & { at: string }) | null;
  presence?: Role[];
}
export interface Links { session: AdminSession; senderUrl?: string; viewerUrl?: string; obsUrl?: string; senderQr?: string }
export interface SessionDetail {
  session: AdminSession;
  events: Array<{ at: string; type: string; description: string | null; actor: string }>;
  participants: Array<{ role: string; deviceType: string | null; browser: string | null; os: string | null; connectionType: string | null; resolution: string | null; connectedAt: string; disconnectedAt: string | null; status: string }>;
}
export const isOpen = (s: { lifecycle: Lifecycle }) => s.lifecycle === 'created' || s.lifecycle === 'active';
