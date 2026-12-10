'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { useApi, useDebounced } from '@/lib/hooks';
import { formatINR } from '@/lib/format';
import { Button, ErrorBox, Field, Input, Modal, Notice, Select, Textarea } from './ui';

export interface BankOpt {
  id: string;
  bankName: string;
  accountMasked: string;
  investorId: string;
  investor: { id: string; code: string; fullName: string };
  financialManager: { id: string; name: string } | null;
  position: { ledgerBalance: number; available: number; confirmedBlock: number; pendingBlock: number };
}

/** Searchable bank-account picker showing the current available balance. */
export function BankPicker({ value, onChange, financialManagerId, investorId, label: l = 'Bank account' }: { value: BankOpt | null; onChange: (b: BankOpt | null) => void; financialManagerId?: string; investorId?: string; label?: string }) {
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const { data } = useApi<{ items: BankOpt[] }>('/finance/banks', { q: dq, financialManagerId, investorId, pageSize: 20 });
  if (value) {
    return (
      <Field label={l}>
        <div className="flex items-center justify-between rounded-lg border border-line bg-slate-50 px-3 py-2 text-sm">
          <div>
            <div className="font-medium">{value.investor.fullName} · {value.bankName} {value.accountMasked.slice(-4)}</div>
            <div className="text-xs text-muted">Available {formatINR(value.position.available)} · Ledger {formatINR(value.position.ledgerBalance)}</div>
          </div>
          <button type="button" className="text-xs text-primary" onClick={() => onChange(null)}>Change</button>
        </div>
      </Field>
    );
  }
  return (
    <Field label={l}>
      <Input placeholder="Search holder name, account code or bank" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="mt-1 max-h-48 overflow-y-auto rounded-lg border border-line">
        {data?.items.map((b) => (
          <button type="button" key={b.id} onClick={() => onChange(b)} className="flex w-full items-center justify-between border-b border-line px-3 py-1.5 text-left text-xs last:border-0 hover:bg-blue-50">
            <span><span className="font-medium">{b.investor.fullName}</span> <span className="text-muted">{b.investor.code} · {b.bankName} {b.accountMasked.slice(-4)}</span></span>
            <span className="tabular-nums">{formatINR(b.position.available)}</span>
          </button>
        ))}
        {data && !data.items.length && <div className="p-3 text-xs text-muted">No matching bank accounts.</div>}
      </div>
    </Field>
  );
}

type Mode = 'add' | 'debit' | 'transfer';

/** Add Money / Debit Money / internal transfer. Records what already happened at the bank. */
export function MoneyModal({ mode, onClose, onDone, presetBank }: { mode: Mode; onClose: () => void; onDone: () => void; presetBank?: BankOpt | null }) {
  const [bank, setBank] = useState<BankOpt | null>(presetBank ?? null);
  const [toBank, setToBank] = useState<BankOpt | null>(null);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [category, setCategory] = useState('Add Money');
  const [recipient, setRecipient] = useState('');
  const [purpose, setPurpose] = useState('');
  const [note, setNote] = useState('');
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // One key per form instance: a double-click or retry cannot post twice.
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      if (mode === 'add') await api('/finance/add-money', { body: { bankAccountId: bank?.id, amount, txnDate: date, category, note, reference: reference || undefined, idempotencyKey } });
      if (mode === 'debit') await api('/finance/debit-money', { body: { bankAccountId: bank?.id, amount, txnDate: date, recipient, purpose, note: note || undefined, reference: reference || undefined, idempotencyKey } });
      if (mode === 'transfer') await api('/finance/transfers', { body: { fromBankAccountId: bank?.id, toBankAccountId: toBank?.id, amount, txnDate: date, note, reference: reference || undefined, idempotencyKey } });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const title = mode === 'add' ? 'Add Money' : mode === 'debit' ? 'Debit Money' : 'Internal bank transfer';
  return (
    <Modal open onClose={onClose} title={title} wide>
      <div className="space-y-3">
        <Notice>This records money that has already moved at the bank. It does not send or receive real money.</Notice>
        <BankPicker label={mode === 'transfer' ? 'From bank account' : 'Bank account'} value={bank} onChange={setBank} />
        {mode === 'transfer' && bank && <BankPicker label="To another account of the same holder" value={toBank} onChange={setToBank} investorId={bank.investorId} />}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Amount (₹)"><Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="1,00,000" /></Field>
          <Field label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          {mode === 'add' && (
            <Field label="Category"><Select value={category} onChange={(e) => setCategory(e.target.value)} options={['Add Money', 'Opening Balance', 'Share Sale', 'Refund', 'Other Funding'].map((x) => ({ value: x, label: x }))} /></Field>
          )}
          {mode !== 'add' && <Field label="Transaction reference"><Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="UTR / cheque no." /></Field>}
        </div>
        {mode === 'debit' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Recipient"><Input value={recipient} onChange={(e) => setRecipient(e.target.value)} /></Field>
            <Field label="Purpose"><Input value={purpose} onChange={(e) => setPurpose(e.target.value)} /></Field>
          </div>
        )}
        {mode === 'add' && <Field label="Transaction reference (optional)"><Input value={reference} onChange={(e) => setReference(e.target.value)} /></Field>}
        <Field label={mode === 'debit' ? 'Note (optional)' : 'Note'}><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <ErrorBox error={error} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} loading={busy} disabled={!bank || !amount || (mode === 'transfer' && !toBank)} variant={mode === 'debit' ? 'danger' : 'primary'}>
            Record {mode === 'add' ? 'credit' : mode === 'debit' ? 'debit' : 'transfer'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
