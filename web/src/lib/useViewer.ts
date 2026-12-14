import { useCallback, useEffect, useRef, useState } from 'react';
import type { ConnectionState, PublicSessionInfo, ServerMessage, StatsSummary } from '../../../shared/protocol';
import { SignalClient, type SocketStatus } from './signalling';
import { StatsSampler } from './stats';

export type ViewerPhase = 'connecting' | 'joined' | 'invalid' | 'ended' | 'replaced';
const GIVE_UP_MS = 120_000;
const END_TEXT = { ended_by_staff: 'The session was ended.', expired: 'The invitation expired.', max_duration: 'The maximum session duration was reached.', revoked: 'This viewing link was revoked.' } as const;

/**
 * Receives one session's camera over WebRTC. Used by the full viewer, the Live
 * Sessions grid tiles and the OBS page. The sender is always the offerer.
 */
export function useViewer(opts: { sessionId: string; token?: string | null; enabled?: boolean; scale?: number; startMuted?: boolean }) {
  const { sessionId, token, enabled = true, scale = 1, startMuted = false } = opts;
  const [phase, setPhase] = useState<ViewerPhase>('connecting');
  const [info, setInfo] = useState<PublicSessionInfo | null>(null);
  const [state, setState] = useState<ConnectionState>('waiting_sender');
  const [socket, setSocket] = useState<SocketStatus>('connecting');
  const [senderSharing, setSenderSharing] = useState(false);
  const [hasVideo, setHasVideo] = useState(false);
  const [interrupted, setInterrupted] = useState(false);
  const [gaveUp, setGaveUp] = useState(false);
  const [needsUnmute, setNeedsUnmute] = useState(false);
  const [stats, setStats] = useState<StatsSummary | null>(null);
  const [endedMsg, setEndedMsg] = useState('');

  const videoRef = useRef<HTMLVideoElement>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const genRef = useRef(-1);
  const pending = useRef<RTCIceCandidateInit[]>([]);
  const iceRef = useRef<RTCIceServer[]>([]);
  const clientRef = useRef<SignalClient | null>(null);
  const reportedLive = useRef(false);
  const discTimer = useRef<number | undefined>(undefined);
  const giveUpTimer = useRef<number | undefined>(undefined);
  const sampler = useRef(new StatsSampler());
  const scaleRef = useRef(scale);
  const mutedRef = useRef(startMuted);

  const send = useCallback((m: Parameters<SignalClient['send']>[0]) => clientRef.current?.send(m), []);

  const closePeer = useCallback(() => {
    clearTimeout(discTimer.current);
    const pc = pcRef.current;
    pcRef.current = null;
    if (pc) { pc.ontrack = null; pc.onicecandidate = null; pc.onconnectionstatechange = null; pc.close(); }
    pending.current = [];
    reportedLive.current = false;
  }, []);

  const clearVideo = useCallback(() => {
    if (videoRef.current) videoRef.current.srcObject = null;
    setHasVideo(false);
    setStats(null);
  }, []);

  const stopGiveUp = () => { clearTimeout(giveUpTimer.current); giveUpTimer.current = undefined; setGaveUp(false); };
  const startGiveUp = () => {
    if (giveUpTimer.current) return;
    giveUpTimer.current = window.setTimeout(() => { setGaveUp(true); send({ type: 'conn', state: 'failed' }); }, GIVE_UP_MS);
  };

  const playVideo = async () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = mutedRef.current;
    try { await v.play(); setNeedsUnmute(false); } catch {
      // Autoplay with sound blocked: play muted and offer a click to enable audio.
      v.muted = true;
      await v.play().catch(() => {});
      if (!mutedRef.current) setNeedsUnmute(true);
    }
  };

  const newPeer = (gen: number) => {
    closePeer();
    genRef.current = gen;
    const pc = new RTCPeerConnection({ iceServers: iceRef.current });
    pcRef.current = pc;
    pc.ontrack = (e) => {
      const v = videoRef.current;
      if (!v) return;
      const stream = e.streams[0] ?? new MediaStream([e.track]);
      if (v.srcObject !== stream) { v.srcObject = stream; void playVideo(); }
      setHasVideo(true);
    };
    pc.onicecandidate = (e) => send({ type: 'signal', gen, candidate: e.candidate ? e.candidate.toJSON() : null });
    pc.onconnectionstatechange = () => {
      if (pc !== pcRef.current) return;
      const st = pc.connectionState;
      if (st === 'connected') {
        clearTimeout(discTimer.current);
        setInterrupted(false);
        stopGiveUp();
        if (scaleRef.current > 1) send({ type: 'request-scale', factor: scaleRef.current });
      } else if (st === 'disconnected') {
        setInterrupted(true);
        reportedLive.current = false;
        send({ type: 'conn', state: 'reconnecting' });
        startGiveUp();
        clearTimeout(discTimer.current);
        discTimer.current = window.setTimeout(() => { if (pc.connectionState !== 'connected') send({ type: 'request-restart' }); }, 5000);
      } else if (st === 'failed') {
        setInterrupted(true);
        reportedLive.current = false;
        send({ type: 'conn', state: 'reconnecting' });
        send({ type: 'request-restart' });
        startGiveUp();
      }
    };
    send({ type: 'conn', state: 'connecting' });
    return pc;
  };

  const handleSignal = async (m: Extract<ServerMessage, { type: 'signal' }>) => {
    let pc = pcRef.current;
    if (!pc || m.gen !== genRef.current) {
      if (m.description?.type !== 'offer') { if (m.gen > genRef.current && m.candidate) pending.current.push(m.candidate); return; }
      const early = m.gen > genRef.current ? pending.current : [];
      pc = newPeer(m.gen);
      pending.current = early;
    }
    try {
      if (m.description?.type === 'offer') {
        await pc.setRemoteDescription(m.description);
        for (const c of pending.current.splice(0)) await pc.addIceCandidate(c).catch(() => {});
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        send({ type: 'signal', gen: m.gen, description: pc.localDescription!.toJSON() });
      } else if (m.candidate) {
        if (pc.remoteDescription) await pc.addIceCandidate(m.candidate).catch(() => {});
        else pending.current.push(m.candidate);
      }
    } catch { send({ type: 'request-restart' }); }
  };

  useEffect(() => {
    if (!enabled) return;
    setPhase('connecting');
    const client = new SignalClient(async (m) => {
      switch (m.type) {
        case 'joined':
          setInfo(m.session); setState(m.session.connectionState);
          iceRef.current = m.iceServers; setPhase('joined'); setSenderSharing(m.senderReady);
          break;
        case 'error':
          if (m.code === 'invalid_link') setPhase('invalid');
          if (m.code === 'role_conflict') { setPhase('replaced'); closePeer(); clearVideo(); }
          break;
        case 'peer-ready': setSenderSharing(true); break;
        case 'peer-stopped': setSenderSharing(false); closePeer(); clearVideo(); stopGiveUp(); setInterrupted(false); break;
        case 'peer-left': if (m.role === 'sender') { setSenderSharing(false); closePeer(); clearVideo(); setInterrupted(false); } break;
        case 'signal': await handleSignal(m); break;
        case 'state':
          setState(m.connectionState);
          setInfo((i) => (i ? { ...i, lifecycle: m.lifecycle, connectionState: m.connectionState, startedAt: i.startedAt ?? (m.connectionState === 'live' ? new Date().toISOString() : null) } : i));
          break;
        case 'session-ended':
          setPhase('ended'); setEndedMsg(END_TEXT[m.reason]);
          closePeer(); clearVideo(); client.close();
          break;
      }
    }, setSocket);
    clientRef.current = client;
    client.connect(token ? { type: 'join', sessionId, token } : { type: 'join', sessionId });
    return () => { client.close(); clientRef.current = null; closePeer(); clearVideo(); clearTimeout(giveUpTimer.current); giveUpTimer.current = undefined; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, token, enabled]);

  // Ask the sender to scale this stream (grid tiles) when the layout changes.
  useEffect(() => {
    scaleRef.current = scale;
    if (pcRef.current?.connectionState === 'connected') send({ type: 'request-scale', factor: scale });
  }, [scale, send]);

  // Real statistics; "Live" is reported only once frames are actually decoded.
  useEffect(() => {
    if (!enabled) return;
    let n = 0;
    const t = window.setInterval(async () => {
      const pc = pcRef.current;
      if (!pc) return;
      const s = await sampler.current.sample(pc, 'inbound').catch(() => null);
      if (!s) return;
      setStats(s);
      if (!reportedLive.current && pc.connectionState === 'connected' && (s.framesDecoded ?? 0) > 0) {
        reportedLive.current = true;
        send({ type: 'conn', state: 'live' });
      }
      if (++n % 5 === 0) { const { framesDecoded, ...rest } = s; void framesDecoded; send({ type: 'stats', stats: rest }); }
    }, 2000);
    return () => clearInterval(t);
  }, [enabled, send]);

  const reconnect = useCallback(() => {
    stopGiveUp(); setInterrupted(false);
    closePeer(); clearVideo();
    setPhase('connecting');
    clientRef.current?.reconnectNow(); // fresh join -> the sender makes a fresh offer
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closePeer, clearVideo]);

  const setMuted = useCallback((m: boolean) => {
    mutedRef.current = m;
    if (videoRef.current) { videoRef.current.muted = m; if (!m) void videoRef.current.play(); }
    if (!m) setNeedsUnmute(false);
  }, []);

  return { videoRef, phase, info, setInfo, state, socket, senderSharing, hasVideo, interrupted, gaveUp, needsUnmute, stats, endedMsg, reconnect, send, setMuted };
}
