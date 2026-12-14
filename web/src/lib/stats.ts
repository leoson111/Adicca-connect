import type { StatsSummary } from '../../../shared/protocol';

/** Reads real WebRTC statistics. Call repeatedly; bitrate is computed from the previous sample. */
export class StatsSampler {
  private prev: { bytes: number; ts: number } | null = null;

  async sample(pc: RTCPeerConnection, direction: 'inbound' | 'outbound'): Promise<StatsSummary & { framesDecoded?: number }> {
    const report = await pc.getStats();
    const out: StatsSummary & { framesDecoded?: number } = { pcState: pc.connectionState, connectionType: 'unknown' };
    let pairId: string | undefined;
    const byId = new Map<string, any>();
    report.forEach((s: any) => byId.set(s.id, s));
    report.forEach((s: any) => {
      if (s.type === 'transport' && s.selectedCandidatePairId) pairId = s.selectedCandidatePairId;
    });
    report.forEach((s: any) => {
      if (!pairId && s.type === 'candidate-pair' && (s.selected || s.nominated) && s.state === 'succeeded') pairId = s.id;
      if (s.kind !== 'video') return;
      if (direction === 'inbound' && s.type === 'inbound-rtp') {
        out.width = s.frameWidth; out.height = s.frameHeight; out.fps = s.framesPerSecond;
        out.framesDecoded = s.framesDecoded;
        const lost = s.packetsLost ?? 0, recv = s.packetsReceived ?? 0;
        out.packetLossPct = recv + lost > 0 ? Math.round((lost / (recv + lost)) * 1000) / 10 : 0;
        this.rate(out, s.bytesReceived, s.timestamp);
      }
      if (direction === 'outbound' && s.type === 'outbound-rtp') {
        out.width = s.frameWidth; out.height = s.frameHeight; out.fps = s.framesPerSecond;
        this.rate(out, s.bytesSent, s.timestamp);
      }
    });
    const pair = pairId ? byId.get(pairId) : undefined;
    if (pair) {
      if (typeof pair.currentRoundTripTime === 'number') out.rttMs = Math.round(pair.currentRoundTripTime * 1000);
      const local = byId.get(pair.localCandidateId), remote = byId.get(pair.remoteCandidateId);
      out.connectionType = local?.candidateType === 'relay' || remote?.candidateType === 'relay' ? 'relay' : 'direct';
    }
    return out;
  }

  private rate(out: StatsSummary, bytes: number | undefined, ts: number) {
    if (typeof bytes !== 'number') return;
    if (this.prev && ts > this.prev.ts && bytes >= this.prev.bytes) {
      out.bitrateKbps = Math.round(((bytes - this.prev.bytes) * 8) / (ts - this.prev.ts));
    }
    this.prev = { bytes, ts };
  }
}

export function networkQuality(s: StatsSummary | null, connected: boolean): 'good' | 'moderate' | 'poor' | 'offline' {
  if (!connected || !s) return 'offline';
  const loss = s.packetLossPct ?? 0, rtt = s.rttMs ?? 0, fps = s.fps ?? 30;
  if (loss > 5 || rtt > 400 || fps < 10) return 'poor';
  if (loss > 1.5 || rtt > 200 || fps < 20) return 'moderate';
  return 'good';
}
