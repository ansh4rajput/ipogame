'use client';

import { use, useState } from 'react';
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Plus, Undo2 } from 'lucide-react';
import { api, Paged } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useApi } from '@/lib/hooks';
import { formatINR, fmtDate, label } from '@/lib/format';
import { AddBankModal, bankLabel, Fm, FmMoneyModal } from '@/components/fm';
import { Button, Card, Empty, ErrorBox, Field, Kpi, Loading, Modal, PageHeader, Pagination, Status, Textarea } from '@/components/ui';

interface Txn {
  id: string; code: string; type: string; txnDate: string; category: string | null; note: string | null; recipient: string | null; reference: string | null;
  createdBy: { name: string }; reversedBy: { code: string } | null; reverses: { code: string } | null;
  entries: { id: string; amountPaise: number; financialBankAccount: { bankName: string; nickname: string | null; accountMasked: string; financialManager: { name: string } } }[];
}

export default function FMDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { isAdmin, user } = useAuth();
  const fm = useApi<Fm>(`/financial-managers/${id}`);
  const all = useApi<{ items: Fm[] }>('/financial-managers');
  const [page, setPage] = useState(1);
  const tx = useApi<Paged<Txn>>('/financial-managers/transactions', { financialManagerId: id, page, pageSize: 50 });
  const [mode, setMode] = useState<'add' | 'debit' | 'transfer' | null>(null);
  const [addBank, setAddBank] = useState(false);
  const [reverse, setReverse] = useState<Txn | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const reload = () => { fm.reload(); tx.reload(); all.reload(); };

  if (fm.loading && !fm.data) return <Loading />;
  if (fm.error) return <ErrorBox error={fm.error} />;
  const f = fm.data!;

  return (
    <div className="space-y-4">
      <PageHeader
        back="/financial-managers"
        title={f.name}
        subtitle={[f.phone, f.notes].filter(Boolean).join(' · ') || undefined}
        actions={user?.canEnterFinance && (
          <>
            <Button variant="secondary" onClick={() => setMode('add')}><ArrowDownLeft size={14} /> Add Money</Button>
            <Button variant="secondary" onClick={() => setMode('debit')}><ArrowUpRight size={14} /> Debit</Button>
            <Button variant="secondary" onClick={() => setMode('transfer')}><ArrowLeftRight size={14} /> Transfer</Button>
            <Button onClick={() => setAddBank(true)}><Plus size={14} /> Add bank account</Button>
          </>
        )}
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Total funds" value={formatINR(f.totalPaise)} tone="teal" />
        <Kpi label="Bank accounts" value={f.bankAccounts.filter((b) => b.isActive).length} />
      </div>
      <Card title="Bank accounts" pad={false}>
        <table className="tbl">
          <thead><tr><th>Name</th><th>Bank</th><th>Account</th><th>IFSC</th><th>Status</th><th className="num">Balance</th><th></th></tr></thead>
          <tbody>
            {f.bankAccounts.map((b) => (
              <tr key={b.id}>
                <td className="font-medium">{b.nickname || b.bankName}</td>
                <td>{b.bankName}</td>
                <td>{b.accountMasked}</td>
                <td>{b.ifsc ?? '—'}</td>
                <td><Status value={b.isActive ? 'ACTIVE' : 'CLOSED'} text={b.isActive ? 'Active' : 'Closed'} /></td>
                <td className="num font-semibold">{formatINR(b.balancePaise)}</td>
                <td className="text-right">
                  {user?.canEnterFinance && b.isActive && (
                    <Button size="sm" variant="ghost" onClick={() => { if (confirm(`Close ${bankLabel(b)}? It must have a zero balance.`)) api(`/financial-managers/banks/${b.id}`, { method: 'PATCH', body: { isActive: false } }).then(reload).catch((e) => setErr(e.message)); }}>Close</Button>
                  )}
                </td>
              </tr>
            ))}
            {!f.bankAccounts.length && <tr><td colSpan={7}><Empty text="No bank accounts yet. Add SBI, Mehsana, BoB or any other." /></td></tr>}
          </tbody>
        </table>
        <div className="p-3"><ErrorBox error={err} /></div>
      </Card>
      <Card title="Transactions" pad={false}>
        {!tx.data ? <Loading /> : !tx.data.items.length ? <Empty text="No transactions yet." /> : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>Txn</th><th>Date</th><th>Type</th><th>Bank</th><th className="num">Amount</th><th>Details</th><th>By</th><th></th></tr></thead>
              <tbody>
                {tx.data.items.map((t) => (
                  <tr key={t.id} className={t.reversedBy ? 'opacity-50' : ''}>
                    <td className="font-mono text-xs">{t.code}{t.reversedBy && <div className="text-[10px] text-alert">reversed by {t.reversedBy.code}</div>}{t.reverses && <div className="text-[10px] text-muted">reverses {t.reverses.code}</div>}</td>
                    <td>{fmtDate(t.txnDate)}</td>
                    <td className="text-xs">{label(t.type)}</td>
                    <td className="text-xs">{t.entries.map((e) => <div key={e.id}>{e.financialBankAccount.financialManager.name !== f.name ? `${e.financialBankAccount.financialManager.name} · ` : ''}{bankLabel(e.financialBankAccount)}</div>)}</td>
                    <td className="num">{t.entries.map((e) => <div key={e.id} className={e.amountPaise < 0 ? 'text-alert' : 'text-teal'}>{e.amountPaise > 0 ? '+' : ''}{formatINR(e.amountPaise)}</div>)}</td>
                    <td className="max-w-[260px] whitespace-normal text-xs">{t.recipient && <div>To: {t.recipient}</div>}<div>{t.note}</div>{t.reference && <div className="text-muted">Ref {t.reference}</div>}</td>
                    <td className="text-xs">{t.createdBy.name}</td>
                    <td>{isAdmin && !t.reversedBy && !t.reverses && <button title="Reverse" className="text-muted hover:text-alert" onClick={() => setReverse(t)}><Undo2 size={14} /></button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {tx.data && <Pagination page={tx.data.page} pageSize={tx.data.pageSize} total={tx.data.total} onPage={setPage} />}
      </Card>
      {mode && all.data && <FmMoneyModal mode={mode} fms={all.data.items} onClose={() => setMode(null)} onDone={() => { setMode(null); reload(); }} />}
      {addBank && <AddBankModal fm={f} onClose={() => setAddBank(false)} onDone={() => { setAddBank(false); reload(); }} />}
      {reverse && <ReverseModal txn={reverse} onClose={() => setReverse(null)} onDone={() => { setReverse(null); reload(); }} />}
    </div>
  );
}

function ReverseModal({ txn, onClose, onDone }: { txn: Txn; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal open onClose={onClose} title={`Reverse ${txn.code}`}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">This posts equal and opposite entries. The original stays in the history.</p>
        <Field label="Reason"><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <ErrorBox error={error} />
        <div className="flex justify-end"><Button variant="danger" disabled={reason.trim().length < 5} onClick={() => api(`/financial-managers/transactions/${txn.id}/reverse`, { body: { reason } }).then(onDone).catch((e) => setError(e.message))}>Reverse</Button></div>
      </div>
    </Modal>
  );
}
