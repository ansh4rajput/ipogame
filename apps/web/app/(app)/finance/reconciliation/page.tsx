'use client';

import { useState } from 'react';
import { api, Paged } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useApi } from '@/lib/hooks';
import { formatINR, fmtDate } from '@/lib/format';
import { BankOpt, BankPicker } from '@/components/finance';
import { Button, Card, Empty, ErrorBox, Field, Input, Loading, Modal, Notice, PageHeader, Pagination, Select, Textarea } from '@/components/ui';

interface Rec {
  id: string; statementDate: string; statementBalancePaise: number; ledgerBalancePaise: number; differencePaise: number; note: string | null; createdBy: { name: string };
  bankAccount: { bankName: string; accountMasked: string; investor: { code: string; fullName: string } };
}

export default function ReconciliationPage() {
  const { user, isAdmin } = useAuth();
  const [only, setOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [show, setShow] = useState(false);
  const [adjust, setAdjust] = useState(false);
  const { data, error, loading, reload } = useApi<Paged<Rec>>('/finance/reconciliations', { onlyDifferences: only || undefined, page, pageSize: 50 });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Balance reconciliation"
        subtitle="Compare the bank statement with the ledger. Differences alert the Super Admin."
        actions={<>{isAdmin && <Button variant="secondary" onClick={() => setAdjust(true)}>Post adjustment</Button>}{user?.canEnterFinance && <Button onClick={() => setShow(true)}>Record statement balance</Button>}</>}
      />
      <Card pad={false}>
        <div className="border-b border-line p-3"><label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={only} onChange={(e) => { setOnly(e.target.checked); setPage(1); }} /> Only show differences</label></div>
        <ErrorBox error={error} />
        {loading && !data ? <Loading /> : !data?.items.length ? <Empty text="No reconciliations recorded." /> : (
          <table className="tbl">
            <thead><tr><th>Statement date</th><th>Account</th><th>Bank</th><th className="num">Statement</th><th className="num">Ledger</th><th className="num">Difference</th><th>Note</th><th>By</th></tr></thead>
            <tbody>
              {data.items.map((r) => (
                <tr key={r.id}>
                  <td>{fmtDate(r.statementDate)}</td>
                  <td>{r.bankAccount.investor.fullName}<div className="text-[11px] text-muted">{r.bankAccount.investor.code}</div></td>
                  <td>{r.bankAccount.bankName} {r.bankAccount.accountMasked.slice(-4)}</td>
                  <td className="num">{formatINR(r.statementBalancePaise)}</td>
                  <td className="num">{formatINR(r.ledgerBalancePaise)}</td>
                  <td className={`num font-semibold ${r.differencePaise ? 'text-alert' : 'text-teal'}`}>{r.differencePaise ? formatINR(r.differencePaise) : 'Matched'}</td>
                  <td className="max-w-[220px] whitespace-normal text-xs">{r.note}</td>
                  <td className="text-xs">{r.createdBy.name}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
      {show && <RecordModal onClose={() => setShow(false)} onDone={() => { setShow(false); reload(); }} />}
      {adjust && <AdjustModal onClose={() => setAdjust(false)} onDone={() => setAdjust(false)} />}
    </div>
  );
}

function RecordModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [bank, setBank] = useState<BankOpt | null>(null);
  const [bal, setBal] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal open onClose={onClose} title="Record bank statement balance" wide>
      <div className="space-y-3">
        <BankPicker value={bank} onChange={setBank} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Statement balance (₹)"><Input value={bal} onChange={(e) => setBal(e.target.value)} inputMode="decimal" /></Field>
          <Field label="Statement date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>
        <Field label="Note"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <ErrorBox error={error} />
        <div className="flex justify-end"><Button disabled={!bank || !bal} onClick={() => api('/finance/reconciliation', { body: { bankAccountId: bank!.id, statementBalance: bal, statementDate: date, note: note || undefined } }).then(onDone).catch((e) => setError(e.message))}>Save</Button></div>
      </div>
    </Modal>
  );
}

function AdjustModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [bank, setBank] = useState<BankOpt | null>(null);
  const [direction, setDirection] = useState('DEBIT');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [key] = useState(() => crypto.randomUUID());
  return (
    <Modal open onClose={onClose} title="Super Admin adjustment" wide>
      <div className="space-y-3">
        <Notice tone="warn">Adjustments are permanent ledger entries and are fully audited. Use them only to match a verified bank statement.</Notice>
        <BankPicker value={bank} onChange={setBank} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Direction"><Select value={direction} onChange={(e) => setDirection(e.target.value)} options={[{ value: 'DEBIT', label: 'Debit (reduce balance)' }, { value: 'CREDIT', label: 'Credit (increase balance)' }]} /></Field>
          <Field label="Amount (₹)"><Input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" /></Field>
        </div>
        <Field label="Reason"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <ErrorBox error={error} />
        <div className="flex justify-end"><Button disabled={!bank || !amount || note.length < 5} onClick={() => api('/finance/adjustments', { body: { bankAccountId: bank!.id, direction, amount, note, idempotencyKey: key } }).then(onDone).catch((e) => setError(e.message))}>Post adjustment</Button></div>
      </div>
    </Modal>
  );
}
