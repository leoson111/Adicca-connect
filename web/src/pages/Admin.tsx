import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, KeyRound, LayoutDashboard, LogOut, MessageCircle, Plus, QrCode, X } from 'lucide-react';
import { QUALITY_PRESETS, type ConnectionState, type Lifecycle, type QualityPreset, type StatsSummary } from '../../../shared/protocol';
import { api, ApiError } from '../lib/api';
import { fmtDuration, fmtTime } from '../lib/media';
import { Button, Field, Logo, StatusBadge, inputCls } from '../components/ui';

interface AdminSession {
  id: string; name: string; clientName: string | null; reference: string | null; remarks: string | null;
  quality: QualityPreset; microphoneEnabled: boolean; hasPin: boolean; lifecycle: Lifecycle; connectionState: ConnectionState;
  createdAt: string; inviteExpiresAt: string; startedAt: string | null; endedAt: string | null; maxDurationSec: number;
  senderDevice: { type: string; browser: string; os: string } | null; lastStats: (StatsSummary & { at: number }) | null;
}
interface Links { senderUrl?: string; viewerUrl?: string; senderQr?: string; session: AdminSession }
interface ListResponse { sessions: AdminSession[]; summary: { active: number; waiting: number; live: number; today: number; failures: number } }

export default function AdminPage() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  useEffect(() => { api('/api/auth/me').then(() => setAuthed(true)).catch(() => setAuthed(false)); }, []);
  if (authed === null) return null;
  return authed ? <Dashboard onLogout={() => setAuthed(false)} /> : <Login onLogin={() => setAuthed(true)} />;
}

function Login({ onLogin }: { onLogin: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="grid min-h-full place-items-center bg-gradient-to-br from-navy-950 via-navy-900 to-navy-800 p-6">
      <form className="w-full max-w-sm rounded-2xl bg-white p-7 shadow-xl" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setError('');
        try { await api('/api/auth/login', { method: 'POST', body: { password } }); onLogin(); }
        catch (err) { setError(err instanceof ApiError ? err.message : 'Sign-in failed'); }
        finally { setBusy(false); }
      }}>
        <Logo />
        <h1 className="mt-6 text-lg font-semibold text-navy-900">Staff sign in</h1>
        <p className="mb-5 text-sm text-slate-500">Private camera sessions dashboard</p>
        <Field label="Password"><input type="password" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} autoFocus autoComplete="current-password" /></Field>
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
        <Button className="mt-5 w-full" disabled={busy || !password}><KeyRound className="h-4 w-4" /> Sign in</Button>
      </form>
    </div>
  );
}

