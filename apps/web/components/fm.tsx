'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { formatINR } from '@/lib/format';
import { Button, ErrorBox, Field, Input, Modal, Notice, Select, Textarea } from './ui';

export interface FmPosition { heldPaise: number; allottedPaise: number; bankBalancePaise: number; availablePaise: number; allottedCount: number }
export interface FmBank extends FmPosition {
  id: string;
  bankName: string;
  nickname: string | null;
  accountMasked: string;
  ifsc: string | null;
  isActive: boolean;
  balancePaise: number;
}
export interface Fm extends FmPosition {
  id: string;
  name: string;
  phone: string | null;
  notes: string | null;
  isActive: boolean;
  bankAccounts: FmBank[];
  totalPaise: number;
}

export const bankLabel = (b: Pick<FmBank, 'bankName' | 'nickname' | 'accountMasked'>) => `${b.nickname || b.bankName} ··${b.accountMasked.slice(-4)}`;

/** Add Money / Debit / Transfer on a Financial Manager's own bank accounts. */
export function FmMoneyModal({ mode, fms, presetBankId, onClose, onDone }: { mode: 'add' | 'debit' | 'transfer'; fms: Fm[]; presetBankId?: string; onClose: () => void; onDone: () => void }) {
  const options = fms.flatMap((fm) => fm.bankAccounts.filter((b) => b.isActive).map((b) => ({ value: b.id, label: `${fm.name} · ${bankLabel(b)} · ${formatINR(b.balancePaise)}` })));
  const [bankId, setBankId] = useState(presetBankId ?? '');
  const [toBankId, setToBankId] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [category, setCategory] = useState('Add Money');
  const [recipient, setRecipient] = useState('');
  const [purpose, setPurpose] = useState('');
  const [note, setNote] = useState('');
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const common = { amount, txnDate: date, reference: reference || undefined, idempotencyKey };
      if (mode === 'add') await api('/financial-managers/funds/add', { body: { ...common, bankId, category, note } });
      if (mode === 'debit') await api('/financial-managers/funds/debit', { body: { ...common, bankId, recipient, purpose, note: note || undefined } });
      if (mode === 'transfer') await api('/financial-managers/funds/transfer', { body: { ...common, fromBankId: bankId, toBankId, note } });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={mode === 'add' ? 'Add Money' : mode === 'debit' ? 'Debit Money' : 'Transfer between bank accounts'} wide>
      <div className="space-y-3">
        <Notice>Records money that has already moved at the bank. It does not send or receive real money.</Notice>
        <Field label={mode === 'transfer' ? 'From bank account' : 'Bank account'}>
          <Select value={bankId} onChange={(e) => setBankId(e.target.value)} placeholder="Choose a bank account" options={options} />
        </Field>
        {mode === 'transfer' && (
          <Field label="To bank account"><Select value={toBankId} onChange={(e) => setToBankId(e.target.value)} placeholder="Choose a bank account" options={options.filter((o) => o.value !== bankId)} /></Field>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Amount (₹)"><Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="1,00,000" /></Field>
          <Field label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          {mode === 'add' ? (
            <Field label="Category"><Select value={category} onChange={(e) => setCategory(e.target.value)} options={['Add Money', 'Opening Balance', 'Share Sale', 'Refund', 'Other Funding'].map((x) => ({ value: x, label: x }))} /></Field>
          ) : (
            <Field label="Reference"><Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="UTR / cheque no." /></Field>
          )}
        </div>
        {mode === 'debit' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Recipient"><Input value={recipient} onChange={(e) => setRecipient(e.target.value)} /></Field>
            <Field label="Purpose"><Input value={purpose} onChange={(e) => setPurpose(e.target.value)} /></Field>
          </div>
        )}
        {mode === 'add' && <Field label="Reference (optional)"><Input value={reference} onChange={(e) => setReference(e.target.value)} /></Field>}
        <Field label={mode === 'debit' ? 'Note (optional)' : 'Note'}><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <ErrorBox error={error} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant={mode === 'debit' ? 'danger' : 'primary'} loading={busy} disabled={!bankId || !amount || (mode === 'transfer' && !toBankId)} onClick={submit}>
            Record {mode === 'add' ? 'credit' : mode === 'debit' ? 'debit' : 'transfer'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function AddBankModal({ fm, onClose, onDone }: { fm: { id: string; name: string }; onClose: () => void; onDone: () => void }) {
  const [bankName, setBankName] = useState('');
  const [nickname, setNickname] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [ifsc, setIfsc] = useState('');
  const [error, setError] = useState<string | null>(null);
  const COMMON = ['State Bank of India', 'The Mehsana Urban Co-operative Bank', 'Bank of Baroda', 'HDFC Bank', 'ICICI Bank', 'Indian Overseas Bank'];
  return (
    <Modal open onClose={onClose} title={`Add bank account · ${fm.name}`}>
      <div className="space-y-3">
        <Field label="Bank">
          <Input list="bank-names" value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="e.g. State Bank of India" />
          <datalist id="bank-names">{COMMON.map((b) => <option key={b} value={b} />)}</datalist>
        </Field>
        <Field label="Short name shown in lists" hint="e.g. SBI, Mehsana, BoB"><Input value={nickname} onChange={(e) => setNickname(e.target.value)} maxLength={30} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Account number" hint="Only the last 4 digits are stored"><Input inputMode="numeric" value={accountNumber} onChange={(e) => setAccountNumber(e.target.value.replace(/\D/g, ''))} /></Field>
          <Field label="IFSC (optional)"><Input className="uppercase" maxLength={11} value={ifsc} onChange={(e) => setIfsc(e.target.value)} /></Field>
        </div>
        <ErrorBox error={error} />
        <div className="flex justify-end">
          <Button disabled={!bankName || accountNumber.length < 4} onClick={() => api(`/financial-managers/${fm.id}/banks`, { body: { bankName, nickname: nickname || undefined, accountNumber, ifsc } }).then(onDone).catch((e) => setError(e.message))}>Add bank account</Button>
        </div>
      </div>
    </Modal>
  );
}
