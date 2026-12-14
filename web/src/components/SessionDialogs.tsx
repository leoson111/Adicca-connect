import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, MessageCircle, QrCode, Radio } from 'lucide-react';
import { QUALITY_PRESETS, type QualityPreset } from '../../../shared/protocol';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDateTime, fmtDuration, fmtSecs, fmtTime } from '../lib/media';
import type { Links, SessionDetail } from '../lib/types';
import { isOpen } from '../lib/types';
import { Button, ErrorNote, Field, Modal, StatusBadge, inputCls } from './ui';

const EXPIRY = [[900, '15 minutes'], [1800, '30 minutes'], [3600, '1 hour'], [28800, '8 hours'], [86400, '24 hours']] as const;
const DURATION = [[1800, '30 minutes'], [3600, '1 hour'], [7200, '2 hours'], [14400, '4 hours'], [28800, '8 hours'], [86400, '24 hours']] as const;

export function CreateSessionDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (l: Links) => void }) {
  const { settings } = useAuth();
  const defExpiry = String(settings?.defaultInviteExpirySec ?? 3600);
  const [f, setF] = useState({
    name: '', clientName: '', reference: '', remarks: '', quality: (settings?.defaultQuality ?? 'standard') as QualityPreset,
    microphoneEnabled: true, obsEnabled: false, pin: '',
    expiry: EXPIRY.some(([v]) => String(v) === defExpiry) ? defExpiry : 'custom', customMinutes: String(Math.round(Number(defExpiry) / 60)),
    maxDurationSec: String(settings?.defaultMaxDurationSec ?? 7200),
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setF({ ...f, [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value });
  const durations = DURATION.some(([v]) => String(v) === f.maxDurationSec) ? DURATION : [...DURATION, [Number(f.maxDurationSec), fmtSecs(Number(f.maxDurationSec))] as const];
  return (
    <Modal title="New Camera Session" onClose={onClose}>
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setError('');
        const inviteExpiresInSec = f.expiry === 'custom' ? Math.round(Number(f.customMinutes) * 60) : Number(f.expiry);
        try {
          onCreated(await api<Links>('/api/sessions', { method: 'POST', body: {
            name: f.name, clientName: f.clientName, reference: f.reference, remarks: f.remarks, quality: f.quality,
            microphoneEnabled: f.microphoneEnabled, obsEnabled: f.obsEnabled, pin: f.pin, inviteExpiresInSec, maxDurationSec: Number(f.maxDurationSec) } }));
        } catch (err) { setError(err instanceof ApiError ? err.message : 'Could not create session'); } finally { setBusy(false); }
      }}>
        <Field label="Session name"><input required maxLength={100} className={inputCls} value={f.name} onChange={set('name')} autoFocus /></Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Client name (optional)"><input maxLength={100} className={inputCls} value={f.clientName} onChange={set('clientName')} /></Field>
          <Field label="Internal reference (optional)"><input maxLength={64} className={inputCls} value={f.reference} onChange={set('reference')} /></Field>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Invitation expires in">
            <select className={inputCls} value={f.expiry} onChange={set('expiry')}>
              {EXPIRY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}<option value="custom">Custom…</option>
            </select>
          </Field>
          {f.expiry === 'custom'
            ? <Field label="Custom expiry (minutes)"><input type="number" min={5} max={10080} className={inputCls} value={f.customMinutes} onChange={set('customMinutes')} /></Field>
            : <Field label="Maximum session duration"><select className={inputCls} value={f.maxDurationSec} onChange={set('maxDurationSec')}>{durations.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>}
        </div>
        {f.expiry === 'custom' && <Field label="Maximum session duration"><select className={inputCls} value={f.maxDurationSec} onChange={set('maxDurationSec')}>{durations.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Video quality preference">
            <select className={inputCls} value={f.quality} onChange={set('quality')}>{(Object.keys(QUALITY_PRESETS) as QualityPreset[]).map((q) => <option key={q} value={q}>{QUALITY_PRESETS[q].label}</option>)}</select>
          </Field>
          <Field label="Invitation PIN (optional)" hint="4 to 8 digits, share it separately"><input inputMode="numeric" pattern="\d{4,8}" maxLength={8} className={inputCls} value={f.pin} onChange={set('pin')} /></Field>
        </div>
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300"><input type="checkbox" checked={f.microphoneEnabled} onChange={set('microphoneEnabled')} className="h-4 w-4 accent-brand-500" /> Microphone enabled</label>
          <label className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-300"><input type="checkbox" checked={f.obsEnabled} onChange={set('obsEnabled')} className="mt-0.5 h-4 w-4 accent-brand-500" />
            <span>Enable OBS broadcast view<span className="block text-xs text-slate-500">Creates a separate, revocable OBS link. The guest is told on their page.</span></span></label>
        </div>
        <Field label="Internal remarks"><textarea maxLength={1000} rows={2} className={inputCls} value={f.remarks} onChange={set('remarks')} /></Field>
        {error && <ErrorNote>{error}</ErrorNote>}
        <div className="flex justify-end gap-2 pt-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={busy || !f.name.trim()}>Create session</Button></div>
      </form>
    </Modal>
  );
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button variant="secondary" size="sm" onClick={async () => { await navigator.clipboard.writeText(value).catch(() => {}); setDone(true); setTimeout(() => setDone(false), 1500); }}>
      {done ? <Check /> : <Copy />} {done ? 'Copied' : label}
    </Button>
  );
}

export function LinksDialog({ links, onClose }: { links: Links; onClose: () => void }) {
  const [showQr, setShowQr] = useState(true);
  const s = links.session;
  const wa = links.senderUrl ? `https://wa.me/?text=${encodeURIComponent(`Please open this secure link to share your camera for "${s.name}": ${links.senderUrl}`)}` : '';
  const box = 'rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200 dark:bg-white/5 dark:ring-white/10';
  return (
    <Modal title={s.name} onClose={onClose}>
      <p className="mb-4 text-sm text-slate-500">Each link is shown once. If one is lost, issue a new one; the old one stops working immediately.</p>
      <div className="space-y-3">
        {links.senderUrl && (
          <div className={box}>
            <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Camera sender invitation</div>
            <div className="mt-1 break-all font-mono text-xs text-slate-700 dark:text-slate-300">{links.senderUrl}</div>
            <div className="mt-3 flex flex-wrap gap-2">
              <CopyButton value={links.senderUrl} label="Copy sender link" />
              <Button variant="secondary" size="sm" onClick={() => setShowQr((q) => !q)}><QrCode /> QR code</Button>
              <a href={wa} target="_blank" rel="noopener noreferrer"><Button variant="secondary" size="sm"><MessageCircle /> WhatsApp</Button></a>
            </div>
            {showQr && links.senderQr && <img src={links.senderQr} alt="QR code for the sender invitation" className="mt-3 h-44 w-44 rounded-lg bg-white p-2 ring-1 ring-slate-200" />}
            <div className="mt-2 text-xs text-slate-500">Invitation expires {fmtTime(s.inviteExpiresAt)}{s.hasPin ? ' · PIN required' : ''}</div>
          </div>
        )}
        {(links.viewerUrl || links.senderUrl) && (
          <div className={box}>
            <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Authorised viewer</div>
            <p className="mt-1 text-xs text-slate-500">You can always watch from the dashboard while signed in. The viewer link is for another authorised device; do not share it outside your team.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <a href={`/view/${s.id}`} target="_blank" rel="noopener"><Button size="sm"><ExternalLink /> Open live viewer</Button></a>
              {links.viewerUrl && <CopyButton value={links.viewerUrl} label="Copy viewer link" />}
            </div>
          </div>
        )}
        {links.obsUrl && (
          <div className={box}>
            <div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-slate-500"><Radio className="h-3.5 w-3.5" /> OBS Browser Source</div>
            <div className="mt-1 break-all font-mono text-xs text-slate-700 dark:text-slate-300">{links.obsUrl}</div>
            <p className="mt-1 text-xs text-slate-500">Paste into OBS → Sources → Browser. Options: add <code>?bg=transparent</code> or <code>?fit=cover</code> before the <code>#</code>. Set the source size to 1920 × 1080.</p>
            <div className="mt-3"><CopyButton value={links.obsUrl} label="Copy OBS link" /></div>
          </div>
        )}
      </div>
    </Modal>
  );
}

const EVENT_LABEL: Record<string, string> = {
  created: 'Session created', sender_joined: 'Sender opened the invitation', viewer_joined: 'Viewer connected', obs_joined: 'OBS view connected',
  sender_left: 'Sender left', viewer_left: 'Viewer left', obs_left: 'OBS view left', sharing_started: 'Guest started sharing', sharing_stopped: 'Guest stopped sharing',
  quality_requested: 'Quality change requested', token_rotated: 'New link issued', pin_failed: 'Wrong PIN entered', ended: 'Session ended', expired: 'Invitation expired',
  connection_failed: 'Connection failed', obs_disabled: 'OBS view disabled',
};
const eventLabel = (t: string) => EVENT_LABEL[t] ?? (t.startsWith('state:') ? `Status: ${t.slice(6).replace('_', ' ')}` : t.replace(/_/g, ' '));

export function SessionDetailDialog({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged?: () => void }) {
  const [d, setD] = useState<SessionDetail | null>(null);
  const [links, setLinks] = useState<Links | null>(null);
  const [error, setError] = useState('');
  const load = () => api<SessionDetail>(`/api/sessions/${id}`).then(setD).catch((e) => setError(e.message));
  useEffect(() => { void load(); const t = setInterval(load, 5000); return () => clearInterval(t); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [id]);
  const rotate = async (role: 'sender' | 'viewer' | 'obs') => {
    try { setLinks(await api<Links>(`/api/sessions/${id}/rotate`, { method: 'POST', body: { role } })); void load(); onChanged?.(); }
    catch (e) { setError((e as Error).message); }
  };
  const end = async () => {
    if (!window.confirm('End this session? All links stop working immediately.')) return;
    await api(`/api/sessions/${id}/end`, { method: 'POST' }); void load(); onChanged?.();
  };
  const disableObs = async () => { await api(`/api/sessions/${id}/obs/disable`, { method: 'POST' }); void load(); onChanged?.(); };
  if (links) return <LinksDialog links={links} onClose={() => setLinks(null)} />;
  const s = d?.session;
  const dur = s?.startedAt ? ((s.endedAt ? Date.parse(s.endedAt) : Date.now()) - Date.parse(s.startedAt)) / 1000 : 0;
  return (
    <Modal title={s?.name ?? 'Session'} onClose={onClose} wide>
      {error && <ErrorNote>{error}</ErrorNote>}
      {s && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-3">
            <StatusBadge lifecycle={s.lifecycle} state={s.connectionState} />
            <span className="font-mono text-xs text-slate-400">{s.id}</span>
          </div>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
            {[
              ['Created by', s.createdBy.name], ['Created', fmtDateTime(s.createdAt)], ['Client', s.clientName ?? '—'],
              ['Reference', s.reference ?? '—'], ['Quality', QUALITY_PRESETS[s.quality].label], ['Microphone', s.microphoneEnabled ? 'Enabled' : 'Disabled'],
              ['Invitation expires', fmtDateTime(s.inviteExpiresAt)], ['Max duration', fmtSecs(s.maxDurationSec)], ['Duration', s.startedAt ? fmtDuration(dur) : '—'],
              ['Device', s.senderDevice ? `${s.senderDevice.type}, ${s.senderDevice.browser}, ${s.senderDevice.os}` : '—'],
              ['Last measured', s.lastStats?.width ? `${s.lastStats.width}×${s.lastStats.height} · ${Math.round(s.lastStats.fps ?? 0)} fps · ${s.lastStats.connectionType ?? ''}` : '—'],
              ['PIN / OBS', `${s.hasPin ? 'PIN' : 'No PIN'} · ${s.obsEnabled ? 'OBS on' : 'OBS off'}`],
            ].map(([k, v]) => <div key={k}><dt className="text-xs text-slate-500">{k}</dt><dd className="text-slate-800 dark:text-slate-200">{v}</dd></div>)}
          </dl>
          {s.remarks && <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600 dark:bg-white/5 dark:text-slate-300">{s.remarks}</p>}
          {isOpen(s) && (
            <div className="flex flex-wrap gap-2">
              <a href={`/view/${s.id}`} target="_blank" rel="noopener"><Button size="sm"><ExternalLink /> Open viewer</Button></a>
              <Button size="sm" variant="secondary" onClick={() => rotate('sender')}>New sender link</Button>
              <Button size="sm" variant="secondary" onClick={() => rotate('viewer')}>New viewer link</Button>
              <Button size="sm" variant="secondary" onClick={() => rotate('obs')}><Radio /> {s.obsEnabled ? 'New OBS link' : 'Enable OBS link'}</Button>
              {s.obsEnabled && <Button size="sm" variant="ghost" onClick={disableObs}>Disable OBS</Button>}
              <Button size="sm" variant="danger" onClick={end}>End session</Button>
            </div>
          )}
          <div className="grid gap-5 md:grid-cols-2">
            <div>
              <h3 className="mb-2 text-sm font-semibold">Timeline</h3>
              <ol className="max-h-72 space-y-2 overflow-y-auto border-l border-slate-200 pl-4 text-sm dark:border-white/10">
                {d.events.map((e, i) => (
                  <li key={i} className="relative"><span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-brand-500" />
                    <div className="text-slate-800 dark:text-slate-200">{eventLabel(e.type)}{e.description ? <span className="text-slate-500"> · {e.description}</span> : null}</div>
                    <div className="text-xs text-slate-400">{fmtDateTime(e.at)}</div></li>
                ))}
              </ol>
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold">Connections</h3>
              <div className="max-h-72 space-y-2 overflow-y-auto text-sm">
                {d.participants.length === 0 && <p className="text-slate-400">No connections yet.</p>}
                {d.participants.map((p, i) => (
                  <div key={i} className="rounded-xl bg-slate-50 p-2.5 dark:bg-white/5">
                    <div className="font-medium capitalize">{p.role}{p.deviceType ? ` · ${p.deviceType}, ${p.browser}, ${p.os}` : ''}</div>
                    <div className="text-xs text-slate-500">{fmtTime(p.connectedAt)} → {p.disconnectedAt ? fmtTime(p.disconnectedAt) : 'now'}{p.connectionType ? ` · ${p.connectionType === 'relay' ? 'TURN relay' : 'Direct'}` : ''}{p.resolution ? ` · ${p.resolution}` : ''}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
