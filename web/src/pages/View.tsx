import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  BarChart3, EyeOff, FlipHorizontal2, FlipVertical2, Maximize, Minimize, PhoneOff, RefreshCw, Repeat, RotateCcw, RotateCw,
  Scan, Expand, Undo2, Volume2, VolumeX,
} from 'lucide-react';
import { QUALITY_PRESETS, type ConnectionState, type PublicSessionInfo, type QualityPreset, type ServerMessage, type StatsSummary } from '../../../shared/protocol';
import { SignalClient, type SocketStatus } from '../lib/signalling';
import { takeToken } from '../lib/token';
import { StatsSampler, networkQuality } from '../lib/stats';
import { fmtDuration } from '../lib/media';
import { api } from '../lib/api';
import { Logo, QualityDot, StatusBadge } from '../components/ui';

type Phase = 'connecting' | 'joined' | 'invalid' | 'ended';
const GIVE_UP_MS = 120_000;

export default function ViewPage() {
  const { id = '' } = useParams();
  const [phase, setPhase] = useState<Phase>('connecting');
  const [info, setInfo] = useState<PublicSessionInfo | null>(null);
  const [state, setState] = useState<ConnectionState>('waiting_sender');
  const [socket, setSocket] = useState<SocketStatus>('connecting');
  const [senderSharing, setSenderSharing] = useState(false);
  const [hasVideo, setHasVideo] = useState(false);
  const [interrupted, setInterrupted] = useState(false);
  const [gaveUp, setGaveUp] = useState(false);
  const [needsUnmute, setNeedsUnmute] = useState(false);
  const [stats, setStats] = useState<StatsSummary | null>(null);
  const [showStats, setShowStats] = useState(false);
  const [clean, setClean] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [endedMsg, setEndedMsg] = useState('');
  // Display-only transforms. The transmitted video is never modified.
  const [rotation, setRotation] = useState(0);
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [fit, setFit] = useState<'fit' | 'actual'>('fit');
  const [zoom, setZoom] = useState(1);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [box, setBox] = useState({ w: 0, h: 0, vw: 16, vh: 9 });

  const stageRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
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

  const send = (m: Parameters<SignalClient['send']>[0]) => clientRef.current?.send(m);

  const closePeer = useCallback(() => {
    clearTimeout(discTimer.current);
    const pc = pcRef.current;
    pcRef.current = null;
    if (pc) { pc.ontrack = null; pc.onicecandidate = null; pc.onconnectionstatechange = null; pc.close(); }
    pending.current = [];
    reportedLive.current = false;
  }, []);

  const clearVideo = () => {
    if (videoRef.current) videoRef.current.srcObject = null;
    setHasVideo(false);
    setStats(null);
  };

  const startGiveUp = () => {
    if (giveUpTimer.current) return;
    giveUpTimer.current = window.setTimeout(() => {
      setGaveUp(true);
      send({ type: 'conn', state: 'failed' });
    }, GIVE_UP_MS);
  };
  const stopGiveUp = () => { clearTimeout(giveUpTimer.current); giveUpTimer.current = undefined; setGaveUp(false); };

  const playVideo = async () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = muted;
    try { await v.play(); setNeedsUnmute(false); } catch {
      // Autoplay with sound blocked: play muted and offer a click to enable audio.
      v.muted = true;
      await v.play().catch(() => {});
      setNeedsUnmute(true);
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
      } else if (st === 'disconnected') {
        setInterrupted(true);
        send({ type: 'conn', state: 'reconnecting' });
        reportedLive.current = false;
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
      const early = m.gen > genRef.current ? [] : pending.current;
      pc = newPeer(m.gen);
      pending.current = early;
    }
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
  };

  // ---------- signalling ----------
  useEffect(() => {
    const token = takeToken(id);
    if (!token) { setPhase('invalid'); return; }
    api<{ role: string }>('/api/auth/me').then(() => setIsAdmin(true)).catch(() => {});
    const client = new SignalClient(async (m) => {
      switch (m.type) {
        case 'joined':
          setInfo(m.session); setState(m.session.connectionState);
          iceRef.current = m.iceServers; setPhase('joined'); setSenderSharing(m.peerReady);
          break;
        case 'error':
          if (m.code === 'invalid_link') setPhase('invalid');
          if (m.code === 'role_conflict') { setPhase('ended'); setEndedMsg('This viewer link was opened in another window.'); closePeer(); clearVideo(); }
          break;
        case 'peer-ready': setSenderSharing(true); break;
        case 'peer-stopped': setSenderSharing(false); closePeer(); clearVideo(); stopGiveUp(); setInterrupted(false); break;
        case 'peer-left': if (m.role === 'sender') { setSenderSharing(false); closePeer(); clearVideo(); setInterrupted(false); } break;
        case 'signal': await handleSignal(m); break;
        case 'state': setState(m.connectionState); setInfo((i) => (i ? { ...i, lifecycle: m.lifecycle, connectionState: m.connectionState, startedAt: i.startedAt ?? (m.connectionState === 'live' ? new Date().toISOString() : null) } : i)); break;
        case 'session-ended':
          setPhase('ended');
          setEndedMsg({ ended_by_staff: 'The session was ended.', expired: 'The invitation expired.', max_duration: 'The maximum session duration was reached.', revoked: 'This viewer link was revoked.' }[m.reason]);
          closePeer(); clearVideo(); client.close();
          break;
      }
    }, setSocket);
    clientRef.current = client;
    client.connect({ type: 'join', sessionId: id, token });
    return () => { client.close(); closePeer(); clearTimeout(giveUpTimer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // ---------- real statistics ----------
  useEffect(() => {
    let n = 0;
    const t = window.setInterval(async () => {
      setNow(Date.now());
      const pc = pcRef.current;
      if (!pc) return;
      const s = await sampler.current.sample(pc, 'inbound').catch(() => null);
      if (!s) return;
      setStats(s);
      // "Live" only once video frames are actually being decoded.
      if (!reportedLive.current && pc.connectionState === 'connected' && (s.framesDecoded ?? 0) > 0) {
        reportedLive.current = true;
        send({ type: 'conn', state: 'live' });
      }
      if (++n % 5 === 0) { const { framesDecoded, ...rest } = s; void framesDecoded; send({ type: 'stats', stats: rest }); }
    }, 2000);
    return () => clearInterval(t);
  }, []);

  // ---------- layout: rotation-aware fit ----------
  useLayoutEffect(() => {
    const el = stageRef.current, v = videoRef.current;
    if (!el || !v) return;
    const update = () => setBox({ w: el.clientWidth, h: el.clientHeight, vw: v.videoWidth || 16, vh: v.videoHeight || 9 });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    v.addEventListener('resize', update);
    v.addEventListener('loadedmetadata', update);
    update();
    return () => { ro.disconnect(); v.removeEventListener('resize', update); v.removeEventListener('loadedmetadata', update); };
  }, [phase]);

  useEffect(() => {
    const onFs = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  useEffect(() => {
    if (videoRef.current) { videoRef.current.volume = volume; videoRef.current.muted = muted; }
  }, [volume, muted]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'SELECT' || (e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.key === 'c') setClean((c) => !c);
      if (e.key === 'f') toggleFullscreen();
      if (e.key === 'Escape') setClean(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const rotated = rotation % 180 !== 0;
  const dw = rotated ? box.vh : box.vw, dh = rotated ? box.vw : box.vh;
  const scale = fit === 'fit' ? Math.min(box.w / dw, box.h / dh) || 1 : 1;
  const videoStyle: React.CSSProperties = {
    width: box.vw * scale, height: box.vh * scale,
    transform: `translate(-50%, -50%) rotate(${rotation}deg) scale(${flipH ? -zoom : zoom}, ${flipV ? -zoom : zoom})`,
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void rootRef.current?.requestFullscreen?.();
  };

  const reconnect = () => {
    stopGiveUp(); setInterrupted(false);
    closePeer(); clearVideo();
    clientRef.current?.reconnectNow(); // fresh join -> server asks the sender for a fresh offer
  };

  const endSession = async () => {
    if (!confirmEnd()) return;
    await api(`/api/sessions/${id}/end`, { method: 'POST' }).catch(() => {});
  };

  const q = networkQuality(stats, hasVideo && state === 'live' && !interrupted);
  const duration = info?.startedAt ? Math.max(0, (now - Date.parse(info.startedAt)) / 1000) : 0;

  if (phase === 'invalid' || phase === 'ended') {
    return (
      <div className="grid h-full place-items-center bg-navy-950 p-6 text-center text-white">
        <div>
          <Logo dark />
          <h2 className="mt-6 text-lg font-semibold">{phase === 'ended' ? 'Session ended' : 'This viewer link is invalid or has expired'}</h2>
          <p className="mt-2 text-sm text-slate-400">{endedMsg || 'Ask for a new viewer link from the dashboard.'}</p>
        </div>
      </div>
    );
  }

  const waitingText = !senderSharing
    ? socket !== 'open' ? 'Connecting to server…' : 'Waiting for the sender to start sharing…'
    : 'Connecting to camera…';

  return (
    <div ref={rootRef} className="flex h-full flex-col bg-navy-950 text-white">
      {!clean && (
        <header className="flex items-center justify-between gap-4 border-b border-white/10 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-4">
            <Logo dark />
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold">{info?.name ?? '…'}</div>
              <div className="text-xs text-slate-400">{info?.organization}</div>
            </div>
          </div>
          <div className="flex items-center gap-3 text-sm">
            {info && <StatusBadge lifecycle={info.lifecycle} state={interrupted ? 'reconnecting' : state} />}
            <span className="tabular-nums text-slate-300">{fmtDuration(duration)}</span>
          </div>
        </header>
      )}

      <div className="relative flex min-h-0 flex-1">
        <div ref={stageRef} className="relative flex-1 overflow-hidden bg-black" onDoubleClick={toggleFullscreen}>
          <video ref={videoRef} playsInline autoPlay className="absolute left-1/2 top-1/2 max-w-none bg-black" style={videoStyle} />
          {!hasVideo && <div className="absolute inset-0 grid place-items-center text-sm text-slate-400">{waitingText}</div>}
          {interrupted && !gaveUp && (
            <div className="absolute inset-x-0 top-4 mx-auto w-fit rounded-full bg-amber-500/90 px-4 py-2 text-sm font-medium text-black">Connection interrupted. Attempting to reconnect…</div>
          )}
          {gaveUp && (
            <div className="absolute inset-0 grid place-items-center bg-black/70">
              <div className="text-center">
                <p className="mb-3 text-sm">The connection could not be restored automatically.</p>
                <button onClick={reconnect} className="rounded-xl bg-brand-500 px-4 py-2 text-sm font-medium hover:bg-brand-600">Reconnect</button>
              </div>
            </div>
          )}
          {needsUnmute && hasVideo && (
            <button onClick={() => { setMuted(false); if (videoRef.current) { videoRef.current.muted = false; void videoRef.current.play(); } setNeedsUnmute(false); }}
              className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-white px-4 py-2 text-sm font-medium text-navy-900 shadow">
              Click to enable audio
            </button>
          )}
          {clean && (
            <button onClick={() => setClean(false)} title="Exit clean view (Esc)" className="absolute right-3 top-3 rounded-full bg-black/40 p-2 opacity-0 transition hover:opacity-100">
              <EyeOff className="h-4 w-4" />
            </button>
          )}
        </div>

        {showStats && !clean && (
          <aside className="w-64 shrink-0 space-y-2 border-l border-white/10 bg-navy-900 p-4 text-sm">
            <div className="mb-2 font-semibold">Connection</div>
            <Stat k="Network" v={<QualityDot q={q} />} />
            <Stat k="Resolution" v={stats?.width ? `${stats.width} × ${stats.height}` : '—'} />
            <Stat k="Frame rate" v={stats?.fps != null ? `${Math.round(stats.fps)} fps` : '—'} />
            <Stat k="Incoming bitrate" v={stats?.bitrateKbps != null ? `${(stats.bitrateKbps / 1000).toFixed(2)} Mbps` : '—'} />
            <Stat k="Round trip" v={stats?.rttMs != null ? `${stats.rttMs} ms` : '—'} />
            <Stat k="Packet loss" v={stats?.packetLossPct != null ? `${stats.packetLossPct}%` : '—'} />
            <Stat k="Route" v={stats?.connectionType === 'relay' ? 'TURN relay' : stats?.connectionType === 'direct' ? 'Direct' : '—'} />
            <Stat k="WebRTC state" v={stats?.pcState ?? '—'} />
            <Stat k="Duration" v={fmtDuration(duration)} />
            <div className="pt-3">
              <div className="mb-1 text-xs text-slate-400">Request quality from sender</div>
              <select className="w-full rounded-lg bg-white/10 px-2 py-1.5 text-sm" value={info?.quality ?? 'standard'}
                onChange={(e) => { const qq = e.target.value as QualityPreset; send({ type: 'request-quality', quality: qq }); setInfo((i) => (i ? { ...i, quality: qq } : i)); }}>
                {(Object.keys(QUALITY_PRESETS) as QualityPreset[]).map((k) => <option key={k} value={k} className="text-black">{QUALITY_PRESETS[k].label}</option>)}
              </select>
            </div>
          </aside>
        )}
      </div>

      {!clean && (
        <footer className="flex flex-wrap items-center justify-center gap-1 border-t border-white/10 px-3 py-2">
          <Tool title="Fit to screen" active={fit === 'fit'} onClick={() => setFit('fit')}><Expand /></Tool>
          <Tool title="Actual size" active={fit === 'actual'} onClick={() => setFit('actual')}><Scan /></Tool>
          <Sep />
          <Tool title="Rotate left 90°" onClick={() => setRotation((r) => (r + 270) % 360)}><RotateCcw /></Tool>
          <Tool title="Rotate right 90°" onClick={() => setRotation((r) => (r + 90) % 360)}><RotateCw /></Tool>
          <Tool title="Rotate 180°" onClick={() => setRotation((r) => (r + 180) % 360)}><Repeat /></Tool>
          <Tool title="Flip horizontal" active={flipH} onClick={() => setFlipH((f) => !f)}><FlipHorizontal2 /></Tool>
          <Tool title="Flip vertical" active={flipV} onClick={() => setFlipV((f) => !f)}><FlipVertical2 /></Tool>
          <Tool title="Reset orientation" onClick={() => { setRotation(0); setFlipH(false); setFlipV(false); setZoom(1); setFit('fit'); }}><Undo2 /></Tool>
          <Sep />
          <label className="flex items-center gap-2 px-2 text-xs text-slate-300" title="Digital zoom">
            Zoom <input type="range" min={1} max={4} step={0.1} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} className="w-20 accent-brand-500" />
          </label>
          <Tool title={muted ? 'Unmute' : 'Mute'} onClick={() => setMuted((m) => !m)}>{muted ? <VolumeX /> : <Volume2 />}</Tool>
          <input type="range" min={0} max={1} step={0.05} value={volume} onChange={(e) => setVolume(Number(e.target.value))} className="w-20 accent-brand-500" aria-label="Volume" />
          <Sep />
          <Tool title="Connection statistics" active={showStats} onClick={() => setShowStats((s) => !s)}><BarChart3 /></Tool>
          <Tool title="Clean view (C)" onClick={() => setClean(true)}><EyeOff /></Tool>
          <Tool title="Reconnect" onClick={reconnect}><RefreshCw /></Tool>
          <Tool title={fullscreen ? 'Exit full screen' : 'Full screen (F)'} onClick={toggleFullscreen}>{fullscreen ? <Minimize /> : <Maximize />}</Tool>
          {isAdmin && <><Sep /><Tool title="End session" danger onClick={endSession}><PhoneOff /></Tool></>}
        </footer>
      )}
    </div>
  );
}

function confirmEnd() { return window.confirm('End this session for both sides? The links will stop working.'); }

function Tool({ title, onClick, active, danger, children }: { title: string; onClick: () => void; active?: boolean; danger?: boolean; children: React.ReactNode }) {
  return (
    <button title={title} aria-label={title} onClick={onClick}
      className={`grid h-9 w-9 place-items-center rounded-lg transition [&>svg]:h-[18px] [&>svg]:w-[18px] ${danger ? 'bg-red-600 hover:bg-red-700' : active ? 'bg-brand-500 text-white' : 'text-slate-300 hover:bg-white/10 hover:text-white'}`}>
      {children}
    </button>
  );
}
const Sep = () => <span className="mx-1 h-5 w-px bg-white/15" />;
const Stat = ({ k, v }: { k: string; v: React.ReactNode }) => (
  <div className="flex justify-between gap-2"><span className="text-slate-400">{k}</span><span className="text-right tabular-nums">{v}</span></div>
);
