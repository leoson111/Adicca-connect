import { useEffect, useState } from 'react';
import { NavLink, Navigate, Outlet, useLocation } from 'react-router-dom';
import { Activity, ChevronsLeft, ChevronsRight, History, LayoutDashboard, LogOut, Menu, Moon, ScrollText, Settings, Sun, Users, Video } from 'lucide-react';
import { isAdmin, useAuth, useTheme } from '../lib/auth';
import { setDisplayTimezone } from '../lib/media';
import { Logo } from './ui';

const NAV = [
  { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/admin/live', label: 'Live Sessions', icon: Video },
  { to: '/admin/history', label: 'Session History', icon: History },
  { to: '/admin/users', label: 'User Management', icon: Users, admin: true },
  { to: '/admin/health', label: 'System Health', icon: Activity, admin: true },
  { to: '/admin/audit', label: 'Audit Log', icon: ScrollText, admin: true },
  { to: '/admin/settings', label: 'Settings', icon: Settings },
];

export default function AdminLayout() {
  const { user, loading, logout, timezone } = useAuth();
  const { dark, toggle } = useTheme();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('adicca:sidebar') === '1');
  const [mobileOpen, setMobileOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setMobileOpen(false), [loc.pathname]);
  useEffect(() => { localStorage.setItem('adicca:sidebar', collapsed ? '1' : '0'); }, [collapsed]);
  useEffect(() => setDisplayTimezone(timezone), [timezone]);

  if (loading) return null;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname)}`} replace />;

  const items = NAV.filter((n) => !n.admin || isAdmin(user));
  const sidebar = (
    <aside className={`flex h-full flex-col bg-navy-950 px-3 py-5 text-slate-300 transition-all ${collapsed ? 'w-[68px]' : 'w-60'}`}>
      <div className="px-1.5"><Logo dark compact={collapsed} /></div>
      <nav className="mt-8 flex-1 space-y-1 text-sm">
        {items.map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} title={collapsed ? label : undefined}
            className={({ isActive }) => `flex items-center gap-3 rounded-xl px-3 py-2.5 transition ${isActive ? 'bg-brand-500/15 text-white ring-1 ring-brand-500/30' : 'hover:bg-white/5 hover:text-white'}`}>
            <Icon className="h-[18px] w-[18px] shrink-0" />{!collapsed && <span className="truncate">{label}</span>}
          </NavLink>
        ))}
      </nav>
      <div className="space-y-1 border-t border-white/10 pt-3 text-sm">
        {!collapsed && <div className="px-3 pb-2"><div className="truncate font-medium text-white">{user.name}</div><div className="truncate text-xs text-slate-500">{user.role === 'SUPER_ADMIN' ? 'Super Administrator' : 'Staff'}</div></div>}
        <button onClick={toggle} title="Toggle light / dark" className="flex w-full items-center gap-3 rounded-xl px-3 py-2 hover:bg-white/5">{dark ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}{!collapsed && (dark ? 'Light mode' : 'Dark mode')}</button>
        <button onClick={logout} title="Sign out" className="flex w-full items-center gap-3 rounded-xl px-3 py-2 hover:bg-white/5"><LogOut className="h-[18px] w-[18px]" />{!collapsed && 'Sign out'}</button>
        <button onClick={() => setCollapsed((c) => !c)} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} className="hidden w-full items-center gap-3 rounded-xl px-3 py-2 hover:bg-white/5 md:flex">
          {collapsed ? <ChevronsRight className="h-[18px] w-[18px]" /> : <><ChevronsLeft className="h-[18px] w-[18px]" />Collapse</>}
        </button>
      </div>
    </aside>
  );

  return (
    <div className="flex min-h-full">
      <div className="sticky top-0 hidden h-screen md:block">{sidebar}</div>
      {mobileOpen && <div className="fixed inset-0 z-40 flex md:hidden"><div className="h-full">{sidebar}</div><div className="flex-1 bg-black/40" onClick={() => setMobileOpen(false)} /></div>}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-3 md:hidden dark:border-white/10 dark:bg-navy-900">
          <button onClick={() => setMobileOpen(true)} aria-label="Open menu"><Menu className="h-5 w-5" /></button><Logo />
        </div>
        <main className="mx-auto max-w-[1400px] p-5 md:p-8"><Outlet /></main>
      </div>
    </div>
  );
}
