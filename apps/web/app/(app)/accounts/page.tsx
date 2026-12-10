'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Plus, Upload } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useApi, useDebounced } from '@/lib/hooks';
import { fmtDate, num } from '@/lib/format';
import { Paged } from '@/lib/api';
import { Button, Card, Empty, ErrorBox, Loading, PageHeader, Pagination, SearchBox, Select, Status } from '@/components/ui';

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
  bankAccounts: { bankName: string; accountMasked: string; upiId: string | null }[];
  assignedManager: { id: string; name: string } | null;
  allotmentCount: number;
  _count: { applications: number; tickets: number };
}

export default function AccountsPage() {
  const { isAdmin } = useAuth();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [managerId, setManagerId] = useState('');
  const [tickets, setTickets] = useState(false);
  const [page, setPage] = useState(1);
  const dq = useDebounced(q);
  const { data, error, loading } = useApi<Paged<Row>>('/accounts', { q: dq, status, managerId, hasOpenTickets: tickets || undefined, page, pageSize: 50 });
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
          <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Name, code, mobile, client ID, PAN last 5" />
          <Select className="w-40" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} placeholder="All statuses" options={['ACTIVE', 'FROZEN', 'SUSPENDED', 'CLOSED'].map((s) => ({ value: s, label: s[0] + s.slice(1).toLowerCase() }))} />
          {isAdmin && (
            <Select className="w-48" value={managerId} onChange={(e) => { setManagerId(e.target.value); setPage(1); }} placeholder="All Account Managers" options={(users.data ?? []).filter((u) => u.role === 'ACCOUNT_MANAGER').map((u) => ({ value: u.id, label: u.name }))} />
          )}
          <label className="flex items-center gap-1.5 text-xs text-slate-600">
            <input type="checkbox" checked={tickets} onChange={(e) => { setTickets(e.target.checked); setPage(1); }} /> Has open tickets
          </label>
        </div>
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
                  <th>Account</th>
                  <th>Client ID</th>
                  <th>PAN</th>
                  <th>Bank</th>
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
                    <td>
                      <Link href={`/accounts/${r.id}`} className="font-medium text-primary">{r.fullName}</Link>
                      <div className="text-[11px] text-muted">{r.code}</div>
                    </td>
                    <td>{r.demat?.clientId}<div className="text-[11px] text-muted">{r.demat?.broker}</div></td>
                    <td className="font-mono text-xs">{r.panMasked}</td>
                    <td>{r.bankAccounts[0]?.bankName}<div className="text-[11px] text-muted">{r.bankAccounts[0]?.accountMasked}</div></td>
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
    </div>
  );
}
