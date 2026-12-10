'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useApi } from '@/lib/hooks';
import { Button, Card, ErrorBox, Field, Input, Notice, PageHeader, Select, Textarea } from '@/components/ui';

const EMPTY = {
  fullName: '', pan: '', mobile: '', email: '', dateOfBirth: '', address: '',
  broker: 'Angel One', clientId: '', bankName: '', accountNumber: '', ifsc: '', upiId: '',
  financialManagerId: '', assignedManagerId: '', consentScope: 'Account holder authorises preparation and tracking of own IPO applications',
};

export default function NewAccountPage() {
  const router = useRouter();
  const { isAdmin, user } = useAuth();
  const [f, setF] = useState(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const users = useApi<{ id: string; name: string; status: string }[]>(isAdmin ? '/users' : null);
  const fms = useApi<{ items: { id: string; name: string }[] }>(user?.canViewFinance ? '/financial-managers' : null);
  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setError(null);
    try {
      const body = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ''));
      const inv = await api<{ id: string }>('/accounts', { body });
      router.push(`/accounts/${inv.id}`);
    } catch (err) {
      const ae = err as ApiError;
      const fe: Record<string, string> = {};
      for (const x of (ae.errors ?? []) as { field?: string; message?: string }[]) if (typeof x === 'object' && x.field) fe[x.field] = x.message ?? 'Invalid';
      setErrors(fe);
      setError(Object.keys(fe).length ? 'Please fix the highlighted fields.' : ae.errors?.length ? (ae.errors as string[]).join('; ') : ae.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="max-w-4xl space-y-4">
      <PageHeader title="Add individual account" back="/accounts" />
      <Notice>The full PAN and bank account number are used only to check for duplicates. The system stores a masked version (e.g. XXXXX1234F) and a one-way hash.</Notice>
      <Card title="Personal details">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Full name *" error={errors.fullName}><Input value={f.fullName} onChange={set('fullName')} required /></Field>
          <Field label="PAN *" error={errors.pan}><Input value={f.pan} onChange={set('pan')} className="uppercase" maxLength={10} required /></Field>
          <Field label="Mobile *" error={errors.mobile}><Input value={f.mobile} onChange={set('mobile')} inputMode="numeric" maxLength={10} required /></Field>
          <Field label="Email" error={errors.email}><Input type="email" value={f.email} onChange={set('email')} /></Field>
          <Field label="Date of birth" error={errors.dateOfBirth}><Input type="date" value={f.dateOfBirth} onChange={set('dateOfBirth')} /></Field>
          <Field label="Address" error={errors.address}><Input value={f.address} onChange={set('address')} /></Field>
        </div>
      </Card>
      <Card title="Demat account">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Broker"><Select value={f.broker} onChange={set('broker')} options={[{ value: 'Angel One', label: 'Angel One' }]} /></Field>
          <Field label="Client ID *" error={errors.clientId}><Input value={f.clientId} onChange={set('clientId')} required /></Field>
        </div>
      </Card>
      <Card title="Account holder's own bank account">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Bank name *" error={errors.bankName}><Input value={f.bankName} onChange={set('bankName')} required /></Field>
          <Field label="Account number *" error={errors.accountNumber}><Input value={f.accountNumber} onChange={set('accountNumber')} inputMode="numeric" required /></Field>
          <Field label="IFSC *" error={errors.ifsc}><Input value={f.ifsc} onChange={set('ifsc')} className="uppercase" maxLength={11} required /></Field>
          <Field label="UPI ID (holder's own)" error={errors.upiId} hint="Needed for IPO applications"><Input value={f.upiId} onChange={set('upiId')} /></Field>
          {fms.data && (
            <Field label="Financial Manager"><Select value={f.financialManagerId} onChange={set('financialManagerId')} placeholder="None" options={fms.data.items.map((x) => ({ value: x.id, label: x.name }))} /></Field>
          )}
        </div>
      </Card>
      <Card title="Management and authorisation">
        <div className="grid gap-3 sm:grid-cols-2">
          {isAdmin && (
            <Field label="Assigned Account Manager"><Select value={f.assignedManagerId} onChange={set('assignedManagerId')} placeholder="Unassigned" options={(users.data ?? []).filter((u) => u.status === 'ACTIVE').map((u) => ({ value: u.id, label: u.name }))} /></Field>
          )}
          <div className="sm:col-span-2">
            <Field label="Authorisation scope" hint="What the account holder has authorised. Leave blank if not yet recorded; applications will be held until it is."><Textarea rows={2} value={f.consentScope} onChange={set('consentScope')} /></Field>
          </div>
        </div>
      </Card>
      <ErrorBox error={error} />
      <div className="flex gap-2">
        <Button type="submit" loading={busy}>Save account</Button>
        <Button type="button" variant="secondary" onClick={() => router.back()}>Cancel</Button>
      </div>
    </form>
  );
}
