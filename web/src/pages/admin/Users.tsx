import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { isAdmin, useAuth } from '../../lib/auth';
import { fmtTime } from '../../lib/media';
import { Button, ErrorNote, Field, Modal, PageHeader, cardCls, inputCls, tdCls, thCls } from '../../components/ui';

interface U { id: string; name: string; email: string; role: 'SUPER_ADMIN' | 'STAFF'; status: 'ACTIVE' | 'DISABLED'; lastLoginAt: string | null; createdAt: string; locked: boolean; sessionCount: number }

export default function Users() {
  const { user } = useAuth();
  const [users, setUsers] = useState<U[]>([]);
  const [editing, setEditing] = useState<U | 'new' | null>(null);
  const [error, setError] = useState('');
  const load = () => api<{ users: U[] }>('/api/users').then((r) => setUsers(r.users)).catch((e) => setError(e.message));
  useEffect(() => { void load(); }, []);
  if (!isAdmin(user)) return <Navigate to="/admin" replace />;
  const patch = async (u: U, body: object) => { try { await api(`/api/users/${u.id}`, { method: 'PATCH', body }); void load(); } catch (e) { setError((e as Error).message); } };
  return (
    <>
      <PageHeader title="User Management" subtitle="Staff accounts and permissions" actions={<Button onClick={() => setEditing('new')}><Plus /> Add user</Button>} />
      {error && <div className="mb-4"><ErrorNote>{error}</ErrorNote></div>}
      <div className={`${cardCls} overflow-x-auto`}>
        <table className="w-full text-sm">
          <thead><tr>{['Name', 'Role', 'Status', 'Sessions', 'Last sign-in', 'Actions'].map((h) => <th key={h} className={thCls}>{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-white/5">
            {users.map((u) => (
              <tr key={u.id}>
                <td className={tdCls}><div className="font-medium text-navy-900 dark:text-white">{u.name}{u.id === user?.id && <span className="ml-2 text-xs text-slate-400">(you)</span>}</div><div className="text-xs text-slate-400">{u.email}</div></td>
                <td className={tdCls}>{u.role === 'SUPER_ADMIN' ? 'Super Administrator' : 'Staff'}</td>
                <td className={tdCls}>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${u.status === 'ACTIVE' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' : 'bg-slate-100 text-slate-500 dark:bg-white/10'}`}>{u.status === 'ACTIVE' ? 'Active' : 'Disabled'}</span>
                  {u.locked && <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700">Locked</span>}
                </td>
                <td className={`${tdCls} tabular-nums`}>{u.sessionCount}</td>
                <td className={tdCls}>{fmtTime(u.lastLoginAt)}</td>
                <td className={tdCls}>
                  <div className="flex flex-wrap gap-1">
                    <Button size="sm" variant="secondary" onClick={() => setEditing(u)}>Edit</Button>
                    {u.id !== user?.id && <Button size="sm" variant="ghost" onClick={() => patch(u, { status: u.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' })}>{u.status === 'ACTIVE' ? 'Disable' : 'Enable'}</Button>}
                    {u.locked && <Button size="sm" variant="ghost" onClick={() => patch(u, { unlock: true })}>Unlock</Button>}
                    {u.id !== user?.id && <Button size="sm" variant="ghost" onClick={async () => { await api(`/api/users/${u.id}/logout`, { method: 'POST' }); }}>Sign out everywhere</Button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && <UserDialog user={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />}
    </>
  );
}

function UserDialog({ user, onClose, onSaved }: { user: U | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: user?.name ?? '', email: user?.email ?? '', role: user?.role ?? 'STAFF', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={user ? `Edit ${user.name}` : 'Add user'} onClose={onClose}>
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setError('');
        try {
          if (user) await api(`/api/users/${user.id}`, { method: 'PATCH', body: { name: f.name, role: f.role, ...(f.password ? { password: f.password } : {}) } });
          else await api('/api/users', { method: 'POST', body: f });
          onSaved();
        } catch (err) { setError(err instanceof ApiError ? err.message : 'Could not save'); } finally { setBusy(false); }
      }}>
        <Field label="Full name"><input required className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Email"><input required type="email" disabled={Boolean(user)} className={inputCls} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Role">
          <select className={inputCls} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as U['role'] })}>
            <option value="STAFF">Staff: create and view own sessions</option><option value="SUPER_ADMIN">Super Administrator: everything</option>
          </select>
        </Field>
        <Field label={user ? 'Set a new password (optional)' : 'Temporary password'} hint="At least 12 characters. Share it privately; they can change it in Settings.">
          <input type="password" autoComplete="new-password" required={!user} minLength={12} className={inputCls} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
        </Field>
        {error && <ErrorNote>{error}</ErrorNote>}
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={busy}>{user ? 'Save' : 'Create user'}</Button></div>
      </form>
    </Modal>
  );
}
