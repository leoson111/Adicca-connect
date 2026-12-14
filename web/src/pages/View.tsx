import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft, BarChart3, EyeOff, FlipHorizontal2, FlipVertical2, Maximize, Minimize, PhoneOff, RefreshCw, Repeat, RotateCcw, RotateCw,
  Scan, Expand, Undo2, Volume2, VolumeX,
} from 'lucide-react';
import { QUALITY_PRESETS, type QualityPreset } from '../../../shared/protocol';
import { takeToken } from '../lib/token';
import { networkQuality } from '../lib/stats';
import { fmtDuration } from '../lib/media';
import { api } from '../lib/api';
import { useViewer } from '../lib/useViewer';
import { Logo, QualityDot, StatusBadge } from '../components/ui';

export default function ViewPage() {
  const { id = '' } = useParams();
  // A link token is optional: signed-in staff can open /view/:id for sessions they may access.
  const [token] = useState(() => takeToken(id));
  const v = useViewer({ sessionId: id, token });
  const [isStaff, setIsStaff] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [clean, setClean] = useState(false);
  const [now, setNow] = useState(Date.now());
  // Display-only transforms. The transmitted video is never modified.
  const [rotation, setRotation] = useState(0);
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [fit, setFit] = useState<'fit' | 'actual'>('fit');
  const [zoom, setZoom] = useState(1);
  const [volume, setVolume] = useState(1);
  const [muted, setMutedState] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [box, setBox] = useState({ w: 0, h: 0, vw: 16, vh: 9 });
  const stageRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => { api('/api/auth/me').then(() => setIsStaff(true)).catch(() => {}); }, []);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  useLayoutEffect(() => {
    const el = stageRef.current, vid = v.videoRef.current;
    if (!el || !vid) return;
    const update = () => setBox({ w: el.clientWidth, h: el.clientHeight, vw: vid.videoWidth || 16, vh: vid.videoHeight || 9 });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    vid.addEventListener('resize', update);
    vid.addEventListener('loadedmetadata', update);
    update();
    return () => { ro.disconnect(); vid.removeEventListener('resize', update); vid.removeEventListener('loadedmetadata', update); };
  }, [v.phase, v.videoRef]);

  useEffect(() => {
    const onFs = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  useEffect(() => { if (v.videoRef.current) v.videoRef.current.volume = volume; }, [volume, v.videoRef]);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void rootRef.current?.requestFullscreen?.();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'SELECT' || tag === 'INPUT') return;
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

  const setMuted = (m: boolean) => { setMutedState(m); v.setMuted(m); };
  const endSession = async () => {
    if (!window.confirm('End this session for everyone? All links stop working.')) return;
    await api(`/api/sessions/${id}/end`, { method: 'POST' }).catch(() => {});
  };

  const q = networkQuality(v.stats, v.hasVideo && v.state === 'live' && !v.interrupted);
  const duration = v.info?.startedAt ? Math.max(0, (now - Date.parse(v.info.startedAt)) / 1000) : 0;

  if (v.phase === 'invalid' || v.phase === 'ended' || v.phase === 'replaced') {
    return (
      <div className="grid h-full place-items-center bg-navy-950 p-6 text-center text-white">
        <div>
          <div className="flex justify-center"><Logo dark /></div>
          <h2 className="mt-6 text-lg font-semibold">{v.phase === 'ended' ? 'Session ended' : v.phase === 'replaced' ? 'Opened in another window' : 'You cannot view this session'}</h2>
          <p className="mt-2 text-sm text-slate-400">
            {v.phase === 'ended' ? v.endedMsg : v.phase === 'replaced' ? 'This session is now being watched in another window or tab.' : token ? 'This viewer link is invalid or has expired.' : 'Sign in with an account that has access to this session.'}
          </p>
          <div className="mt-5 flex justify-center gap-2">
            {v.phase === 'replaced' && <button onClick={v.reconnect} className="rounded-xl bg-brand-500 px-4 py-2 text-sm font-medium hover:bg-brand-600">Watch here</button>}
            {isStaff ? <Link to="/admin" className="rounded-xl bg-white/10 px-4 py-2 text-sm hover:bg-white/20">Back to dashboard</Link>
              : !token && <Link to={`/admin?next=/view/${id}`} className="rounded-xl bg-white/10 px-4 py-2 text-sm hover:bg-white/20">Sign in</Link>}
          </div>
        </div>
      </div>
    );
  }

  const waitingText = !v.senderSharing
    ? v.socket !== 'open' ? 'Connecting to server…' : 'Waiting for the sender to start sharing…'
    : 'Connecting to camera…';

  return (
    <div ref={rootRef} className="flex h-full flex-col bg-navy-950 text-white">
      {!clean && (
        <header className="flex items-center justify-between gap-4 border-b border-white/10 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-4">
            {isStaff ? <Link to="/admin" title="Back to dashboard" className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10"><ArrowLeft className="h-5 w-5" /></Link> : null}
            <Logo dark />
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold">{v.info?.name ?? '…'}</div>
              <div className="text-xs text-slate-400">{v.info?.organization}</div>
            </div>
          </div>
          <div className="flex items-center gap-3 text-sm">
            {v.info && <StatusBadge lifecycle={v.info.lifecycle} state={v.interrupted ? 'reconnecting' : v.state} />}
            <span className="tabular-nums text-slate-300">{fmtDuration(duration)}</span>
          </div>
        </header>
      )}

      <div className="relative flex min-h-0 flex-1">
        <div ref={stageRef} className="relative flex-1 overflow-hidden bg-black" onDoubleClick={toggleFullscreen}>
          <video ref={v.videoRef} playsInline autoPlay className="absolute left-1/2 top-1/2 max-w-none bg-black" style={videoStyle} />
          {!v.hasVideo && <div className="absolute inset-0 grid place-items-center text-sm text-slate-400">{waitingText}</div>}
          {v.interrupted && !v.gaveUp && (
            <div className="absolute inset-x-0 top-4 mx-auto w-fit rounded-full bg-amber-500/90 px-4 py-2 text-sm font-medium text-black">Connection interrupted. Attempting to reconnect…</div>
          )}
          {v.gaveUp && (
            <div className="absolute inset-0 grid place-items-center bg-black/70">
              <div className="text-center">
                <p className="mb-3 text-sm">The connection could not be restored automatically.</p>
                <button onClick={v.reconnect} className="rounded-xl bg-brand-500 px-4 py-2 text-sm font-medium hover:bg-brand-600">Reconnect</button>
              </div>
            </div>
          )}
          {v.needsUnmute && v.hasVideo && (
            <button onClick={() => setMuted(false)} className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-white px-4 py-2 text-sm font-medium text-navy-900 shadow">Click to enable audio</button>
          )}
          {clean && (
            <button onClick={() => setClean(false)} title="Exit clean view (Esc)" className="absolute right-3 top-3 rounded-full bg-black/40 p-2 opacity-0 transition hover:opacity-100"><EyeOff className="h-4 w-4" /></button>
          )}
        </div>

        {showStats && !clean && (
          <aside className="w-64 shrink-0 space-y-2 overflow-y-auto border-l border-white/10 bg-navy-900 p-4 text-sm">
            <div className="mb-2 font-semibold">Connection</div>
            <Stat k="Network" v={<QualityDot q={q} />} />
            <Stat k="Resolution" v={v.stats?.width ? `${v.stats.width} × ${v.stats.height}` : '—'} />
            <Stat k="Frame rate" v={v.stats?.fps != null ? `${Math.round(v.stats.fps)} fps` : '—'} />
            <Stat k="Incoming bitrate" v={v.stats?.bitrateKbps != null ? `${(v.stats.bitrateKbps / 1000).toFixed(2)} Mbps` : '—'} />
            <Stat k="Round trip" v={v.stats?.rttMs != null ? `${v.stats.rttMs} ms` : '—'} />
            <Stat k="Packet loss" v={v.stats?.packetLossPct != null ? `${v.stats.packetLossPct}%` : '—'} />
            <Stat k="Route" v={v.stats?.connectionType === 'relay' ? 'TURN relay' : v.stats?.connectionType === 'direct' ? 'Direct' : '—'} />
            <Stat k="WebRTC state" v={v.stats?.pcState ?? '—'} />
            <Stat k="Duration" v={fmtDuration(duration)} />
            <div className="pt-3">
              <div className="mb-1 text-xs text-slate-400">Request quality from sender</div>
              <select className="w-full rounded-lg bg-white/10 px-2 py-1.5 text-sm" value={v.info?.quality ?? 'standard'}
                onChange={(e) => { const qq = e.target.value as QualityPreset; v.send({ type: 'request-quality', quality: qq }); v.setInfo((i) => (i ? { ...i, quality: qq } : i)); }}>
                {(Object.keys(QUALITY_PRESETS) as QualityPreset[]).map((k) => <option key={k} value={k} className="text-black">{QUALITY_PRESETS[k].label}</option>)}
              </select>
              <p className="mt-1 text-xs text-slate-500">Actual quality depends on the sender's camera and network.</p>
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
          <Tool title={muted ? 'Unmute' : 'Mute'} onClick={() => setMuted(!muted)}>{muted ? <VolumeX /> : <Volume2 />}</Tool>
          <input type="range" min={0} max={1} step={0.05} value={volume} onChange={(e) => setVolume(Number(e.target.value))} className="w-20 accent-brand-500" aria-label="Volume" />
          <Sep />
          <Tool title="Connection statistics" active={showStats} onClick={() => setShowStats((s) => !s)}><BarChart3 /></Tool>
          <Tool title="Clean view (C)" onClick={() => setClean(true)}><EyeOff /></Tool>
          <Tool title="Reconnect" onClick={v.reconnect}><RefreshCw /></Tool>
          <Tool title={fullscreen ? 'Exit full screen' : 'Full screen (F)'} onClick={toggleFullscreen}>{fullscreen ? <Minimize /> : <Maximize />}</Tool>
          {isStaff && <><Sep /><Tool title="End session" danger onClick={endSession}><PhoneOff /></Tool></>}
        </footer>
      )}
    </div>
  );
}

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
