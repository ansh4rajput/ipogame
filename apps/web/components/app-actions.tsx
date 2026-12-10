'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { Button, ErrorBox, Field, Input, Modal, Notice, Textarea } from './ui';

export interface AppLite {
  id: string;
  code: string;
  bidStatus: string;
  mandateStatus: string;
  allotmentStatus: string;
  quantity: number;
  externalRef?: string | null;
  fundBlock?: { status: string } | null;
  allotment?: { allottedQty: number; creditedQty: number; status: string } | null;
}

interface Action {
  key: string;
  label: string;
  kind?: 'BID' | 'MANDATE';
  to?: string;
  needsRef?: boolean;
  tone?: 'danger' | 'secondary';
  special?: 'allot' | 'debit' | 'release' | 'credit';
}

/** Next valid steps for an application, mirroring the server's state machine. */
export function nextActions(a: AppLite, canEnterFinance: boolean): Action[] {
  const out: Action[] = [];
  const b = a.bidStatus;
  const m = a.mandateStatus;
  if (b === 'PREPARED') out.push({ key: 'sub', label: 'Mark submitted on IPO Premium', kind: 'BID', to: 'SUBMITTED', needsRef: true });
  if (b === 'SUBMITTED' || b === 'EXTERNAL_UNKNOWN') {
    out.push({ key: 'acc', label: 'Bid accepted', kind: 'BID', to: 'ACCEPTED' });
    out.push({ key: 'rej', label: 'Bid rejected', kind: 'BID', to: 'REJECTED', tone: 'danger' });
  }
  if (b === 'SUBMITTED') out.push({ key: 'unk', label: 'Status unknown', kind: 'BID', to: 'EXTERNAL_UNKNOWN', tone: 'secondary' });
  if (['SUBMITTED', 'ACCEPTED', 'PREPARED'].includes(b) && (m === 'NOT_REQUESTED' || m === 'FAILED')) out.push({ key: 'mreq', label: 'Mandate requested', kind: 'MANDATE', to: 'PENDING_APPROVAL' });
  if (m === 'PENDING_APPROVAL') out.push({ key: 'mapp', label: 'Holder approved mandate', kind: 'MANDATE', to: 'APPROVED', tone: 'secondary' });
  if (m === 'PENDING_APPROVAL' || m === 'APPROVED') {
    out.push({ key: 'mblk', label: 'Bank block confirmed', kind: 'MANDATE', to: 'BLOCK_CONFIRMED' });
    out.push({ key: 'mfail', label: 'Mandate failed', kind: 'MANDATE', to: 'FAILED', tone: 'danger' });
  }
  if (m === 'BLOCK_CONFIRMED' && a.allotmentStatus === 'AWAITING_RESULT' && (b === 'ACCEPTED' || b === 'SUBMITTED')) out.push({ key: 'allot', label: 'Record allotment result', special: 'allot' });
  if ((a.allotmentStatus === 'ALLOTTED' || a.allotmentStatus === 'PARTIALLY_ALLOTTED') && canEnterFinance) out.push({ key: 'debit', label: 'Confirm bank debited allotment', special: 'debit' });
  if (m === 'RELEASE_EXPECTED') out.push({ key: 'rel', label: 'Bank confirmed unblock', special: 'release' });
  if (a.allotment && a.allotment.allottedQty > 0 && a.allotment.creditedQty < a.allotment.allottedQty) out.push({ key: 'cred', label: 'Shares credited to demat', special: 'credit', tone: 'secondary' });
  if (['DRAFT', 'PREPARED', 'SUBMITTED'].includes(b) && a.allotmentStatus === 'AWAITING_RESULT') out.push({ key: 'can', label: 'Cancel application', kind: 'BID', to: 'CANCELLED', tone: 'secondary' });
  return out;
}

export function ActionModal({ app, action, onClose, onDone }: { app: AppLite; action: Action; onClose: () => void; onDone: () => void }) {
  const [ref, setRef] = useState(app.externalRef ?? '');
  const [note, setNote] = useState('');
  const [qty, setQty] = useState(action.special === 'credit' ? String(app.allotment?.allottedQty ?? 0) : '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    setError(null);
    try {
      if (action.special === 'allot') await api('/allotments', { body: { applicationId: app.id, allottedQty: Number(qty) } });
      else if (action.special === 'debit') await api(`/allotments/${app.id}/confirm-debit`, { body: { reference: ref || undefined } });
      else if (action.special === 'release') await api(`/allotments/${app.id}/confirm-release`, { body: {} });
      else if (action.special === 'credit') await api(`/allotments/${app.id}/confirm-credit`, { body: { creditedQty: Number(qty) } });
      else await api(`/applications/${app.id}/status-events`, { body: { kind: action.kind, toStatus: action.to, externalRef: ref || undefined, note: note || undefined } });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={`${app.code}: ${action.label}`}>
      <div className="space-y-3">
        {action.special === 'allot' && <Field label={`Shares allotted (0 – ${app.quantity})`} hint="Enter 0 for no allotment; the blocked amount is then marked for release."><Input inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>}
        {action.special === 'credit' && <Field label="Shares credited to the holder's demat"><Input inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>}
        {action.special === 'debit' && <Notice>This posts the allotment cost as a debit on the holder&apos;s bank ledger and releases the rest of the block. It can only happen once.</Notice>}
        {(action.needsRef || action.special === 'debit') && <Field label="External reference" hint="IPO Premium / bank reference"><Input value={ref} onChange={(e) => setRef(e.target.value)} /></Field>}
        {action.kind && <Field label="Note (optional)"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>}
        <ErrorBox error={error} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant={action.tone === 'danger' ? 'danger' : 'primary'} loading={busy} onClick={go} disabled={(action.special === 'allot' || action.special === 'credit') && qty === ''}>Confirm</Button>
        </div>
      </div>
    </Modal>
  );
}
