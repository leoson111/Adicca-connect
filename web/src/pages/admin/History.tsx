import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { isAdmin, useAuth } from '../../lib/auth';
import { fmtDuration, fmtTime } from '../../lib/media';
import type { AdminSession } from '../../lib/types';
import { Empty, PageHeader, Pagination, StatusBadge, cardCls, inputCls, tdCls, thCls } from '../../components/ui';
import { SessionDetailDialog } from '../../components/SessionDialogs';

export default function History() {
  const { user } = useAuth();
  const [rows, setRows] = useState<AdminSession[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [status, setStatus] = useState<'closed' | 'all'>('closed');
  const [detail, setDetail] = useState<string | null>(null);
  const pageSize = 25;
  useEffect(() => setPage(1), [q, from, to, status]);
  useEffect(() => {
    const p = new URLSearchParams({ status, page: String(page), pageSize: String(pageSize), sort: 'createdAt', order: 'desc' });
    if (q) p.set('q', q);
    // Dates are picked in Malaysia time (UTC+8).
    if (from) p.set('from', new Date(`${from}T00:00:00+08:00`).toISOString());
    if (to) p.set('to', new Date(`${to}T23:59:59+08:00`).toISOString());
    api<{ sessions: AdminSession[]; total: number }>(`/api/sessions?${p}`).then((r) => { setRows(r.sessions); setTotal(r.total); }).catch(() => {});
  }, [q, from, to, status, page]);
  return (
    <>
      <PageHeader title="Session History" subtitle={isAdmin(user) ? 'All staff sessions' : 'Your sessions'} />
      <div className={cardCls}>
        <div className="flex flex-wrap items-end gap-3 border-b border-slate-100 p-4 dark:border-white/5">
          <input className={`${inputCls} max-w-xs`} placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
          <label className="text-xs text-slate-500">From<input type="date" className={`${inputCls} mt-1`} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="text-xs text-slate-500">To<input type="date" className={`${inputCls} mt-1`} value={to} onChange={(e) => setTo(e.target.value)} /></label>
          <select className={`${inputCls} w-auto`} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}><option value="closed">Ended and expired</option><option value="all">All</option></select>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr>{['Session', 'Created By', 'Client / Ref', 'Device', 'Status', 'Duration', 'Created', 'Closed'].map((h) => <th key={h} className={thCls}>{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/5">
              {rows.map((s) => {
                const dur = s.startedAt && s.endedAt ? (Date.parse(s.endedAt) - Date.parse(s.startedAt)) / 1000 : null;
                return (
                  <tr key={s.id} className="cursor-pointer hover:bg-slate-50/70 dark:hover:bg-white/[0.03]" onClick={() => setDetail(s.id)}>
                    <td className={tdCls}><div className="font-medium text-navy-900 dark:text-white">{s.name}</div><div className="font-mono text-xs text-slate-400">{s.id.slice(0, 8)}</div></td>
                    <td className={tdCls}>{s.createdBy.name}</td>
                    <td className={tdCls}>{[s.clientName, s.reference].filter(Boolean).join(' · ') || '—'}</td>
                    <td className={tdCls}>{s.senderDevice ? `${s.senderDevice.browser}, ${s.senderDevice.os}` : '—'}</td>
                    <td className={tdCls}><StatusBadge lifecycle={s.lifecycle} state={s.connectionState} /></td>
                    <td className={`${tdCls} tabular-nums`}>{dur !== null ? fmtDuration(dur) : '—'}</td>
                    <td className={`${tdCls} whitespace-nowrap`}>{fmtTime(s.createdAt)}</td>
                    <td className={`${tdCls} whitespace-nowrap`}>{fmtTime(s.endedAt)}{s.endReason ? <div className="text-xs text-slate-400">{s.endReason.replace(/_/g, ' ')}</div> : null}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length === 0 && <Empty>No sessions match.</Empty>}
        </div>
        <Pagination page={page} pageSize={pageSize} total={total} onPage={setPage} />
      </div>
      {detail && <SessionDetailDialog id={detail} onClose={() => setDetail(null)} />}
    </>
  );
}
