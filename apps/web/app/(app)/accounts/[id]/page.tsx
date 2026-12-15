'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { AlertTriangle, Pencil, Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useApi } from '@/lib/hooks';
import { formatINR, fmtDate, label } from '@/lib/format';
import { Button, Card, Empty, ErrorBox, Field, Input, KV, Loading, Modal, PageHeader, Select, Status, Tabs, Textarea } from '@/components/ui';

interface Account {
  id: string; code: string; fullName: string; panMasked: string; mobile: string; email: string | null; address: string | null; dateOfBirth: string | null;
  status: string; verificationStatus: string; consentScope: string | null; consentDate: string | null; createdAt: string; updatedAt: string;
  demat: { broker: string; clientId: string; boIdMasked: string | null; status: string } | null;
  bankAccounts: { id: string; bankName: string; accountMasked: string; ifsc: string; upiId: string | null; isPrimary: boolean; sharedUpi: { usable: boolean; id: string; upiId: string; label: string | null } | null }[];
  assignedManager: { id: string; name: string } | null;
  tickets: { id: string; code: string; title: string; priority: string; status: string; category: string }[];
}

export default function AccountDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { user, isAdmin } = useAuth();
  const [tab, setTab] = useState('overview');
  const [edit, setEdit] = useState(false);
  const acc = useApi<Account>(`/accounts/${id}`);
  const banks = useApi<{ items: { id: string; position: { ledgerBalance: number; confirmedBlock: number; pendingBlock: number; available: number } }[] }>(user?.canViewFinance ? '/finance/banks' : null, { investorId: id });
  const [onlyAllotted, setOnlyAllotted] = useState(false);
  const apps = useApi<{ id: string; code: string; ipo: { name: string }; amountPaise: number; bidStatus: string; mandateStatus: string; allotmentStatus: string; allotment: { allottedQty: number } | null; createdAt: string }[]>(tab === 'applications' ? `/accounts/${id}/applications` : null);
  const holdings = useApi<{ id: string; symbol: string; quantity: number; avgCostPaise: number; verifiedAt: string }[]>(tab === 'holdings' ? `/accounts/${id}/holdings` : null);
  const notes = useApi<{ id: string; body: string; isAdminOnly: boolean; createdAt: string; author: { name: string } }[]>(tab === 'notes' ? `/accounts/${id}/notes` : null);
  const activity = useApi<{ id: string; action: string; createdAt: string; actor: { name: string } | null; after: unknown }[]>(tab === 'activity' ? `/accounts/${id}/activity` : null);

  if (acc.loading && !acc.data) return <Loading />;
  if (acc.error) return <ErrorBox error={acc.error} />;
  const a = acc.data!;
  const pos = new Map((banks.data?.items ?? []).map((b) => [b.id, b.position]));

  return (
    <div className="space-y-4">
      <PageHeader
        back="/accounts"
        title={<span className="flex items-center gap-2">{a.fullName} <Status value={a.status} /></span>}
        subtitle={`${a.code} · ${a.demat?.broker ?? ''} ${a.demat?.clientId ?? ''} · ${a.assignedManager ? `Managed by ${a.assignedManager.name}` : 'Unassigned'}`}
        actions={
          <>
            <Link href={`/tickets?new=1&investorId=${a.id}`}><Button variant="secondary"><Plus size={14} /> Raise ticket</Button></Link>
            <Link href={`/bids/prepare?investorId=${a.id}`}><Button variant="secondary">Prepare application</Button></Link>
            <Button onClick={() => setEdit(true)}><Pencil size={14} /> Edit</Button>
          </>
        }
      />

      {a.tickets.length > 0 && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3">
          <div className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-red-700"><AlertTriangle size={15} /> {a.tickets.length} unresolved ticket{a.tickets.length > 1 ? 's' : ''}</div>
          <ul className="space-y-0.5 text-sm">
            {a.tickets.map((t) => (
              <li key={t.id}><Link href={`/tickets/${t.id}`} className="text-red-800 hover:underline">{t.code} · {t.title}</Link> <span className="text-xs text-red-600">— {label(t.priority)} priority · {label(t.status)}</span></li>
            ))}
          </ul>
        </div>
      )}

      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'overview', label: 'Overview' }, { value: 'applications', label: 'IPO applications' }, { value: 'holdings', label: 'Holdings' }, { value: 'notes', label: 'Notes' }, { value: 'activity', label: 'Activity history' }]} />

      {tab === 'overview' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Personal details">
            <KV items={[['Name', a.fullName], ['PAN (masked)', <span key="p" className="font-mono">{a.panMasked}</span>], ['Mobile', a.mobile], ['Email', a.email], ['Date of birth', fmtDate(a.dateOfBirth)], ['Address', a.address], ['KYC', <Status key="k" value={a.verificationStatus} />], ['Created', fmtDate(a.createdAt)]]} />
          </Card>
          <Card title="Demat and authorisation">
            <KV items={[['Broker', a.demat?.broker], ['Client ID', a.demat?.clientId], ['BO ID', a.demat?.boIdMasked], ['Demat status', <Status key="d" value={a.demat?.status} />], ['Authorisation', a.consentScope ?? <span className="text-alert">Not recorded</span>], ['Recorded on', fmtDate(a.consentDate)]]} />
            <p className="mt-3 text-[11px] text-muted">Broker sign-in happens on Angel One&apos;s own site by the account holder. This system never stores broker passwords, PINs or OTPs.</p>
          </Card>
          <Card title="Bank accounts (held by this investor)" className="lg:col-span-2" pad={false}>
            <table className="tbl">
              <thead><tr><th>Bank</th><th>Account</th><th>IFSC</th><th>Holder UPI</th><th>Shared pool UPI</th>{user?.canViewFinance && <><th className="num">Ledger</th><th className="num">Blocked</th><th className="num">Available</th></>}</tr></thead>
              <tbody>
                {a.bankAccounts.map((b) => {
                  const p = pos.get(b.id);
                  return (
                    <tr key={b.id}>
                      <td>{b.bankName} {b.isPrimary && <Status value="ACTIVE" text="Primary" />}</td>
                      <td>{b.accountMasked}</td>
                      <td>{b.ifsc}</td>
                    <td className="text-xs">{b?.upiId ?? "—"}</td><td className="font-mono text-xs">{b?.sharedUpi?.upiId ?? "—"}</td>
                      {user?.canViewFinance && <><td className="num">{p ? formatINR(p.ledgerBalance) : '…'}</td><td className="num">{p ? formatINR(p.confirmedBlock) : '…'}</td><td className="num font-medium">{p ? formatINR(p.available) : '…'}</td></>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {tab === 'applications' && (
        <Card pad={false} actions={<label className="text-sm"><input type="checkbox" checked={onlyAllotted} onChange={e => setOnlyAllotted(e.target.checked)} /> Allotted applications only</label>}>
          {!apps.data ? <Loading /> : !apps.data.filter(x => !onlyAllotted || (x.allotment?.allottedQty ?? 0) > 0).length ? <Empty text="No matching IPO applications." /> : (
            <table className="tbl">
              <thead><tr><th>Application</th><th>IPO</th><th className="num">Amount</th><th>Bid</th><th>Mandate</th><th>Allotment</th><th className="num">Shares</th><th>Date</th></tr></thead>
              <tbody>{apps.data.filter(x => !onlyAllotted || (x.allotment?.allottedQty ?? 0) > 0).map((x) => (
                <tr key={x.id}><td><Link className="text-primary" href={`/bids/${x.id}`}>{x.code}</Link></td><td>{x.ipo.name}</td><td className="num">{formatINR(x.amountPaise)}</td><td><Status value={x.bidStatus} /></td><td><Status value={x.mandateStatus} /></td><td><Status value={x.allotmentStatus} /></td><td className="num">{x.allotment?.allottedQty ?? '—'}</td><td>{fmtDate(x.createdAt)}</td></tr>
              ))}</tbody>
            </table>
          )}
        </Card>
      )}

      {tab === 'holdings' && (
        <Card pad={false}>
          {!holdings.data ? <Loading /> : !holdings.data.length ? <Empty text="No verified holdings." /> : (
            <table className="tbl">
              <thead><tr><th>Security</th><th className="num">Quantity</th><th className="num">Avg cost</th><th>Verified</th></tr></thead>
              <tbody>{holdings.data.map((h) => <tr key={h.id}><td>{h.symbol}</td><td className="num">{h.quantity}</td><td className="num">{formatINR(h.avgCostPaise)}</td><td>{fmtDate(h.verifiedAt)}</td></tr>)}</tbody>
            </table>
          )}
        </Card>
      )}

      {tab === 'notes' && <Notes id={id} isAdmin={isAdmin} notes={notes} />}

      {tab === 'activity' && (
        <Card>
          {!activity.data ? <Loading /> : !activity.data.length ? <Empty text="No recorded activity." /> : (
            <ol className="space-y-3 border-l border-line pl-4">
              {activity.data.map((e) => (
                <li key={e.id} className="text-sm">
                  <div className="font-medium">{label(e.action.replace('.', '_'))}</div>
                  <div className="text-xs text-muted">{e.actor?.name ?? 'System'} · {fmtDate(e.createdAt, true)}</div>
                </li>
              ))}
            </ol>
          )}
        </Card>
      )}

      {edit && <EditModal a={a} isAdmin={isAdmin} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); acc.reload(); }} />}
    </div>
  );
}

function Notes({ id, isAdmin, notes }: { id: string; isAdmin: boolean; notes: ReturnType<typeof useApi<{ id: string; body: string; isAdminOnly: boolean; createdAt: string; author: { name: string } }[]>> }) {
  const [body, setBody] = useState('');
  const [adminOnly, setAdminOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  async function add() {
    setBusy(true);
    try {
      await api(`/accounts/${id}/notes`, { body: { body, isAdminOnly: adminOnly } });
      setBody('');
      notes.reload();
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <div className="mb-4 space-y-2">
        <Textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Add an internal note about this account…" />
        <div className="flex items-center gap-3">
          <Button size="sm" onClick={add} loading={busy} disabled={!body.trim()}>Add note</Button>
          {isAdmin && <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={adminOnly} onChange={(e) => setAdminOnly(e.target.checked)} /> Visible to Super Admin only</label>}
        </div>
      </div>
      {!notes.data ? <Loading /> : !notes.data.length ? <Empty text="No notes yet." /> : (
        <ul className="divide-y divide-line">
          {notes.data.map((n) => (
            <li key={n.id} className="py-2.5 text-sm">
              <p className="whitespace-pre-wrap">{n.body}</p>
              <div className="mt-1 text-xs text-muted">{n.author.name} · {fmtDate(n.createdAt, true)} {n.isAdminOnly && '· Admin only'}</div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function EditModal({ a, isAdmin, onClose, onSaved }: { a: Account; isAdmin: boolean; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ fullName: a.fullName, mobile: a.mobile, email: a.email ?? '', address: a.address ?? '', status: a.status, verificationStatus: a.verificationStatus, consentScope: a.consentScope ?? '', assignedManagerId: a.assignedManager?.id ?? '', upiId: a.bankAccounts.find((b) => b.isPrimary)?.upiId ?? '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const users = useApi<{ id: string; name: string; status: string }[]>(isAdmin ? '/users' : null);
  const primary = a.bankAccounts.find((b) => b.isPrimary);
  const [sharedId, setSharedId] = useState(primary?.sharedUpi?.id ?? '');
  const defaults = useApi<{ items: { id: string; upiId: string; isActive: boolean; approvalStatus: string }[] }>(isAdmin ? '/default-upis' : null);
  async function save() {
    setBusy(true);
    setError(null);
    try {
      const { upiId, assignedManagerId, ...rest } = f;
      await api(`/accounts/${a.id}`, {
        method: 'PATCH',
        body: {
          ...rest,
          email: rest.email || null,
          address: rest.address || null,
          consentScope: rest.consentScope || null,
          ...(isAdmin ? { assignedManagerId: assignedManagerId || null } : {}),
          ...(primary ? { bank: { id: primary.id, upiId: upiId || null } } : {}),
        },
      });
      if (isAdmin && primary && sharedId !== (primary.sharedUpi?.id ?? '')) {
        if (sharedId) await api(`/default-upis/${sharedId}/assign`, { body: { investorIds: [a.id] } });
        else await api('/default-upis/unassign', { body: { investorIds: [a.id] } });
      }
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const s = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open onClose={onClose} title={`Edit ${a.code}`} wide>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Full name"><Input value={f.fullName} onChange={s('fullName')} /></Field>
        <Field label="Mobile"><Input value={f.mobile} onChange={s('mobile')} /></Field>
        <Field label="Email"><Input value={f.email} onChange={s('email')} /></Field>
        <Field label="Address"><Input value={f.address} onChange={s('address')} /></Field>
        <Field label="Account status"><Select value={f.status} onChange={s('status')} options={['ACTIVE', 'FROZEN', 'SUSPENDED', 'CLOSED'].map((x) => ({ value: x, label: label(x) }))} /></Field>
        <Field label="KYC verification"><Select value={f.verificationStatus} onChange={s('verificationStatus')} options={['PENDING', 'VERIFIED', 'REJECTED'].map((x) => ({ value: x, label: label(x) }))} /></Field>
        <Field label="Holder's own UPI ID"><Input value={f.upiId} onChange={s('upiId')} /></Field>
        {isAdmin && (
          <Field label="Shared pool UPI"><Select value={sharedId} onChange={(e) => setSharedId(e.target.value)} placeholder="None" options={(defaults.data?.items ?? []).filter((d) => d.isActive && d.approvalStatus === 'APPROVED').map((d) => ({ value: d.id, label: d.upiId }))} /></Field>
        )}
        {isAdmin && <Field label="Account Manager"><Select value={f.assignedManagerId} onChange={s('assignedManagerId')} placeholder="Unassigned" options={(users.data ?? []).filter((u) => u.status === 'ACTIVE').map((u) => ({ value: u.id, label: u.name }))} /></Field>}
        <div className="sm:col-span-2"><Field label="Authorisation scope"><Textarea rows={2} value={f.consentScope} onChange={s('consentScope')} /></Field></div>
      </div>
      <div className="mt-3"><ErrorBox error={error} /></div>
      <div className="mt-4 flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy}>Save changes</Button></div>
    </Modal>
  );
}
