import { useCallback, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Copy, ExternalLink, Plus } from 'lucide-react';
import { QUALITY_PRESETS } from '../../../../shared/protocol';
import { api } from '../../lib/api';
import { isAdmin, useAuth } from '../../lib/auth';
import { fmtDuration, fmtTime } from '../../lib/media';
import { isOpen, type AdminSession, type Links } from '../../lib/types';
import { Button, Empty, PageHeader, Pagination, StatusBadge, cardCls, inputCls, tdCls, thCls } from '../../components/ui';
import { CreateSessionDialog, LinksDialog, SessionDetailDialog } from '../../components/SessionDialogs';

interface Summary { active: number; waiting: number; live: number; today: number; failures: number }
type Sort = 'createdAt' | 'name' | 'status' | 'startedAt';

export default function Dashboard() {
  const { user } = useAuth();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [rows, setRows] = useState<AdminSession[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'open' | 'live' | 'closed' | 'all'>('open');
  const [sort, setSort] = useState<Sort>('createdAt');
  const [order, setOrder] = useState<'asc' | 'desc'>('desc');
  const [creating, setCreating] = useState(false);
  const [links, setLinks] = useState<Links | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const pageSize = 15;

  const load = useCallback(async () => {
    const params = new URLSearchParams({ status, sort, order, page: String(page), pageSize: String(pageSize), ...(q ? { q } : {}) });
    const [s, l] = await Promise.all([api<Summary>('/api/dashboard'), api<{ sessions: AdminSession[]; total: number }>(`/api/sessions?${params}`)]).catch(() => [null, null] as const);
    if (s) setSummary(s);
    if (l) { setRows(l.sessions); setTotal(l.total); }
    setNow(Date.now());
  }, [status, sort, order, page, q]);
  useEffect(() => { void load(); const t = setInterval(load, 3000); return () => clearInterval(t); }, [load]);
  useEffect(() => setPage(1), [q, status, sort, order]);

  const sortBy = (k: Sort) => { if (sort === k) setOrder((o) => (o === 'asc' ? 'desc' : 'asc')); else { setSort(k); setOrder(k === 'name' ? 'asc' : 'desc'); } };
  const SortTh = ({ k, children }: { k: Sort; children: string }) => (
    <th className={thCls}><button className="inline-flex items-center gap-1 uppercase" onClick={() => sortBy(k)}>{children}{sort === k && (order === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}</button></th>
  );
  const copyLink = async (s: AdminSession) => {
    if (!window.confirm('Issue a new sender link? The previous sender link will stop working.')) return;
    setLinks(await api<Links>(`/api/sessions/${s.id}/rotate`, { method: 'POST', body: { role: 'sender' } }));
  };
  const end = async (s: AdminSession) => {
    if (!window.confirm(`End "${s.name}"? All links stop working immediately.`)) return;
    await api(`/api/sessions/${s.id}/end`, { method: 'POST' }); void load();
  };

  return (
    <>
      <PageHeader title="Dashboard" subtitle={`${isAdmin(user) ? 'All sessions' : 'Your sessions'} · times in Malaysia time`}
        actions={<Button onClick={() => setCreating(true)}><Plus /> New Camera Session</Button>} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {([['Active Sessions', summary?.active], ['Waiting for Connection', summary?.waiting], ['Connected Cameras', summary?.live, 'text-emerald-600 dark:text-emerald-400'], ["Today's Sessions", summary?.today], ['Connection Failures', summary?.failures, summary?.failures ? 'text-red-600' : '']] as const).map(([label, value, cls]) => (
          <div key={label} className={`${cardCls} p-4`}>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</div>
            <div className={`mt-1 text-2xl font-semibold tabular-nums text-navy-900 dark:text-white ${cls ?? ''}`}>{value ?? '—'}</div>
          </div>
        ))}
      </div>

      <div className={`${cardCls} mt-6`}>
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-4 dark:border-white/5">
          <input className={`${inputCls} max-w-xs`} placeholder="Search name, client, reference, ID" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className={`${inputCls} w-auto`} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="open">Open sessions</option><option value="live">Live and connecting</option><option value="closed">Ended and expired</option><option value="all">All sessions</option>
          </select>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr>
              <th className={thCls}>Session ID</th><SortTh k="name">Session Name</SortTh><th className={thCls}>Created By</th><th className={thCls}>Device</th>
              <SortTh k="status">Status</SortTh><th className={thCls}>Quality</th><SortTh k="startedAt">Duration</SortTh><SortTh k="createdAt">Created Time</SortTh><th className={thCls}>Actions</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/5">
              {rows.map((s) => {
                const dur = s.startedAt ? ((s.endedAt ? Date.parse(s.endedAt) : now) - Date.parse(s.startedAt)) / 1000 : 0;
                const measured = s.lastStats?.height && s.connectionState === 'live' ? `${s.lastStats.height}p` : null;
                return (
                  <tr key={s.id} className="cursor-pointer hover:bg-slate-50/70 dark:hover:bg-white/[0.03]" onClick={() => setDetail(s.id)}>
                    <td className={`${tdCls} font-mono text-xs`}>{s.id.slice(0, 8)}</td>
                    <td className={tdCls}><div className="font-medium text-navy-900 dark:text-white">{s.name}</div>{(s.clientName || s.reference) && <div className="text-xs text-slate-400">{[s.clientName, s.reference].filter(Boolean).join(' · ')}</div>}</td>
                    <td className={tdCls}>{s.createdBy.name}</td>
                    <td className={tdCls}>{s.senderDevice ? <span className="capitalize">{s.senderDevice.type}<span className="block text-xs normal-case text-slate-400">{s.senderDevice.browser}, {s.senderDevice.os}</span></span> : '—'}</td>
                    <td className={tdCls}><StatusBadge lifecycle={s.lifecycle} state={s.connectionState} /></td>
                    <td className={tdCls}>{measured ?? <span className="text-slate-400">{QUALITY_PRESETS[s.quality].short} req.</span>}</td>
                    <td className={`${tdCls} tabular-nums`}>{s.startedAt ? fmtDuration(dur) : '—'}</td>
                    <td className={`${tdCls} whitespace-nowrap`}>{fmtTime(s.createdAt)}</td>
                    <td className={tdCls} onClick={(e) => e.stopPropagation()}>
                      {isOpen(s) ? (
                        <div className="flex gap-1">
                          <a href={`/view/${s.id}`} target="_blank" rel="noopener"><Button variant="secondary" size="sm"><ExternalLink /> View</Button></a>
                          <Button variant="secondary" size="sm" onClick={() => copyLink(s)} title="Issue and copy a new sender link"><Copy /> Link</Button>
                          <Button variant="ghost" size="sm" className="text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10" onClick={() => end(s)}>End</Button>
                        </div>
                      ) : <span className="text-xs text-slate-400">{s.endedAt ? `Closed ${fmtTime(s.endedAt)}` : ''}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length === 0 && <Empty>No sessions here yet. Create one with “New Camera Session”.</Empty>}
        </div>
        <Pagination page={page} pageSize={pageSize} total={total} onPage={setPage} />
      </div>

      {creating && <CreateSessionDialog onClose={() => setCreating(false)} onCreated={(l) => { setCreating(false); setLinks(l); void load(); }} />}
      {links && <LinksDialog links={links} onClose={() => setLinks(null)} />}
      {detail && <SessionDetailDialog id={detail} onClose={() => setDetail(null)} onChanged={load} />}
    </>
  );
}
