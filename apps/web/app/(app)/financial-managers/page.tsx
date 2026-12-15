'use client';

import Link from 'next/link';
import { Fragment, useState } from 'react';
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, ChevronDown, ChevronRight, Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useApi } from '@/lib/hooks';
import { formatINR } from '@/lib/format';
import { AddBankModal, bankLabel, Fm, FmMoneyModal } from '@/components/fm';
import { Button, Card, ErrorBox, Field, Input, Kpi, Loading, Modal, PageHeader, Status } from '@/components/ui';

interface Resp {
  items: Fm[];
  totalPaise: number;
  individuals: { ledgerBalance: number; confirmedBlock: number; pendingBlock: number; available: number; holdingsValuePaise: number };
}

export default function FinancialManagersPage() {
  const { isAdmin, user } = useAuth();
  const { data, error, loading, reload } = useApi<Resp>('/financial-managers');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<'add' | 'debit' | 'transfer' | null>(null);
  const [addBankFor, setAddBankFor] = useState<Fm | null>(null);
  const [creating, setCreating] = useState(false);

  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const d = data!;
  const toggle = (id: string) => { const n = new Set(open); if (n.has(id)) n.delete(id); else n.add(id); setOpen(n); };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Financial Managers"
        subtitle="Each Financial Manager's own bank accounts. Click a row to see each account's balance."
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

      <Card pad={false}>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr><th>Financial Manager</th><th>Bank accounts</th><th className="num">Funds given</th><th className="num">IPO holds</th><th className="num">Allotment debits</th><th className="num">Expected bank balance</th><th className="num">Spendable</th><th></th></tr>
            </thead>
            <tbody>
              {d.items.map((fm) => {
                const isOpen = open.has(fm.id);
                return (
                  <Fragment key={fm.id}>
                    <tr className="cursor-pointer" onClick={() => toggle(fm.id)}>
                      <td className="font-medium"><span className="inline-flex items-center gap-1">{isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}{fm.name}</span></td>
                      <td>
                        <span className="flex flex-wrap gap-1">
                          {fm.bankAccounts.filter((b) => b.isActive).map((b) => (
                            <span key={b.id} className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">{b.nickname || b.bankName}</span>
                          ))}
                          {!fm.bankAccounts.some((b) => b.isActive) && <span className="text-xs text-muted">No bank accounts yet</span>}
                        </span>
                      </td>
                      <td className="num font-semibold text-teal">{formatINR(fm.totalPaise)}</td><td className="num">{formatINR(fm.heldPaise)}</td><td className="num">{formatINR(fm.allottedPaise)}</td><td className="num">{formatINR(fm.bankBalancePaise)}</td><td className="num">{formatINR(fm.availablePaise)}</td>
                      <td className="text-right whitespace-nowrap">
                        {user?.canEnterFinance && <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setAddBankFor(fm); }}><Plus size={12} /> Bank</Button>}
                        <Link onClick={(e) => e.stopPropagation()} href={`/financial-managers/${fm.id}`} className="ml-2 text-xs text-primary">Details →</Link>
                      </td>
                    </tr>
                    {isOpen && fm.bankAccounts.map((b) => (
                      <tr key={b.id} className="bg-slate-50/70 text-[12px]">
                        <td className="pl-9 text-slate-600">{bankLabel(b)}</td>
                        <td className="text-slate-600">{b.bankName}{b.ifsc ? ` · ${b.ifsc}` : ''} {!b.isActive && <Status value="CLOSED" />}</td>
                        <td className="num">{formatINR(b.balancePaise)}</td><td className="num">{formatINR(b.heldPaise)}</td><td className="num">{formatINR(b.allottedPaise)}</td><td className="num">{formatINR(b.bankBalancePaise)}</td><td className="num">{formatINR(b.availablePaise)}</td>
                        <td></td>
                      </tr>
                    ))}
                  </Fragment>
                );
              })}
              <tr className="font-semibold"><td>Total</td><td></td><td className="num text-teal">{formatINR(d.totalPaise)}</td>{["heldPaise", "allottedPaise", "bankBalancePaise", "availablePaise"].map(k => <td className="num" key={k}>{formatINR(d.items.reduce((s, f) => s + Number(f[k as keyof Fm]), 0))}</td>)}<td></td></tr>
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Individuals' funds (separate from Financial Managers)">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Kpi label="Bank balance (all individuals)" value={formatINR(d.individuals.ledgerBalance)} />
          <Kpi label="Blocked for IPOs" value={formatINR(d.individuals.confirmedBlock)} tone="primary" hint={d.individuals.pendingBlock ? `${formatINR(d.individuals.pendingBlock)} pending mandates` : undefined} />
          <Kpi label="Available" value={formatINR(d.individuals.available)} tone="teal" />
          <Kpi label="Holdings value" value={formatINR(d.individuals.holdingsValuePaise)} hint="Indicative" />
        </div>
        <p className="mt-3 text-[11px] text-muted">Each individual&apos;s money stays in their own bank account. See Individual accounts and Transactions for the detail.</p>
      </Card>

      {mode && <FmMoneyModal mode={mode} fms={d.items} onClose={() => setMode(null)} onDone={() => { setMode(null); reload(); }} />}
      {addBankFor && <AddBankModal fm={addBankFor} onClose={() => setAddBankFor(null)} onDone={() => { setAddBankFor(null); setOpen(new Set([...open, addBankFor.id])); reload(); }} />}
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
