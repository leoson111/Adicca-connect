import { useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { ConnectionState, Lifecycle } from '../../../shared/protocol';

export function Logo({ dark = false, compact = false }: { dark?: boolean; compact?: boolean }) {
  return (
    <div className="flex items-center gap-2 select-none">
      <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-brand-400 to-brand-600 shadow-sm">
        <div className="h-3 w-3 rounded-full border-2 border-white" />
      </div>
      {!compact && (
        <div className={`whitespace-nowrap text-[15px] font-semibold tracking-wide ${dark ? 'text-white' : 'text-navy-900 dark:text-white'}`}>
          ADICCA <span className="text-brand-500">CONNECT</span>
        </div>
      )}
    </div>
  );
}

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'dark';
const variants: Record<Variant, string> = {
  primary: 'bg-brand-500 text-white hover:bg-brand-600 shadow-sm',
  secondary: 'bg-white text-slate-800 border border-slate-200 hover:bg-slate-50 dark:bg-white/5 dark:text-slate-100 dark:border-white/10 dark:hover:bg-white/10',
  danger: 'bg-red-600 text-white hover:bg-red-700 shadow-sm',
  ghost: 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10',
  dark: 'bg-white/10 text-white hover:bg-white/20',
};

export function Button({ variant = 'primary', size = 'md', className = '', children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md'; children: ReactNode }) {
  return (
    <button {...rest}
      className={`inline-flex items-center justify-center gap-2 rounded-xl font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${size === 'sm' ? 'px-2.5 py-1.5 text-xs [&>svg]:h-3.5 [&>svg]:w-3.5' : 'px-4 py-2.5 text-sm [&>svg]:h-4 [&>svg]:w-4'} ${variants[variant]} ${className}`}>
      {children}
    </button>
  );
}

const STATE_LABEL: Record<ConnectionState, string> = {
  waiting_sender: 'Waiting for Sender', sender_ready: 'Sender Ready', connecting: 'Connecting', live: 'Live',
  reconnecting: 'Reconnecting', disconnected: 'Disconnected', failed: 'Failed',
};
const STATE_STYLE: Record<ConnectionState, string> = {
  waiting_sender: 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300',
  sender_ready: 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
  connecting: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  live: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  reconnecting: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  disconnected: 'bg-slate-200 text-slate-600 dark:bg-white/10 dark:text-slate-300',
  failed: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300',
};

/** One badge derived from lifecycle + connection state (the ten statuses of the spec). */
export function statusLabel(lifecycle: Lifecycle, state: ConnectionState) {
  if (lifecycle === 'ended') return 'Ended';
  if (lifecycle === 'expired') return 'Expired';
  if (lifecycle === 'created' && state === 'waiting_sender') return 'Created';
  return STATE_LABEL[state];
}
export function StatusBadge({ lifecycle, state }: { lifecycle: Lifecycle; state: ConnectionState }) {
  const closed = lifecycle === 'ended' || lifecycle === 'expired';
  const style = closed ? 'bg-slate-100 text-slate-500 dark:bg-white/5 dark:text-slate-400' : STATE_STYLE[state];
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ${style}`}>
      {state === 'live' && !closed && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />}
      {statusLabel(lifecycle, state)}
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
      <span className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">{hint}</span>}
    </label>
  );
}

export const inputCls = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none transition focus:border-brand-500 focus:ring-4 focus:ring-brand-500/10 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 [&>option]:text-slate-900';
export const cardCls = 'rounded-2xl bg-white shadow-sm ring-1 ring-slate-200 dark:bg-navy-900 dark:ring-white/10';

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold text-navy-900 dark:text-white">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-navy-950/50 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-label={title} className={`animate-fade-in max-h-[90vh] w-full ${wide ? 'max-w-3xl' : 'max-w-lg'} overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl dark:bg-navy-900 dark:ring-1 dark:ring-white/10`}>
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 className="text-lg font-semibold text-navy-900 dark:text-white">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-white/10"><X className="h-5 w-5" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-sm text-slate-500 dark:border-white/5 dark:text-slate-400">
      <span>{total === 0 ? 'No results' : `${(page - 1) * pageSize + 1}–${Math.min(total, page * pageSize)} of ${total}`}</span>
      <div className="flex gap-1">
        <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
        <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button>
      </div>
    </div>
  );
}

export const thCls = 'px-4 py-3 text-left text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400';
export const tdCls = 'px-4 py-3 text-slate-600 dark:text-slate-300';

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-4 py-12 text-center text-sm text-slate-400">{children}</div>;
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-red-200 dark:bg-red-500/10 dark:text-red-300 dark:ring-red-500/20">{children}</p>;
}
