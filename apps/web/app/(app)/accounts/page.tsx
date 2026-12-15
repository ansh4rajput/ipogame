'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Plus, Upload } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { PoolSelect } from '@/components/pool-select';
import { useApi, useDebounced } from '@/lib/hooks';
import { fmtDate, num } from '@/lib/format';
import { api, Paged } from '@/lib/api';
import { Button, Card, Empty, ErrorBox, Field, Loading, Modal, Notice, PageHeader, Pagination, SearchBox, Select, Status } from '@/components/ui';

interface Row {
  id: string;
  code: string;
  fullName: string;
  panMasked: string;
  mobile: string;
  status: string;
  verificationStatus: string;
  updatedAt: string;
  demat: { broker: string; clientId: string } | null;
  bankAccounts: { bankName: string; accountMasked: string; upiId: string | null; sharedUpi: { upiId: string; usable: boolean } | null }[];
  assignedManager: { id: string; name: string } | null;
  allotmentCount: number;
  _count: { applications: number; tickets: number };
}

export default function AccountsPage() {
  const { isAdmin } = useAuth();
  const [sharedPoolId, setPool] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [managerId, setManagerId] = useState('');
  const [tickets, setTickets] = useState(false);
  const [upi, setUpi] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [assign, setAssign] = useState(false);
  const [page, setPage] = useState(1);
  const dq = useDebounced(q);
  const { data, error, loading, reload } = useApi<Paged<Row>>('/accounts', { q: dq, status, managerId, sharedPoolId, hasOpenTickets: tickets || undefined, upi, page, pageSize: 50 });
  const users = useApi<{ id: string; name: string; role: string }[]>(isAdmin ? '/users' : null);

  return (
    <div>
      <PageHeader
        title="Individual accounts"
        subtitle={data ? `${num(data.total)} accounts${isAdmin ? '' : ' assigned to you'}` : undefined}
        actions={
          <>
            <Link href="/accounts/import"><Button variant="secondary"><Upload size={14} /> Bulk import</Button></Link>
            <Link href="/accounts/new"><Button><Plus size={14} /> Add account</Button></Link>
          </>
        }
      />
      <Card pad={false}>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <PoolSelect value={sharedPoolId} onChange={v => { setPool(v); setPage(1); setSel(new Set()); }} />
          <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Name, code, mobile, client ID, PAN last 5" />
          <Select className="w-40" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} placeholder="All statuses" options={['ACTIVE', 'FROZEN', 'SUSPENDED', 'CLOSED'].map((s) => ({ value: s, label: s[0] + s.slice(1).toLowerCase() }))} />
          {isAdmin && (
            <Select className="w-48" value={managerId} onChange={(e) => { setManagerId(e.target.value); setPage(1); }} placeholder="All Account Managers" options={(users.data ?? []).filter((u) => u.role === 'ACCOUNT_MANAGER').map((u) => ({ value: u.id, label: u.name }))} />
          )}
          <Select className="w-44" value={upi} onChange={(e) => { setUpi(e.target.value); setPage(1); }} placeholder="Any UPI status" options={[{ value: 'own', label: 'Own UPI ID' }, { value: 'shared', label: 'Shared default UPI' }, { value: 'missing', label: 'No UPI ID' }]} />
          <label className="flex items-center gap-1.5 text-xs text-slate-600">
            <input type="checkbox" checked={tickets} onChange={(e) => { setTickets(e.target.checked); setPage(1); }} /> Has open tickets
          </label>
        </div>
        {isAdmin && sel.size > 0 && (
          <div className="flex items-center gap-3 border-b border-line bg-blue-50 px-3 py-2 text-sm">
            <span>{sel.size} selected</span>
            <Button size="sm" onClick={() => setAssign(true)}>Assign default UPI</Button>
            <button className="text-xs text-muted" onClick={() => setSel(new Set())}>Clear</button>
          </div>
        )}
        <ErrorBox error={error} />
        {loading && !data ? (
          <Loading />
        ) : !data?.items.length ? (
          <Empty text="No accounts match these filters." />
        ) : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  {isAdmin && <th><input type="checkbox" aria-label="Select page" checked={data.items.length > 0 && data.items.every((r) => sel.has(r.id))} onChange={(e) => { const n = new Set(sel); for (const r of data.items) { if (e.target.checked) n.add(r.id); else n.delete(r.id); } setSel(n); }} /></th>}
                  <th>Account</th>
                  <th>Client ID</th>
                  <th>PAN</th>
                  <th>Bank</th>
                  <th>Holder UPI</th><th>Shared pool UPI</th>
                  <th>Mobile</th>
                  {isAdmin && <th>Manager</th>}
                  <th>Status</th>
                  <th className="num">Apps</th>
                  <th className="num">Allotted</th>
                  <th className="num">Tickets</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((r) => (
                  <tr key={r.id}>
                    {isAdmin && <td><input type="checkbox" aria-label={`Select ${r.fullName}`} checked={sel.has(r.id)} onChange={() => { const n = new Set(sel); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); setSel(n); }} /></td>}
                    <td>
                      <Link href={`/accounts/${r.id}`} className="font-medium text-primary">{r.fullName}</Link>
                      <div className="text-[11px] text-muted">{r.code}</div>
                    </td>
                    <td>{r.demat?.clientId}<div className="text-[11px] text-muted">{r.demat?.broker}</div></td>
                    <td className="font-mono text-xs">{r.panMasked}</td>
                    <td>{r.bankAccounts[0]?.bankName}<div className="text-[11px] text-muted">{r.bankAccounts[0]?.accountMasked}</div></td>
                    <td className="text-xs">{r.bankAccounts[0]?.upiId ?? "—"}</td><td className="font-mono text-xs">{r.bankAccounts[0]?.sharedUpi?.upiId ?? "—"}</td>
                    <td>{r.mobile}</td>
                    {isAdmin && <td>{r.assignedManager?.name ?? <span className="text-alert">Unassigned</span>}</td>}
                    <td className="space-x-1"><Status value={r.status} />{r.verificationStatus !== 'VERIFIED' && <Status value={r.verificationStatus} text="KYC pending" />}</td>
                    <td className="num">{r._count.applications}</td>
                    <td className="num">{r.allotmentCount}</td>
                    <td className="num">{r._count.tickets ? <span className="font-semibold text-alert">{r._count.tickets}</span> : 0}</td>
                    <td className="whitespace-nowrap text-xs text-muted">{fmtDate(r.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
      {assign && <AssignUpi ids={[...sel]} onClose={() => setAssign(false)} onDone={() => { setAssign(false); setSel(new Set()); reload(); }} />}
    </div>
  );
}

function AssignUpi({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const { data } = useApi<{ items: { id: string; upiId: string; label: string | null; isActive: boolean; approvalStatus: string }[] }>('/default-upis');
  const [choice, setChoice] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function go() {
    try {
      if (choice === 'remove') {
        const r = await api<{ unassigned: number }>('/default-upis/unassign', { body: { investorIds: ids } });
        setResult(`Removed the shared default from ${r.unassigned} account(s).`);
      } else {
        const r = await api<{ assigned: number; skippedWithOwnUpi: number }>(`/default-upis/${choice}/assign`, { body: { investorIds: ids } });
        setResult(`Assigned to ${r.assigned} account(s).${r.skippedWithOwnUpi ? ` ${r.skippedWithOwnUpi} already have their own UPI ID and were left unchanged.` : ''}`);
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Modal open onClose={result ? onDone : onClose} title={`Default UPI for ${ids.length} account(s)`}>
      {result ? (
        <div className="space-y-3"><Notice tone="ok">{result}</Notice><div className="flex justify-end"><Button onClick={onDone}>Done</Button></div></div>
      ) : (
        <div className="space-y-3">
          <Field label="Shared default UPI ID">
            <Select value={choice} onChange={(e) => setChoice(e.target.value)} placeholder="Choose…" options={[...(data?.items ?? []).filter((d) => d.isActive && d.approvalStatus === 'APPROVED').map((d) => ({ value: d.id, label: `${d.upiId}${d.label ? ` (${d.label})` : ''}` })), { value: 'remove', label: 'Remove shared default' }]} />
          </Field>

          <Notice>The selected accounts will share this pool. Each holder keeps their own UPI ID.</Notice>
          <ErrorBox error={error} />
          <div className="flex justify-end"><Button disabled={!choice} onClick={go}>Apply</Button></div>
        </div>
      )}
    </Modal>
  );
}
