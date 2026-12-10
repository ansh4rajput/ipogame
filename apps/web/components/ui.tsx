'use client';

import clsx from 'clsx';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, Loader2, X } from 'lucide-react';
import { useEffect } from 'react';
import { label } from '@/lib/format';

export function PageHeader({ title, subtitle, actions, back }: { title: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode; back?: string }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        {back && (
          <Link href={back} className="mb-1 inline-flex items-center gap-1 text-xs text-muted hover:text-primary">
            <ChevronLeft size={14} /> Back
          </Link>
        )}
        <h1 className="text-xl font-semibold text-navy">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ children, className, title, actions, pad = true }: { children: React.ReactNode; className?: string; title?: React.ReactNode; actions?: React.ReactNode; pad?: boolean }) {
  return (
    <section className={clsx('rounded-xl border border-line bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)]', className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold text-navy">{title}</h2>
          {actions}
        </header>
      )}
      <div className={clsx(pad && 'p-4')}>{children}</div>
    </section>
  );
}

export function Kpi({ label: l, value, hint, tone }: { label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: 'alert' | 'teal' | 'primary' }) {
  return (
    <div className="rounded-xl border border-line bg-white px-4 py-3">
      <div className="text-xs font-medium text-muted">{l}</div>
      <div className={clsx('mt-1 text-xl font-semibold tabular-nums', tone === 'alert' ? 'text-alert' : tone === 'teal' ? 'text-teal' : tone === 'primary' ? 'text-primary' : 'text-navy')}>{value}</div>
      {hint && <div className="mt-0.5 text-[11px] text-muted">{hint}</div>}
    </div>
  );
}

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' | 'ghost'; size?: 'sm' | 'md'; loading?: boolean };
export function Button({ variant = 'primary', size = 'md', loading, className, children, disabled, ...p }: BtnProps) {
  return (
    <button
      {...p}
      disabled={disabled || loading}
      className={clsx(
        'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-2 text-sm',
        variant === 'primary' && 'bg-primary text-white hover:bg-primary-dark',
        variant === 'secondary' && 'border border-line bg-white text-navy hover:bg-slate-50',
        variant === 'danger' && 'bg-alert text-white hover:bg-red-700',
        variant === 'ghost' && 'text-primary hover:bg-blue-50',
        className,
      )}
    >
      {loading && <Loader2 size={14} className="animate-spin" />}
      {children}
    </button>
  );
}

export function Field({ label: l, children, error, hint }: { label: string; children: React.ReactNode; error?: string; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-slate-600">{l}</span>
      {children}
      {hint && !error && <span className="mt-1 block text-[11px] text-muted">{hint}</span>}
      {error && <span className="mt-1 block text-[11px] text-alert">{error}</span>}
    </label>
  );
}

