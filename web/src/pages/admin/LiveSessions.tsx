import { useEffect, useRef, useState } from 'react';
import { Maximize2, PhoneOff, Square, Grid2x2, Grid3x3, Columns2, Volume2, VolumeX } from 'lucide-react';
import { api } from '../../lib/api';
import { networkQuality } from '../../lib/stats';
import { useViewer } from '../../lib/useViewer';
import type { AdminSession } from '../../lib/types';
import { Button, Empty, PageHeader, Pagination, QualityDot, StatusBadge, cardCls } from '../../components/ui';

const LAYOUTS = [
  { n: 1, label: 'Single', icon: Square, cols: 'grid-cols-1', scale: 1 },
  { n: 2, label: 'Two', icon: Columns2, cols: 'grid-cols-1 md:grid-cols-2', scale: 1.5 },
  { n: 4, label: 'Four', icon: Grid2x2, cols: 'grid-cols-1 md:grid-cols-2', scale: 2 },
  { n: 9, label: 'Nine', icon: Grid3x3, cols: 'grid-cols-2 md:grid-cols-3', scale: 3 },
] as const;

export default function LiveSessions() {
  const [layout, setLayout] = useState<(typeof LAYOUTS)[number]>(() => LAYOUTS.find((l) => String(l.n) === localStorage.getItem('adicca:grid')) ?? LAYOUTS[2]);
  const [sessions, setSessions] = useState<AdminSession[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  useEffect(() => { localStorage.setItem('adicca:grid', String(layout.n)); setPage(1); }, [layout]);
  useEffect(() => {
    const load = () => api<{ sessions: AdminSession[]; total: number }>(`/api/sessions?status=open&sort=createdAt&order=desc&page=${page}&pageSize=${layout.n}`)
      .then((r) => { setSessions(r.sessions); setTotal(r.total); }).catch(() => {});
    void load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [page, layout]);

  return (
    <>
      <PageHeader title="Live Sessions" subtitle="Each tile is a live connection. Tiles off screen disconnect to save bandwidth; grids request lower resolution."
        actions={<div className="flex gap-1 rounded-xl bg-slate-100 p-1 dark:bg-white/5">{LAYOUTS.map((l) => (
          <button key={l.n} onClick={() => setLayout(l)} title={`${l.label} camera view`}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm ${layout.n === l.n ? 'bg-white shadow-sm dark:bg-navy-800' : 'text-slate-500'}`}><l.icon className="h-4 w-4" /> {l.n}</button>
        ))}</div>} />
      {sessions.length === 0 ? <div className={cardCls}><Empty>No open sessions. Create one from the Dashboard.</Empty></div> : (
        <div className={`grid gap-4 ${layout.cols}`}>
          {sessions.map((s) => <Tile key={s.id} s={s} scale={layout.scale} tall={layout.n === 1} />)}
        </div>
      )}
      {total > layout.n && <div className={`${cardCls} mt-4`}><Pagination page={page} pageSize={layout.n} total={total} onPage={setPage} /></div>}
    </>
  );
}

function Tile({ s, scale, tall }: { s: AdminSession; scale: number; tall: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [muted, setMuted] = useState(true);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.1 });
    if (ref.current) io.observe(ref.current);
    return () => io.disconnect();
  }, []);
  const v = useViewer({ sessionId: s.id, enabled: visible, scale, startMuted: true });
  const q = networkQuality(v.stats, v.hasVideo && v.state === 'live' && !v.interrupted);
  const end = async () => {
    if (!window.confirm(`End "${s.name}"?`)) return;
    await api(`/api/sessions/${s.id}/end`, { method: 'POST' });
  };
  const overlay = v.phase === 'replaced' ? 'Open in another window' : v.phase === 'ended' ? 'Session ended' : v.phase === 'invalid' ? 'Not available' :
    v.interrupted ? 'Reconnecting…' : !v.hasVideo ? (v.senderSharing ? 'Connecting…' : 'Waiting for sender') : null;
  return (
    <div ref={ref} className={`${cardCls} overflow-hidden`}>
      <div className={`relative bg-black ${tall ? 'aspect-video max-h-[70vh] w-full' : 'aspect-video'}`}>
        <video ref={v.videoRef} playsInline autoPlay muted className="absolute inset-0 h-full w-full object-contain" />
        {overlay && <div className="absolute inset-0 grid place-items-center text-sm text-slate-400">
          <div className="text-center">{overlay}{v.phase === 'replaced' && <div className="mt-2"><Button size="sm" variant="dark" onClick={v.reconnect}>Watch here</Button></div>}</div></div>}
        {v.state === 'live' && v.hasVideo && <span className="absolute left-2 top-2 flex items-center gap-1.5 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />LIVE</span>}
      </div>
      <div className="flex items-center gap-3 px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium text-navy-900 dark:text-white">{s.name}</div>
          <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500"><StatusBadge lifecycle={s.lifecycle} state={v.phase === 'joined' ? v.state : s.connectionState} /><QualityDot q={q} />
            {v.stats?.height ? <span className="tabular-nums">{v.stats.height}p</span> : null}</div>
        </div>
        <button title={muted ? 'Unmute' : 'Mute'} onClick={() => { setMuted(!muted); v.setMuted(!muted); }} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10">{muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}</button>
        <a href={`/view/${s.id}`} target="_blank" rel="noopener" title="Expand" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10"><Maximize2 className="h-4 w-4" /></a>
        <button title="End session" onClick={end} className="rounded-lg p-1.5 text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10"><PhoneOff className="h-4 w-4" /></button>
      </div>
    </div>
  );
}
