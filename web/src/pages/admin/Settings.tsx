import { useEffect, useState } from 'react';
import { QUALITY_PRESETS, type QualityPreset } from '../../../../shared/protocol';
import { api, ApiError } from '../../lib/api';
import { isAdmin, useAuth, type Settings as S } from '../../lib/auth';
import { Button, ErrorNote, Field, PageHeader, cardCls, inputCls } from '../../components/ui';

export default function Settings() {
  const { user, settings, refresh } = useAuth();
  const [f, setF] = useState<S | null>(settings);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  useEffect(() => setF(settings), [settings]);
  const admin = isAdmin(user);
  const num = (k: keyof S, mult = 1) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => (x ? { ...x, [k]: Math.round(Number(e.target.value) * mult) } : x));
  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid gap-6 lg:grid-cols-2">
        {f && (
          <form className={`${cardCls} space-y-4 p-6`} onSubmit={async (e) => {
            e.preventDefault(); setMsg(''); setError('');
            try { await api('/api/settings', { method: 'PUT', body: f }); await refresh(); setMsg('Settings saved.'); }
            catch (err) { setError(err instanceof ApiError ? err.message : 'Could not save'); }
          }}>
            <h2 className="font-semibold">System {admin ? '' : <span className="text-xs font-normal text-slate-500">(read-only, Super Administrators can change these)</span>}</h2>
            <fieldset disabled={!admin} className="space-y-4">
              <Field label="Organisation name" hint="Shown to guests on the sharing page"><input className={inputCls} value={f.organizationName} onChange={(e) => setF({ ...f, organizationName: e.target.value })} /></Field>
              <Field label="Default video quality">
                <select className={inputCls} value={f.defaultQuality} onChange={(e) => setF({ ...f, defaultQuality: e.target.value as QualityPreset })}>
                  {(Object.keys(QUALITY_PRESETS) as QualityPreset[]).map((q) => <option key={q} value={q}>{QUALITY_PRESETS[q].label}</option>)}
                </select>
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Default invitation validity (minutes)"><input type="number" min={5} max={10080} className={inputCls} value={f.defaultInviteExpirySec / 60} onChange={num('defaultInviteExpirySec', 60)} /></Field>
                <Field label="Default maximum duration (minutes)"><input type="number" min={5} max={1440} className={inputCls} value={f.defaultMaxDurationSec / 60} onChange={num('defaultMaxDurationSec', 60)} /></Field>
              </div>
              <Field label="Maximum open sessions per staff member"><input type="number" min={1} max={100} className={inputCls} value={f.maxOpenSessionsPerStaff} onChange={num('maxOpenSessionsPerStaff')} /></Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Keep session history (days)"><input type="number" min={7} max={3650} className={inputCls} value={f.sessionDataRetentionDays} onChange={num('sessionDataRetentionDays')} /></Field>
                <Field label="Keep audit log (days)"><input type="number" min={30} max={3650} className={inputCls} value={f.auditRetentionDays} onChange={num('auditRetentionDays')} /></Field>
              </div>
              <p className="text-xs text-slate-500">Video, audio and camera frames are never recorded or stored. Only session metadata is kept for the periods above.</p>
            </fieldset>
            {msg && <p className="text-sm text-emerald-600">{msg}</p>}
            {error && <ErrorNote>{error}</ErrorNote>}
            {admin && <Button>Save settings</Button>}
          </form>
        )}
        <PasswordCard />
      </div>
    </>
  );
}

function PasswordCard() {
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  return (
    <form className={`${cardCls} h-fit space-y-4 p-6`} onSubmit={async (e) => {
      e.preventDefault(); setMsg(''); setError('');
      try { await api('/api/auth/password', { method: 'POST', body: { currentPassword: cur, newPassword: next } }); setMsg('Password changed. Other devices were signed out.'); setCur(''); setNext(''); }
      catch (err) { setError(err instanceof ApiError ? err.message : 'Could not change password'); }
    }}>
      <h2 className="font-semibold">Change your password</h2>
      <Field label="Current password"><input type="password" autoComplete="current-password" className={inputCls} value={cur} onChange={(e) => setCur(e.target.value)} required /></Field>
      <Field label="New password" hint="At least 12 characters"><input type="password" autoComplete="new-password" minLength={12} className={inputCls} value={next} onChange={(e) => setNext(e.target.value)} required /></Field>
      {msg && <p className="text-sm text-emerald-600">{msg}</p>}
      {error && <ErrorNote>{error}</ErrorNote>}
      <Button>Change password</Button>
    </form>
  );
}
