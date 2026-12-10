'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { Button, ErrorBox, Field, Input, Modal } from './ui';

export function IpoForm({ onClose, onDone, initial, id }: { onClose: () => void; onDone: () => void; initial?: Record<string, string>; id?: string }) {
  const [f, setF] = useState<Record<string, string>>(initial ?? { name: '', sector: '', priceBandLow: '', priceBandHigh: '', lotSize: '', issueSizeCrore: '', openDate: '', closeDate: '', allotmentDate: '', listingDate: '', registrar: '', leadManagers: '', isin: '', listingPrice: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const s = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  async function save() {
    setBusy(true);
    setError(null);
    try {
      const body = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ''));
      await api(id ? `/ipos/${id}` : '/ipos', { method: id ? 'PATCH' : 'POST', body });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const fields: [string, string, string?][] = [
    ['name', 'Company name'], ['sector', 'Sector'], ['priceBandLow', 'Price band low (₹)'], ['priceBandHigh', 'Price band high (₹)'], ['lotSize', 'Lot size (shares)'], ['issueSizeCrore', 'Issue size (₹ Cr)'],
    ['openDate', 'Open date', 'date'], ['closeDate', 'Close date', 'date'], ['allotmentDate', 'Allotment date', 'date'], ['listingDate', 'Listing date', 'date'], ['registrar', 'Registrar'], ['leadManagers', 'Lead managers'], ['isin', 'ISIN'], ['listingPrice', 'Listing price (₹)'],
  ];
  return (
    <Modal open onClose={onClose} title={id ? 'Edit IPO' : 'Add IPO'} wide>
      <div className="grid gap-3 sm:grid-cols-2">
        {fields.map(([k, l, t]) => <Field key={k} label={l}><Input type={t ?? 'text'} value={f[k] ?? ''} onChange={s(k)} /></Field>)}
      </div>
      <div className="mt-3"><ErrorBox error={error} /></div>
      <div className="mt-4 flex justify-end"><Button onClick={save} loading={busy}>Save</Button></div>
    </Modal>
  );
}
