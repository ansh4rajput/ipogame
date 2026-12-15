'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Flag } from 'lucide-react';
import { api, Paged } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { PoolSelect } from '@/components/pool-select';
import { useApi, useDebounced } from '@/lib/hooks';
import { formatINR, fmtDate, label } from '@/lib/format';
import { MoneyModal } from '@/components/finance';
import { Button, Card, Empty, ErrorBox, Field, Input, Loading, Modal, PageHeader, Pagination, SearchBox, Select, Textarea } from '@/components/ui';
import Link from 'next/link';

interface BidRef { id: string; code: string; sharedPool: { upiId: string } | null }
interface Txn {
  application: BidRef | null;
  id: string; code: string; type: string; txnDate: string; category: string | null; note: string | null; recipient: string | null; reference: string | null;
  createdBy: { name: string }; reversedBy: { code: string } | null; reverses: { code: string; application: BidRef | null } | null;
  entries: { id: string; amountPaise: number; bankAccount: { bankName: string; accountMasked: string; investor: { code: string; fullName: string } } }[];
}
const TYPES = ['OPENING_BALANCE', 'ADD_MONEY', 'DEBIT_MONEY', 'INTERNAL_TRANSFER', 'ALLOTMENT_DEBIT', 'ADJUSTMENT'];

function Inner() {
  const sp = useSearchParams();
  const { user, isAdmin } = useAuth();
  const [sharedPoolId, setPool] = useState(sp.get('sharedPoolId') ?? '');
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [mode, setMode] = useState<'add' | 'debit' | 'transfer' | null>(null);
  const [flag, setFlag] = useState<Txn | null>(null);
  const dq = useDebounced(q);
  const { data, error, loading, reload } = useApi<Paged<Txn>>('/finance/transactions', { sharedPoolId, q: dq, type, from, to: to ? `${to}T23:59:59` : undefined, page, pageSize: 50 });

  return (
    <div>
      <PageHeader
        title="Transaction history"
        subtitle="Append-only ledger. Mistakes are fixed by a reversal, never by editing."
        actions={
          <>
            {isAdmin && <Link href="/finance/corrections"><Button variant="secondary">Correction requests</Button></Link>}
            {user?.canEnterFinance && (
              <>
                <Button variant="secondary" onClick={() => setMode('add')}><ArrowDownLeft size={14} /> Add</Button>
                <Button variant="secondary" onClick={() => setMode('debit')}><ArrowUpRight size={14} /> Debit</Button>
                <Button variant="secondary" onClick={() => setMode('transfer')}><ArrowLeftRight size={14} /> Transfer</Button>
              </>
            )}
          </>
        }
      />
      <Card pad={false}>
        <div className="flex flex-wrap items-end gap-2 border-b border-line p-3">
          <PoolSelect value={sharedPoolId} onChange={v => { setPool(v); setPage(1); }} />
          <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Txn code, note, recipient, reference" />
          <Select className="w-48" value={type} onChange={(e) => { setType(e.target.value); setPage(1); }} placeholder="All types" options={TYPES.map((t) => ({ value: t, label: label(t) }))} />
          <Input type="date" className="w-40" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} aria-label="From date" />
          <Input type="date" className="w-40" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} aria-label="To date" />
        </div>
        <ErrorBox error={error} />
        {loading && !data ? <Loading /> : !data?.items.length ? <Empty text="No transactions." /> : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>Txn</th><th>Date</th><th>Type</th><th>Application / pool</th><th>Account / bank</th><th className="num">Amount</th><th>Details</th><th>By</th><th></th></tr></thead>
              <tbody>
                {data.items.map((t) => (
                  <tr key={t.id} className={t.reversedBy ? 'opacity-50' : ''}>
                    <td className="font-mono text-xs">{t.code}{t.reversedBy && <div className="text-[10px] text-alert">reversed by {t.reversedBy.code}</div>}{t.reverses && <div className="text-[10px] text-muted">reverses {t.reverses.code}</div>}</td>
                    <td className="whitespace-nowrap">{fmtDate(t.txnDate)}</td>
                    <td className="whitespace-nowrap text-xs">{label(t.type)}</td>
                    <td>{(t.application ?? t.reverses?.application) ? <Link className="text-primary" href={`/bids/${(t.application ?? t.reverses?.application)?.id}`}>{(t.application ?? t.reverses?.application)?.code}<div>{(t.application ?? t.reverses?.application)?.sharedPool?.upiId}</div></Link> : "—"}</td>
                    <td>
                      {t.entries.map((e) => (
                        <div key={e.id} className="text-xs"><span className="font-medium">{e.bankAccount.investor.fullName}</span> <span className="text-muted">{e.bankAccount.bankName} {e.bankAccount.accountMasked.slice(-4)}</span></div>
                      ))}
                    </td>
                    <td className="num">
                      {t.entries.map((e) => <div key={e.id} className={e.amountPaise < 0 ? 'text-alert' : 'text-teal'}>{e.amountPaise > 0 ? '+' : ''}{formatINR(e.amountPaise)}</div>)}
                    </td>
                    <td className="max-w-[280px] whitespace-normal text-xs">
                      {t.recipient && <div>To: {t.recipient}</div>}
                      <div className="truncate" title={t.note ?? ''}>{t.note}</div>
                      {t.reference && <div className="text-muted">Ref {t.reference}</div>}
                    </td>
                    <td className="text-xs">{t.createdBy.name}</td>
                    <td>{!t.reversedBy && !t.reverses && <button className="text-muted hover:text-alert" title="Request correction" onClick={() => setFlag(t)}><Flag size={14} /></button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
      {mode && <MoneyModal mode={mode} onClose={() => setMode(null)} onDone={() => { setMode(null); reload(); }} />}
      {flag && <CorrectionModal txn={flag} onClose={() => setFlag(null)} />}
    </div>
  );
}

function CorrectionModal({ txn, onClose }: { txn: Txn; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal open onClose={onClose} title={`Request correction · ${txn.code}`}>
      {done ? (
        <p className="text-sm">Request sent. The Super Admin will review it; approved corrections are posted as a reversal.</p>
      ) : (
        <div className="space-y-3">
          <Field label="What is wrong?"><Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <ErrorBox error={error} />
          <div className="flex justify-end"><Button disabled={reason.trim().length < 5} onClick={() => api('/finance/correction-requests', { body: { transactionId: txn.id, reason } }).then(() => setDone(true)).catch((e) => setError(e.message))}>Send request</Button></div>
        </div>
      )}
    </Modal>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><Inner /></Suspense>;
}
