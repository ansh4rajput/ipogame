'use client';

import Link from 'next/link';
import { Fragment, useState } from 'react';
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, ChevronDown, ChevronRight, Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useApi } from '@/lib/hooks';
import { formatINR } from '@/lib/format';
import { MoneyModal } from '@/components/finance';
import { Button, Card, ErrorBox, Field, Input, Kpi, Loading, Modal, PageHeader } from '@/components/ui';

interface Pos { ledgerBalance: number; pendingBlock: number; confirmedBlock: number; releaseExpected: number; available: number; projectedAvailable: number }
interface FM { id: string; name: string; phone: string | null; bankCount: number; position: Pos; isActive: boolean }
interface Detail { byBankName: { bankName: string; accounts: number; position: Pos }[] }

export default function FinancialManagersPage() {
  const { isAdmin, user } = useAuth();
  const { data, error, loading, reload } = useApi<{ items: FM[]; total: Pos }>('/financial-managers');
  const [open, setOpen] = useState<Record<string, Detail | 'loading'>>({});
  const [mode, setMode] = useState<'add' | 'debit' | 'transfer' | null>(null);
  const [creating, setCreating] = useState(false);

  async function toggle(id: string) {
    if (open[id]) {
      const n = { ...open };
      delete n[id];
      setOpen(n);
      return;
    }
    setOpen({ ...open, [id]: 'loading' });
    const d = await api<Detail>(`/financial-managers/${id}`, { query: { pageSize: 1 } });
    setOpen((o) => ({ ...o, [id]: d }));
  }

  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const t = data!.total;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Financial Managers"
        subtitle="Totals of the investors' own bank accounts each manager oversees. Click a row to see the bank-wise breakdown."
        actions={
          user?.canEnterFinance && (
            <>
              <Button variant="secondary" onClick={() => setMode('add')}><ArrowDownLeft size={14} /> Add Money</Button>
              <Button variant="secondary" onClick={() => setMode('debit')}><ArrowUpRight size={14} /> Debit Money</Button>
              <Button variant="secondary" onClick={() => setMode('transfer')}><ArrowLeftRight size={14} /> Transfer</Button>
              {isAdmin && <Button onClick={() => setCreating(true)}><Plus size={14} /> New Financial Manager</Button>}
            </>
          )
        }
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Combined bank balance" value={formatINR(t.ledgerBalance)} />
        <Kpi label="Confirmed blocked" value={formatINR(t.confirmedBlock)} tone="primary" />
        <Kpi label="Combined available" value={formatINR(t.available)} tone="teal" />
        <Kpi label="Pending mandates" value={formatINR(t.pendingBlock)} hint={`Projected available ${formatINR(t.projectedAvailable)}`} />
      </div>
      <Card pad={false}>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>Financial Manager</th>
                <th className="num">Bank accounts</th>
                <th className="num">Bank balance</th>
                <th className="num">Pending</th>
                <th className="num">Blocked</th>
                <th className="num">Available</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {data!.items.map((fm) => {
                const d = open[fm.id];
                return (
                  <Fragment key={fm.id}>
                    <tr className="cursor-pointer" onClick={() => toggle(fm.id)}>
                      <td className="font-medium">
                        <span className="inline-flex items-center gap-1">{d ? <ChevronDown size={14} /> : <ChevronRight size={14} />}{fm.name}</span>
                      </td>
                      <td className="num">{fm.bankCount}</td>
                      <td className="num">{formatINR(fm.position.ledgerBalance)}</td>
                      <td className="num">{formatINR(fm.position.pendingBlock)}</td>
                      <td className="num">{formatINR(fm.position.confirmedBlock)}</td>
                      <td className="num font-semibold text-teal">{formatINR(fm.position.available)}</td>
                      <td className="text-right"><Link onClick={(e) => e.stopPropagation()} href={`/financial-managers/${fm.id}`} className="text-xs text-primary">Accounts →</Link></td>
                    </tr>
                    {d === 'loading' && <tr><td colSpan={7}><Loading /></td></tr>}
                    {d && d !== 'loading' && d.byBankName.map((b) => (
                      <tr key={b.bankName} className="bg-slate-50/70 text-[12px]">
                        <td className="pl-9 text-slate-600">{b.bankName}</td>
                        <td className="num text-slate-600">{b.accounts}</td>
                        <td className="num">{formatINR(b.position.ledgerBalance)}</td>
                        <td className="num">{formatINR(b.position.pendingBlock)}</td>
                        <td className="num">{formatINR(b.position.confirmedBlock)}</td>
                        <td className="num">{formatINR(b.position.available)}</td>
                        <td></td>
                      </tr>
                    ))}
                  </Fragment>
                );
              })}
              <tr className="font-semibold">
                <td>Total</td>
                <td className="num">{data!.items.reduce((s, x) => s + x.bankCount, 0)}</td>
                <td className="num">{formatINR(t.ledgerBalance)}</td>
                <td className="num">{formatINR(t.pendingBlock)}</td>
                <td className="num">{formatINR(t.confirmedBlock)}</td>
                <td className="num text-teal">{formatINR(t.available)}</td>
                <td></td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="px-3 py-2 text-[11px] text-muted">Available = recorded bank balance − bank-confirmed IPO blocks. Pending mandates are shown separately and only reduce the projected figure.</p>
      </Card>
      {mode && <MoneyModal mode={mode} onClose={() => setMode(null)} onDone={() => { setMode(null); setOpen({}); reload(); }} />}
      {creating && <CreateFM onClose={() => setCreating(false)} onDone={() => { setCreating(false); reload(); }} />}
    </div>
  );
}

function CreateFM({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal open onClose={onClose} title="New Financial Manager">
      <div className="space-y-3">
        <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Phone"><Input value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        <ErrorBox error={error} />
        <div className="flex justify-end">
          <Button onClick={() => api('/financial-managers', { body: { name, phone: phone || undefined } }).then(onDone).catch((e) => setError(e.message))} disabled={!name}>Create</Button>
        </div>
      </div>
    </Modal>
  );
}