const base = 'rounded-lg border border-line bg-white px-3 py-2 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-blue-100 disabled:bg-slate-50';
/** Full width unless the caller sets its own width (w-40, max-w-xs, …). */
const inputCls = (c?: string) => clsx(base, !/(^|\s)w-/.test(c ?? '') && 'w-full', c);
export function Input(p: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...p} className={inputCls(p.className)} />;
}
export function Textarea(p: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...p} className={inputCls(p.className)} />;
}
export function Select({ options, placeholder, ...p }: React.SelectHTMLAttributes<HTMLSelectElement> & { options: { value: string; label: string }[]; placeholder?: string }) {
  return (
    <select {...p} className={inputCls(clsx('pr-8', p.className))}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

const STATUS_TONE: Record<string, string> = {
  // positive
  ACTIVE: 'green', VERIFIED: 'green', ACCEPTED: 'green', ALLOTTED: 'green', CONFIRMED: 'green', BLOCK_CONFIRMED: 'blue', RESOLVED: 'green', OPEN_IPO: 'green', RELEASED: 'slate', LISTED: 'slate', APPROVED: 'blue', DEBITED: 'teal', CONVERTED: 'teal', PARTIALLY_ALLOTTED: 'teal',
  // in progress
  PENDING: 'amber', PENDING_APPROVAL: 'amber', SUBMITTED: 'blue', PREPARED: 'blue', IN_PROGRESS: 'blue', AWAITING_INFORMATION: 'amber', AWAITING_RESULT: 'slate', RELEASE_EXPECTED: 'amber', UPCOMING: 'blue', EXTERNAL_UNKNOWN: 'amber', RECONCILIATION_PENDING: 'amber', REQUESTED: 'amber', INVITED: 'amber',
  // negative / closed
  REJECTED: 'red', FAILED: 'red', FROZEN: 'red', SUSPENDED: 'amber', CLOSED: 'slate', CANCELLED: 'slate', NOT_ALLOTTED: 'slate', INACTIVE: 'slate', DRAFT: 'slate', NOT_REQUESTED: 'slate',
  // priority
  CRITICAL: 'red', HIGH: 'red', MEDIUM: 'amber', LOW: 'slate',
};
const TONES: Record<string, string> = {
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  blue: 'bg-blue-50 text-blue-700 ring-blue-200',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  red: 'bg-red-50 text-red-700 ring-red-200',
  teal: 'bg-teal-50 text-teal-700 ring-teal-200',
  slate: 'bg-slate-100 text-slate-600 ring-slate-200',
};
export function Status({ value, text }: { value?: string | null; text?: string }) {
  if (!value) return <span className="text-muted">—</span>;
  const tone = TONES[STATUS_TONE[value] ?? 'slate'];
  return <span className={clsx('inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', tone)}>{text ?? label(value)}</span>;
}

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="flex items-center justify-between border-t border-line px-3 py-2 text-xs text-muted">
      <span>
        {from.toLocaleString('en-IN')}–{to.toLocaleString('en-IN')} of {total.toLocaleString('en-IN')}
      </span>
      <div className="flex items-center gap-1">
        <button className="rounded p-1 hover:bg-slate-100 disabled:opacity-40" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page">
          <ChevronLeft size={16} />
        </button>
        <span>
          Page {page} / {pages}
        </span>
        <button className="rounded p-1 hover:bg-slate-100 disabled:opacity-40" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Next page">
          <ChevronRight size={16} />
        </button>
      </div>
    </div>
  );
}

export function Loading({ text = 'Loading…' }: { text?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 p-10 text-sm text-muted">
      <Loader2 size={16} className="animate-spin" /> {text}
    </div>
  );
}
export function ErrorBox({ error }: { error?: string | null }) {
  if (!error) return null;
  return <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>;
}
export function Notice({ children, tone = 'info' }: { children: React.ReactNode; tone?: 'info' | 'warn' | 'ok' }) {
  return (
    <div className={clsx('rounded-lg border px-3 py-2 text-xs', tone === 'warn' ? 'border-amber-200 bg-amber-50 text-amber-800' : tone === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-blue-200 bg-blue-50 text-blue-800')}>
      {children}
    </div>
  );
}
export function Empty({ text = 'Nothing here yet.' }: { text?: string }) {
  return <div className="p-10 text-center text-sm text-muted">{text}</div>;
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    if (open) window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 pt-[8vh]" onMouseDown={onClose}>
      <div className={clsx('w-full rounded-xl bg-white shadow-xl', wide ? 'max-w-3xl' : 'max-w-lg')} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h3 className="text-sm font-semibold text-navy">{title}</h3>
          <button onClick={onClose} className="rounded p-1 text-muted hover:bg-slate-100" aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

export function Tabs({ tabs, value, onChange }: { tabs: { value: string; label: React.ReactNode }[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="mb-4 flex gap-1 overflow-x-auto border-b border-line">
      {tabs.map((t) => (
        <button
          key={t.value}
          onClick={() => onChange(t.value)}
          className={clsx('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm', value === t.value ? 'border-primary font-medium text-primary' : 'border-transparent text-muted hover:text-navy')}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder ?? 'Search…'} className="w-72 max-w-full" type="search" />;
}

export function KV({ items }: { items: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
      {items.map(([k, v]) => (
        <div key={k}>
          <dt className="text-xs text-muted">{k}</dt>
          <dd className="mt-0.5 font-medium text-slate-800">{v ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}
