import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { api } from '../../lib/api';
import { isAdmin, useAuth } from '../../lib/auth';
import { fmtDateTime } from '../../lib/media';
import { Empty, PageHeader, Pagination, cardCls, inputCls, tdCls, thCls } from '../../components/ui';

interface L { id: string; at: string; user: string | null; action: string; targetType: string | null; targetId: string | null; result: string; ip: string | null; metadata: Record<string, unknown> | null }

export default function Audit() {
  const { user } = useAuth();
  const [logs, setLogs] = useState<L[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [action, setAction] = useState('');
  useEffect(() => setPage(1), [action]);
  useEffect(() => {
    const p = new URLSearchParams({ page: String(page), pageSize: '50', ...(action ? { action } : {}) });
    api<{ logs: L[]; total: number }>(`/api/audit-logs?${p}`).then((r) => { setLogs(r.logs); setTotal(r.total); }).catch(() => {});
  }, [page, action]);
  if (!isAdmin(user)) return <Navigate to="/admin" replace />;
  return (
    <>
      <PageHeader title="Audit Log" subtitle="Sign-ins, account changes, session actions and settings changes" />
      <div className={cardCls}>
        <div className="border-b border-slate-100 p-4 dark:border-white/5">
          <select className={`${inputCls} w-auto`} value={action} onChange={(e) => setAction(e.target.value)}>
            <option value="">All actions</option><option value="login">Sign-ins</option><option value="user_">User changes</option><option value="session_">Sessions</option>
            <option value="link_rotated">Link rotations</option><option value="settings">Settings</option><option value="obs">OBS</option>
          </select>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr>{['Time', 'User', 'Action', 'Target', 'Result', 'IP', 'Details'].map((h) => <th key={h} className={thCls}>{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/5">
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className={`${tdCls} whitespace-nowrap`}>{fmtDateTime(l.at)}</td>
                  <td className={tdCls}>{l.user ?? '—'}</td>
                  <td className={tdCls}>{l.action.replace(/_/g, ' ')}</td>
                  <td className={`${tdCls} font-mono text-xs`}>{l.targetType ? `${l.targetType} ${l.targetId?.slice(0, 8) ?? ''}` : '—'}</td>
                  <td className={tdCls}><span className={l.result === 'SUCCESS' ? 'text-emerald-600' : 'text-red-600'}>{l.result === 'SUCCESS' ? 'Success' : 'Denied'}</span></td>
                  <td className={`${tdCls} font-mono text-xs`}>{l.ip ?? '—'}</td>
                  <td className={`${tdCls} max-w-xs truncate text-xs`}>{l.metadata ? JSON.stringify(l.metadata) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {logs.length === 0 && <Empty>No entries.</Empty>}
        </div>
        <Pagination page={page} pageSize={50} total={total} onPage={setPage} />
      </div>
    </>
  );
}