function Dashboard({ onLogout }: { onLogout: () => void }) {
  const [data, setData] = useState<ListResponse | null>(null);
  const [creating, setCreating] = useState(false);
  const [links, setLinks] = useState<Links | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'open' | 'closed'>('open');
  const [now, setNow] = useState(Date.now());

  const load = useCallback(async () => {
    try { setData(await api<ListResponse>('/api/sessions')); setNow(Date.now()); }
    catch (e) { if (e instanceof ApiError && e.status === 401) onLogout(); }
  }, [onLogout]);

  useEffect(() => { void load(); const t = setInterval(load, 3000); return () => clearInterval(t); }, [load]);

  const endSession = async (id: string) => {
    if (!window.confirm('End this session? Both links stop working immediately.')) return;
    await api(`/api/sessions/${id}/end`, { method: 'POST' }); void load();
  };
  const newLink = async (s: AdminSession, role: 'sender' | 'viewer') => {
    const r = await api<Links>(`/api/sessions/${s.id}/rotate`, { method: 'POST', body: { role } });
    if (role === 'viewer' && r.viewerUrl) window.open(r.viewerUrl, '_blank', 'noopener');
    else setLinks(r);
    void load();
  };

  const isOpen = (s: AdminSession) => s.lifecycle === 'created' || s.lifecycle === 'active';
  const rows = (data?.sessions ?? []).filter((s) =>
    (filter === 'all' || (filter === 'open' ? isOpen(s) : !isOpen(s))) &&
    (!query || [s.id, s.name, s.clientName, s.reference].some((v) => v?.toLowerCase().includes(query.toLowerCase()))));

  return (
    <div className="flex min-h-full">
      <aside className="hidden w-60 shrink-0 flex-col bg-navy-950 px-4 py-5 text-slate-300 md:flex">
        <Logo dark />
        <nav className="mt-8 space-y-1 text-sm">
          <a className="flex items-center gap-3 rounded-xl bg-white/10 px-3 py-2 text-white"><LayoutDashboard className="h-4 w-4" /> Dashboard</a>
          <p className="px-3 pt-4 text-xs text-slate-500">Live grids, history, users and settings arrive in the next phase.</p>
        </nav>
        <button className="mt-auto flex items-center gap-2 rounded-xl px-3 py-2 text-sm hover:bg-white/10" onClick={async () => { await api('/api/auth/logout', { method: 'POST' }); onLogout(); }}>
          <LogOut className="h-4 w-4" /> Sign out
        </button>
      </aside>

      <main className="min-w-0 flex-1 p-5 md:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold text-navy-900">Dashboard</h1>
            <p className="text-sm text-slate-500">Times shown in Malaysia time (MYT)</p>
          </div>
          <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" /> New Camera Session</Button>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Card label="Active Sessions" value={data?.summary.active} />
          <Card label="Waiting for Connection" value={data?.summary.waiting} />
          <Card label="Connected Cameras" value={data?.summary.live} accent />
          <Card label="Today's Sessions" value={data?.summary.today} />
          <Card label="Connection Failures" value={data?.summary.failures} />
        </div>

        <div className="mt-6 rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-4">
            <input className={`${inputCls} max-w-xs`} placeholder="Search name, client, reference" value={query} onChange={(e) => setQuery(e.target.value)} />
            <select className={`${inputCls} w-auto`} value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
              <option value="open">Open sessions</option><option value="closed">Ended and expired</option><option value="all">All</option>
            </select>
            <span className="ml-auto text-xs text-slate-400">Sessions are kept in memory in this build; a server restart clears them.</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-slate-500">
                <tr>{['Session', 'Client / Ref', 'Device', 'Status', 'Quality', 'Duration', 'Created', 'Actions'].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.length === 0 && <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">No sessions yet. Create one with “New Camera Session”.</td></tr>}
                {rows.map((s) => {
                  const dur = s.startedAt ? ((s.endedAt ? Date.parse(s.endedAt) : now) - Date.parse(s.startedAt)) / 1000 : 0;
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/60">
                      <td className="px-4 py-3"><div className="font-medium text-navy-900">{s.name}</div><div className="font-mono text-xs text-slate-400">{s.id.slice(0, 8)}</div></td>
                      <td className="px-4 py-3 text-slate-600">{s.clientName ?? '—'}{s.reference && <div className="text-xs text-slate-400">{s.reference}</div>}</td>
                      <td className="px-4 py-3 text-slate-600">{s.senderDevice ? `${s.senderDevice.browser} · ${s.senderDevice.os}` : '—'}</td>
                      <td className="px-4 py-3"><StatusBadge lifecycle={s.lifecycle} state={s.connectionState} /></td>
                      <td className="px-4 py-3 text-slate-600">{s.lastStats?.height && s.connectionState === 'live' ? `${s.lastStats.height}p ${Math.round(s.lastStats.fps ?? 0)}fps` : QUALITY_PRESETS[s.quality].label.split(' ')[0]}</td>
                      <td className="px-4 py-3 tabular-nums text-slate-600">{s.startedAt ? fmtDuration(dur) : '—'}</td>
                      <td className="px-4 py-3 text-slate-600">{fmtTime(s.createdAt)}</td>
                      <td className="px-4 py-3">
                        {isOpen(s) ? (
                          <div className="flex gap-1">
                            <Button variant="secondary" className="px-2.5 py-1.5 text-xs" title="Opens the viewer with a fresh viewer link" onClick={() => newLink(s, 'viewer')}><ExternalLink className="h-3.5 w-3.5" /> View</Button>
                            <Button variant="secondary" className="px-2.5 py-1.5 text-xs" title="Issue a new sender link (the old one stops working)" onClick={() => newLink(s, 'sender')}><Copy className="h-3.5 w-3.5" /> Link</Button>
                            <Button variant="ghost" className="px-2.5 py-1.5 text-xs text-red-600 hover:bg-red-50" onClick={() => endSession(s.id)}>End</Button>
                          </div>
                        ) : <span className="text-xs text-slate-400">{s.endedAt ? `Ended ${fmtTime(s.endedAt)}` : ''}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </main>

      {creating && <CreateDialog onClose={() => setCreating(false)} onCreated={(l) => { setCreating(false); setLinks(l); void load(); }} />}
      {links && <LinksDialog links={links} onClose={() => setLinks(null)} />}
    </div>
  );
}

function Card({ label, value, accent }: { label: string; value?: number; accent?: boolean }) {
  return (
    <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-semibold tabular-nums ${accent ? 'text-brand-500' : 'text-navy-900'}`}>{value ?? '—'}</div>
    </div>
  );
}

const EXPIRY = [[900, '15 minutes'], [1800, '30 minutes'], [3600, '1 hour'], [28800, '8 hours'], [86400, '24 hours']] as const;
const DURATION = [[1800, '30 minutes'], [3600, '1 hour'], [7200, '2 hours'], [14400, '4 hours'], [28800, '8 hours']] as const;

function CreateDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (l: Links) => void }) {
  const [f, setF] = useState({ name: '', clientName: '', reference: '', remarks: '', quality: 'standard' as QualityPreset, microphoneEnabled: true, pin: '', expiry: '3600', customMinutes: '120', maxDurationSec: 7200 });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value });
  return (
    <Modal title="New Camera Session" onClose={onClose}>
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setError('');
        const inviteExpiresInSec = f.expiry === 'custom' ? Math.round(Number(f.customMinutes) * 60) : Number(f.expiry);
        try {
          onCreated(await api<Links>('/api/sessions', { method: 'POST', body: {
            name: f.name, clientName: f.clientName, reference: f.reference, remarks: f.remarks, quality: f.quality,
            microphoneEnabled: f.microphoneEnabled, pin: f.pin, inviteExpiresInSec, maxDurationSec: Number(f.maxDurationSec) } }));
        } catch (err) { setError(err instanceof ApiError ? err.message : 'Could not create session'); } finally { setBusy(false); }
      }}>
        <Field label="Session name"><input required maxLength={100} className={inputCls} value={f.name} onChange={set('name')} autoFocus /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Client name (optional)"><input maxLength={100} className={inputCls} value={f.clientName} onChange={set('clientName')} /></Field>
          <Field label="Internal reference (optional)"><input maxLength={64} className={inputCls} value={f.reference} onChange={set('reference')} /></Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Invitation expires in">
            <select className={inputCls} value={f.expiry} onChange={set('expiry')}>
              {EXPIRY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}<option value="custom">Custom…</option>
            </select>
          </Field>
          {f.expiry === 'custom'
            ? <Field label="Custom (minutes)"><input type="number" min={5} max={10080} className={inputCls} value={f.customMinutes} onChange={set('customMinutes')} /></Field>
            : <Field label="Maximum duration">
                <select className={inputCls} value={f.maxDurationSec} onChange={set('maxDurationSec')}>{DURATION.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
              </Field>}
        </div>
        {f.expiry === 'custom' && <Field label="Maximum duration"><select className={inputCls} value={f.maxDurationSec} onChange={set('maxDurationSec')}>{DURATION.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Video quality">
            <select className={inputCls} value={f.quality} onChange={set('quality')}>{(Object.keys(QUALITY_PRESETS) as QualityPreset[]).map((q) => <option key={q} value={q}>{QUALITY_PRESETS[q].label}</option>)}</select>
          </Field>
          <Field label="Invitation PIN (optional)" hint="4 to 8 digits, shared separately"><input inputMode="numeric" pattern="\d{4,8}" maxLength={8} className={inputCls} value={f.pin} onChange={set('pin')} /></Field>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={f.microphoneEnabled} onChange={set('microphoneEnabled')} className="h-4 w-4 accent-brand-500" /> Include microphone audio</label>
        <Field label="Internal remarks"><textarea maxLength={1000} rows={2} className={inputCls} value={f.remarks} onChange={set('remarks')} /></Field>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={busy || !f.name.trim()}>Create session</Button></div>
      </form>
    </Modal>
  );
}

function LinksDialog({ links, onClose }: { links: Links; onClose: () => void }) {
  const [copied, setCopied] = useState('');
  const [showQr, setShowQr] = useState(true);
  const copy = async (k: string, v: string) => { await navigator.clipboard.writeText(v); setCopied(k); setTimeout(() => setCopied(''), 1500); };
  const wa = links.senderUrl ? `https://wa.me/?text=${encodeURIComponent(`Please open this secure link to share your camera with ${links.session.name}: ${links.senderUrl}`)}` : '';
  return (
    <Modal title={links.session.name} onClose={onClose}>
      <p className="mb-4 text-sm text-slate-500">These links are shown once. If you lose one, issue a new one from the table; the old one stops working.</p>
      {links.senderUrl && (
        <div className="rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Camera sender invitation</div>
          <div className="mt-1 break-all font-mono text-xs text-slate-700">{links.senderUrl}</div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="secondary" className="py-2 text-xs" onClick={() => copy('s', links.senderUrl!)}>{copied === 's' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} Copy link</Button>
            <Button variant="secondary" className="py-2 text-xs" onClick={() => setShowQr((q) => !q)}><QrCode className="h-4 w-4" /> QR code</Button>
            <a href={wa} target="_blank" rel="noopener noreferrer"><Button variant="secondary" className="py-2 text-xs"><MessageCircle className="h-4 w-4" /> WhatsApp</Button></a>
          </div>
          {showQr && links.senderQr && <img src={links.senderQr} alt="QR code for the sender invitation" className="mt-3 h-44 w-44 rounded-lg bg-white p-2 ring-1 ring-slate-200" />}
          <div className="mt-2 text-xs text-slate-500">Expires {fmtTime(links.session.inviteExpiresAt)}{links.session.hasPin ? ' · PIN required' : ''}</div>
        </div>
      )}
      {links.viewerUrl && (
        <div className="mt-3 rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Authorised viewer (staff only, do not share)</div>
          <div className="mt-3 flex flex-wrap gap-2">
            <a href={links.viewerUrl} target="_blank" rel="noopener"><Button className="py-2 text-xs"><ExternalLink className="h-4 w-4" /> Open live viewer</Button></a>
            <Button variant="secondary" className="py-2 text-xs" onClick={() => copy('v', links.viewerUrl!)}>{copied === 'v' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} Copy viewer link</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-navy-950/50 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-semibold text-navy-900">{title}</h2><button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button></div>
        {children}
      </div>
    </div>
  );
}
