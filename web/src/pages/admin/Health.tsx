import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { CheckCircle2, XCircle } from 'lucide-react';
import { api } from '../../lib/api';
import { isAdmin, useAuth } from '../../lib/auth';
import { fmtDateTime } from '../../lib/media';
import { PageHeader, cardCls } from '../../components/ui';

interface H {
  server: { uptimeSec: number; node: string; rssMb: number; heapMb: number; load: number[]; cpus: number; freeMemMb: number; totalMemMb: number };
  database: { ok: boolean; latencyMs: number };
  signalling: { sockets: number; rooms: number; liveSessions: number };
  turn: { configured: boolean; host: string | null; reachable: boolean; latencyMs: number | null; urls: string[] };
  checkedAt: string;
}

export default function Health() {
  const { user } = useAuth();
  const [h, setH] = useState<H | null>(null);
  useEffect(() => { const load = () => api<H>('/api/system/health').then(setH).catch(() => {}); void load(); const t = setInterval(load, 10000); return () => clearInterval(t); }, []);
  if (!isAdmin(user)) return <Navigate to="/admin" replace />;
  const Ok = ({ ok }: { ok: boolean }) => ok ? <CheckCircle2 className="h-5 w-5 text-emerald-500" /> : <XCircle className="h-5 w-5 text-red-500" />;
  const up = h ? `${Math.floor(h.server.uptimeSec / 86400)}d ${Math.floor((h.server.uptimeSec % 86400) / 3600)}h ${Math.floor((h.server.uptimeSec % 3600) / 60)}m` : '—';
  const Card = ({ title, ok, children }: { title: string; ok?: boolean; children: React.ReactNode }) => (
    <div className={`${cardCls} p-5`}><div className="mb-3 flex items-center justify-between"><h3 className="font-semibold">{title}</h3>{ok !== undefined && <Ok ok={ok} />}</div><dl className="space-y-1.5 text-sm">{children}</dl></div>
  );
  const Row = ({ k, v }: { k: string; v: React.ReactNode }) => <div className="flex justify-between gap-3"><dt className="text-slate-500">{k}</dt><dd className="text-right tabular-nums">{v}</dd></div>;
  return (
    <>
      <PageHeader title="System Health" subtitle={h ? `Checked ${fmtDateTime(h.checkedAt)} · refreshes every 10 s` : 'Loading…'} />
      {h && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <Card title="Application server" ok>
            <Row k="Uptime" v={up} /><Row k="Node.js" v={h.server.node} /><Row k="Memory (process)" v={`${h.server.rssMb} MB`} />
            <Row k="CPU load (1/5/15 min)" v={h.server.load.map((x) => x.toFixed(2)).join(' / ')} /><Row k="Server memory free" v={`${h.server.freeMemMb} / ${h.server.totalMemMb} MB`} />
          </Card>
          <Card title="Database" ok={h.database.ok}><Row k="Status" v={h.database.ok ? 'Connected' : 'Unavailable'} /><Row k="Query latency" v={`${h.database.latencyMs} ms`} /></Card>
          <Card title="Signalling" ok><Row k="Open WebSockets" v={h.signalling.sockets} /><Row k="Active rooms" v={h.signalling.rooms} /><Row k="Live sessions" v={h.signalling.liveSessions} /></Card>
          <Card title="TURN relay" ok={h.turn.configured && h.turn.reachable}>
            <Row k="Configured" v={h.turn.configured ? 'Yes' : 'No (STUN only)'} /><Row k="Host" v={h.turn.host ?? '—'} />
            <Row k="Reachable (TCP)" v={h.turn.reachable ? `Yes, ${h.turn.latencyMs} ms` : 'No'} />
          </Card>
        </div>
      )}
    </>
  );
}
