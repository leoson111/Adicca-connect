import { useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { KeyRound } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Button, ErrorNote, Field, Logo, inputCls } from '../../components/ui';

export default function LoginPage() {
  const { user, refresh } = useAuth();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const next = params.get('next');
  const target = next && next.startsWith('/') && !next.startsWith('//') ? next : '/admin';
  if (user) return <Navigate to={target} replace />;
  return (
    <div className="grid min-h-full place-items-center bg-gradient-to-br from-navy-950 via-navy-900 to-navy-800 p-6">
      <form className="animate-fade-in w-full max-w-sm rounded-2xl bg-white p-7 shadow-xl dark:bg-navy-900 dark:ring-1 dark:ring-white/10" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setError('');
        try { await api('/api/auth/login', { method: 'POST', body: { email, password } }); await refresh(); }
        catch (err) { setError(err instanceof ApiError ? err.message : 'Sign-in failed'); }
        finally { setBusy(false); }
      }}>
        <Logo />
        <h1 className="mt-6 text-lg font-semibold text-navy-900 dark:text-white">Staff sign in</h1>
        <p className="mb-5 text-sm text-slate-500">Private live camera sessions</p>
        <div className="space-y-4">
          <Field label="Email"><input type="email" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} autoFocus autoComplete="username" required /></Field>
          <Field label="Password"><input type="password" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></Field>
          {error && <ErrorNote>{error}</ErrorNote>}
          <Button className="w-full" disabled={busy || !password || !email}><KeyRound /> Sign in</Button>
        </div>
      </form>
    </div>
  );
}
