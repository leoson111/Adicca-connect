import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { ConnectionState, Lifecycle } from '../../../shared/protocol';

export function Logo({ dark = false }: { dark?: boolean }) {
  return (
    <div className="flex items-center gap-2 select-none">
      <div className="grid h-8 w-8 place-items-center rounded-lg bg-gradient-to-br from-brand-400 to-brand-600 shadow-sm">
        <div className="h-3 w-3 rounded-full border-2 border-white" />
      </div>
      <div className={`text-[15px] font-semibold tracking-wide ${dark ? 'text-white' : 'text-navy-900'}`}>
        ADICCA <span className="text-brand-500">CONNECT</span>
      </div>
    </div>
  );
}

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'dark';
const variants: Record<Variant, string> = {
  primary: 'bg-brand-500 text-white hover:bg-brand-600 shadow-sm',
  secondary: 'bg-white text-slate-800 border border-slate-200 hover:bg-slate-50',
  danger: 'bg-red-600 text-white hover:bg-red-700 shadow-sm',
  ghost: 'text-slate-600 hover:bg-slate-100',
  dark: 'bg-white/10 text-white hover:bg-white/20',
};

export function Button({ variant = 'primary', className = '', children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; children: ReactNode }) {
  return (
    <button
      {...rest}
      className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${variants[variant]} ${className}`}
    >
      {children}
    </button>
  );
}

const STATE_LABEL: Record<ConnectionState, string> = {
  waiting_sender: 'Waiting for Sender',
  sender_ready: 'Sender Ready',
  connecting: 'Connecting',
  live: 'Live',
  reconnecting: 'Reconnecting',
  disconnected: 'Disconnected',
  failed: 'Failed',
};
const STATE_STYLE: Record<ConnectionState, string> = {
  waiting_sender: 'bg-slate-100 text-slate-600',
  sender_ready: 'bg-sky-100 text-sky-700',
  connecting: 'bg-amber-100 text-amber-700',
  live: 'bg-emerald-100 text-emerald-700',
  reconnecting: 'bg-amber-100 text-amber-700',
  disconnected: 'bg-slate-200 text-slate-600',
  failed: 'bg-red-100 text-red-700',
};

/** One badge derived from lifecycle + connection state. */
export function StatusBadge({ lifecycle, state }: { lifecycle: Lifecycle; state: ConnectionState }) {
  const label = lifecycle === 'ended' ? 'Ended' : lifecycle === 'expired' ? 'Expired' : lifecycle === 'created' && state === 'waiting_sender' ? 'Created' : STATE_LABEL[state];
  const style = lifecycle === 'ended' || lifecycle === 'expired' ? 'bg-slate-100 text-slate-500' : STATE_STYLE[state];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${style}`}>
      {state === 'live' && lifecycle === 'active' && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />}
      {label}
    </span>
  );
}

export function QualityDot({ q }: { q: 'good' | 'moderate' | 'poor' | 'offline' }) {
  const c = { good: 'bg-emerald-500', moderate: 'bg-amber-500', poor: 'bg-red-500', offline: 'bg-slate-400' }[q];
  const l = { good: 'Good', moderate: 'Moderate', poor: 'Poor', offline: 'Disconnected' }[q];
  return <span className="inline-flex items-center gap-1.5"><span className={`h-2.5 w-2.5 rounded-full ${c}`} />{l}</span>;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-slate-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

export const inputCls = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none transition focus:border-brand-500 focus:ring-4 focus:ring-brand-500/10';
