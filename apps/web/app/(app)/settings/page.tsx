'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useApi } from '@/lib/hooks';
import { fmtDate } from '@/lib/format';
import { Button, Card, ErrorBox, Field, Input, Notice, PageHeader, Select, Status } from '@/components/ui';

interface Model { id: string; version: number; isActive: boolean; createdAt: string; criteria: { key: string; label: string; weight: number }[] }

export default function SettingsPage() {
  const { user, isAdmin, refresh, signOut } = useAuth();
  const poolAccess = useApi<{enabled: boolean}>('/default-upis/access');
  return (
    <div className="max-w-4xl space-y-4">
      <PageHeader title="Settings" />
      <Security mfaEnabled={!!user?.mfaEnabled} onChange={refresh} signOut={signOut} />
      {(isAdmin || poolAccess.data?.enabled) && <DefaultUpis />}
      {isAdmin && <Scoring />}
      {isAdmin && <Sync />}
    </div>
  );
}

function Security({ mfaEnabled, onChange, signOut }: { mfaEnabled: boolean; onChange: () => void; signOut: () => void }) {
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Card title="Your security">
      <div className="grid gap-6 md:grid-cols-2">
        <div className="space-y-2">
          <div className="text-sm font-medium">Two-factor authentication {mfaEnabled ? <Status value="ACTIVE" text="On" /> : <Status value="PENDING" text="Off" />}</div>
          {!mfaEnabled && !setup && <Button size="sm" onClick={() => api<{ secret: string; otpauthUrl: string }>('/auth/mfa/setup', { body: {} }).then(setSetup)}>Set up MFA</Button>}
          {setup && (
            <div className="space-y-2 text-sm">
              <p>In Google Authenticator, Microsoft Authenticator or similar, add an account using this key:</p>
              <code className="block break-all rounded bg-slate-100 p-2 text-xs">{setup.secret}</code>
              <Field label="Then enter the 6-digit code"><Input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} maxLength={6} /></Field>
              <Button size="sm" onClick={() => api('/auth/mfa/enable', { body: { code } }).then(() => { setSetup(null); setMsg('MFA is now on.'); onChange(); }).catch((e) => setErr(e.message))}>Turn on MFA</Button>
            </div>
          )}
          <Button size="sm" variant="secondary" onClick={() => api('/auth/logout-all', { body: {} }).then(signOut)}>Sign out on all devices</Button>
        </div>
        <div className="space-y-2">
          <div className="text-sm font-medium">Change password</div>
          <Input type="password" placeholder="Current password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />
          <Input type="password" placeholder="New password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
          <Button size="sm" disabled={!cur || !next} onClick={() => api('/auth/change-password', { body: { currentPassword: cur, newPassword: next } }).then(signOut).catch((e) => setErr(e.errors?.map((x: { message: string }) => x.message).join('; ') || e.message))}>Change password</Button>
        </div>
      </div>
      <div className="mt-3 space-y-2">{msg && <Notice tone="ok">{msg}</Notice>}<ErrorBox error={err} /></div>
    </Card>
  );
}

