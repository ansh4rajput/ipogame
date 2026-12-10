'use client';

import clsx from 'clsx';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  Banknote, BarChart3, Bell, BookOpen, ClipboardList, FileSpreadsheet, Gauge, Landmark, ListChecks, LogOut, Menu, PieChart,
  Settings, ShieldCheck, Ticket, Users, Wallet, X,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { api } from '@/lib/api';
import { Loading } from './ui';

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ size?: number }>;
  admin?: boolean;
  finance?: boolean;
}
const NAV: { section: string; items: NavItem[] }[] = [
  { section: 'Overview', items: [{ href: '/', label: 'Dashboard', icon: Gauge }] },
  {
    section: 'IPOs',
    items: [
      { href: '/ipos', label: 'IPO listings', icon: BookOpen },
      { href: '/bids', label: 'BIDs', icon: ClipboardList },
      { href: '/mandates', label: 'UPI mandates', icon: ListChecks },
      { href: '/allotments', label: 'Allotments', icon: PieChart },
      { href: '/holdings', label: 'Holdings', icon: BarChart3 },
    ],
  },
  {
    section: 'Accounts',
    items: [
      { href: '/accounts', label: 'Individual accounts', icon: Users },
      { href: '/tickets', label: 'Tickets', icon: Ticket },
    ],
  },
  {
    section: 'Finance',
    items: [
      { href: '/financial-managers', label: 'Financial Managers', icon: Landmark, finance: true },
      { href: '/finance/transactions', label: 'Transactions', icon: Banknote, finance: true },
      { href: '/finance/reconciliation', label: 'Reconciliation', icon: Wallet, finance: true },
    ],
  },
  {
    section: 'Admin',
    items: [
      { href: '/reports', label: 'Reports', icon: FileSpreadsheet },
      { href: '/employees', label: 'Employees', icon: ShieldCheck, admin: true },
      { href: '/audit', label: 'Audit logs', icon: ClipboardList, admin: true },
      { href: '/settings', label: 'Settings', icon: Settings },
    ],
  },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading, isAdmin, signOut } = useAuth();
  const router = useRouter();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    if (!loading && !user) router.replace('/login');
  }, [loading, user, router]);

  // Poll for new in-app notifications.
  useEffect(() => {
    if (!user) return;
    let stop = false;
    const tick = () =>
      api<{ unread: number }>('/notifications/unread-count')
        .then((r) => !stop && setUnread(r.unread))
        .catch(() => undefined);
    tick();
    const t = setInterval(tick, 20_000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [user, path]);

  useEffect(() => setOpen(false), [path]);

  if (loading || !user) return <Loading text="Checking your session…" />;

  const isActive = (href: string) => (href === '/' ? path === '/' : path === href || path.startsWith(href + '/'));
  const nav = (
    <nav className="flex-1 overflow-y-auto px-3 py-4">
      {NAV.map((s) => {
        const items = s.items.filter((i) => (!i.admin || isAdmin) && (!i.finance || user.canViewFinance));
        if (!items.length) return null;
        return (
          <div key={s.section} className="mb-4">
            <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">{s.section}</div>
            {items.map((i) => (
              <Link
                key={i.href}
                href={i.href}
                className={clsx('mb-0.5 flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm', isActive(i.href) ? 'bg-white/10 font-medium text-white' : 'text-slate-300 hover:bg-white/5 hover:text-white')}
              >
                <i.icon size={16} />
                {i.label}
              </Link>
            ))}
          </div>
        );
      })}
    </nav>
  );

  return (
    <div className="flex min-h-screen">
      <aside className={clsx('fixed inset-y-0 left-0 z-40 flex w-60 flex-col bg-navy transition-transform lg:translate-x-0', open ? 'translate-x-0' : '-translate-x-full')}>
        <div className="flex h-14 items-center justify-between border-b border-white/10 px-4">
          <Link href="/" className="text-sm font-semibold tracking-wide text-white">
            IPO <span className="text-teal-300">Management</span>
          </Link>
          <button className="text-slate-300 lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu">
            <X size={18} />
          </button>
        </div>
        {nav}
        <div className="border-t border-white/10 p-3 text-xs text-slate-300">
          <div className="truncate font-medium text-white">{user.name}</div>
          <div className="truncate">{isAdmin ? 'Super Admin' : 'Account Manager'}</div>
          <button onClick={signOut} className="mt-2 inline-flex items-center gap-1.5 text-slate-300 hover:text-white">
            <LogOut size={14} /> Sign out
          </button>
        </div>
      </aside>
      {open && <div className="fixed inset-0 z-30 bg-slate-900/40 lg:hidden" onClick={() => setOpen(false)} />}

      <div className="flex min-w-0 flex-1 flex-col lg:pl-60">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-line bg-white/90 px-4 backdrop-blur">
          <button className="text-navy lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu">
            <Menu size={20} />
          </button>
          <div className="hidden text-xs text-muted lg:block">Internal operations · all amounts in ₹</div>
          <Link href="/notifications" className="relative rounded-lg p-2 text-navy hover:bg-slate-100" aria-label={`Notifications (${unread} unread)`}>
            <Bell size={18} />
            {unread > 0 && <span className="absolute -right-0.5 -top-0.5 min-w-[18px] rounded-full bg-alert px-1 text-center text-[10px] font-semibold leading-[18px] text-white">{unread > 99 ? '99+' : unread}</span>}
          </Link>
        </header>
        <main className="mx-auto w-full max-w-[1400px] flex-1 p-4 lg:p-6">{children}</main>
      </div>
    </div>
  );
}