interface DU { approvalStatus: string; financialBankAccount: { id: string; bankName: string; financialManager: { id: string; name: string } } | null; creatorId: string | null; creator: { name: string } | null; id: string; upiId: string; label: string | null; isActive: boolean; assignedCount: number }
function DefaultUpis() {
  const { isAdmin, user } = useAuth();
  const { data, reload } = useApi<{ items: DU[]; max: number }>('/default-upis');
  const managers = useApi<{ items: { id: string; name: string; bankAccounts: { id: string; bankName: string; accountMasked: string }[] }[] }>('/financial-managers/options');
  const [managerId, setManager] = useState('');
  const [bankId, setBank] = useState('');
  const [links, setLinks] = useState<Record<string, string>>({});
  const bankOptions = (managers.data?.items ?? []).flatMap(m => m.bankAccounts.map(b => ({ value: b.id, label: `${m.name} · ${b.bankName} · ${b.accountMasked}` })));
  const [upiId, setUpiId] = useState('');
  const [labelText, setLabelText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const active = data?.items.filter((d) => d.isActive && d.financialBankAccount?.financialManager.id === managerId).length ?? 0;
  return (
    <Card title={`Shared UPI pool`}>
      <p className="mb-3 text-sm text-slate-600">Add up to five active IDs per manager. Admin additions are approved immediately. Manager additions require admin approval. Each ID belongs to one manager bank account.</p>
      <table className="tbl mb-3">
        <thead><tr><th>UPI ID</th><th>Manager / funding bank</th><th>Approval</th><th>Added by</th><th>Label</th><th className="num">Accounts using it</th><th>Status</th><th></th></tr></thead>
        <tbody>{data?.items.map((d) => (
          <tr key={d.id}>
            <td className="font-mono text-xs">{d.upiId}</td>
            <td>{d.financialBankAccount ? `${d.financialBankAccount.financialManager.name} · ${d.financialBankAccount.bankName}` : isAdmin ? <Select value={links[d.id] ?? ''} onChange={e => setLinks({ ...links, [d.id]: e.target.value })} placeholder="Link legacy ID to bank" options={bankOptions} /> : 'Needs bank assignment'}</td>
            <td><Status value={d.approvalStatus} />{isAdmin && d.approvalStatus === 'PENDING' && <div className="flex gap-2"><Button size="sm" disabled={!d.financialBankAccount && !links[d.id]} onClick={() => api(`/default-upis/${d.id}`, { method: 'PATCH', body: { approvalStatus: 'APPROVED', financialBankAccountId: links[d.id] || undefined } }).then(reload).catch(e => setErr(e.message))}>Approve</Button><Button size="sm" disabled={!d.financialBankAccount && !links[d.id]} onClick={() => api(`/default-upis/${d.id}`, { method: 'PATCH', body: { approvalStatus: 'REJECTED', financialBankAccountId: links[d.id] || undefined } }).then(reload).catch(e => setErr(e.message))}>Reject</Button></div>}</td>
            <td>{d.creator?.name ?? 'Legacy pool'}</td><td>{d.label ?? '—'}</td>
            <td className="num">{d.assignedCount}</td>
            <td><Status value={d.isActive ? 'ACTIVE' : 'INACTIVE'} /></td>
            <td className="text-right">{isAdmin && <Button size="sm" variant="ghost" onClick={() => api(`/default-upis/${d.id}`, { method: 'PATCH', body: { isActive: !d.isActive } }).then(reload).catch((e) => setErr(e.message))}>{d.isActive ? 'Deactivate' : 'Activate'}</Button>}</td>
          </tr>
        ))}</tbody>
      </table>
      {active < (data?.max ?? 5) && (
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Financial manager"><Select value={managerId} onChange={e => { setManager(e.target.value); setBank(''); }} placeholder="Choose manager" options={(managers.data?.items ?? []).map(m => ({ value: m.id, label: m.name }))} /></Field>
          <Field label="Funding bank"><Select value={bankId} onChange={e => setBank(e.target.value)} placeholder="Choose bank account" options={(managers.data?.items.find(m => m.id === managerId)?.bankAccounts ?? []).map(b => ({ value: b.id, label: `${b.bankName} · ${b.accountMasked}` }))} /></Field>
          <Field label="UPI ID"><Input className="w-56" value={upiId} onChange={(e) => setUpiId(e.target.value)} placeholder="name@bank" /></Field>
          <Field label="Label (optional)"><Input className="w-48" value={labelText} onChange={(e) => setLabelText(e.target.value)} /></Field>
          <Button size="sm" disabled={!upiId || !bankId} onClick={() => api('/default-upis', { body: { upiId, financialBankAccountId: bankId, label: labelText || undefined } }).then(() => { setUpiId(''); setLabelText(''); setErr(null); reload(); }).catch((e) => setErr(e.message))}>{isAdmin ? "Add approved UPI" : "Submit for approval"}</Button>
        </div>
      )}
      <p className="mt-2 text-[11px] text-muted">To assign one, go to Individual accounts, tick the accounts and choose &quot;Assign default UPI&quot;.</p>
      <div className="mt-2"><ErrorBox error={err} /></div>
    </Card>
  );
}

function Scoring() {
  const { data, reload } = useApi<Model[]>('/admin/scoring-models');
  const active = data?.find((m) => m.isActive);
  const [rows, setRows] = useState<Model['criteria'] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const edit = rows ?? active?.criteria ?? [];
  const total = edit.reduce((s, c) => s + Number(c.weight || 0), 0);
  return (
    <Card title={`IPO research scoring model${active ? ` · v${active.version}` : ''}`}>
      <table className="tbl mb-3">
        <thead><tr><th>Factor</th><th className="num">Weight %</th></tr></thead>
        <tbody>{edit.map((c, i) => (
          <tr key={c.key}><td><Input value={c.label} onChange={(e) => setRows(edit.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} /></td><td className="w-32"><Input inputMode="decimal" value={String(c.weight)} onChange={(e) => setRows(edit.map((x, j) => (j === i ? { ...x, weight: Number(e.target.value) || 0 } : x)))} /></td></tr>
        ))}</tbody>
      </table>
      <div className="flex items-center gap-3">
        <span className={`text-sm ${total === 100 ? 'text-teal' : 'text-alert'}`}>Total {total}%</span>
        <Button size="sm" disabled={!rows || total !== 100} onClick={() => api('/admin/scoring-models', { body: { criteria: rows } }).then(() => { setRows(null); reload(); }).catch((e) => setErr(e.message))}>Save as new version</Button>
      </div>
      <p className="mt-2 text-[11px] text-muted">Saving creates a new version; past scores keep the version they were calculated with. Versions: {data?.map((m) => `v${m.version} (${fmtDate(m.createdAt)})`).join(', ')}</p>
      <ErrorBox error={err} />
    </Card>
  );
}

function Sync() {
  const [r, setR] = useState<string | null>(null);
  return (
    <Card title="IPO status sync">
      <p className="mb-2 text-sm text-slate-600">IPO open/closed statuses are derived from their dates every 15 minutes, and employees are notified when an IPO opens, closes or closes today.</p>
      <Button size="sm" variant="secondary" onClick={() => api<{ checked: number; changed: number }>('/admin/ipo-sync', { body: {} }).then((x) => setR(`Checked ${x.checked}, updated ${x.changed}.`))}>Run now</Button>
      {r && <span className="ml-3 text-sm text-muted">{r}</span>}
    </Card>
  );
}
