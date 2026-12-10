'use client';

import { Fragment, useState } from 'react';
import { Paged } from '@/lib/api';
import { useApi, useDebounced } from '@/lib/hooks';
import { fmtDate } from '@/lib/format';
import { Card, Empty, ErrorBox, Loading, PageHeader, Pagination, SearchBox, Select } from '@/components/ui';

interface E { id: string; action: string; entityType: string; entityId: string | null; before: unknown; after: unknown; ip: string | null; createdAt: string; actor: { name: string; email: string } | null }

export default function AuditPage() {
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const da = useDebounced(action);
  const { data, error, loading } = useApi<Paged<E>>('/audit-events', { action: da, entityType, page, pageSize: 50 });
  return (
    <div>
      <PageHeader title="Audit logs" subtitle="Append-only record of employee activity. Passwords, OTPs, tokens and full identity numbers are never stored." />
      <Card pad={false}>
        <div className="flex flex-wrap gap-2 border-b border-line p-3">
          <SearchBox value={action} onChange={(v) => { setAction(v); setPage(1); }} placeholder="Action contains… (e.g. ledger, login)" />
          <Select className="w-48" value={entityType} onChange={(e) => { setEntityType(e.target.value); setPage(1); }} placeholder="Any record type" options={['User', 'Investor', 'BankAccount', 'LedgerTransaction', 'IpoApplication', 'IpoIssue', 'Ticket', 'FinancialManager', 'Report', 'ImportRun'].map((v) => ({ value: v, label: v }))} />
        </div>
        <ErrorBox error={error} />
        {loading && !data ? <Loading /> : !data?.items.length ? <Empty /> : (
          <table className="tbl">
            <thead><tr><th>Time</th><th>Employee</th><th>Action</th><th>Record</th><th>IP</th><th></th></tr></thead>
            <tbody>{data.items.map((e) => (
              <Fragment key={e.id}>
                <tr>
                  <td className="whitespace-nowrap text-xs">{fmtDate(e.createdAt, true)}</td>
                  <td className="text-xs">{e.actor?.name ?? 'System / unknown'}</td>
                  <td className="font-mono text-xs">{e.action}</td>
                  <td className="text-xs">{e.entityType}<div className="font-mono text-[10px] text-muted">{e.entityId}</div></td>
                  <td className="text-xs">{e.ip ?? '—'}</td>
                  <td>{(e.before || e.after) ? <button className="text-xs text-primary" onClick={() => setOpen(open === e.id ? null : e.id)}>{open === e.id ? 'Hide' : 'Changes'}</button> : null}</td>
                </tr>
                {open === e.id && (
                  <tr><td colSpan={6} className="bg-slate-50">
                    <div className="grid gap-2 md:grid-cols-2">
                      <pre className="max-h-64 overflow-auto rounded bg-white p-2 text-[11px]">{JSON.stringify(e.before, null, 2) ?? '—'}</pre>
                      <pre className="max-h-64 overflow-auto rounded bg-white p-2 text-[11px]">{JSON.stringify(e.after, null, 2) ?? '—'}</pre>
                    </div>
                  </td></tr>
                )}
              </Fragment>
            ))}</tbody>
          </table>
        )}
        {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
    </div>
  );
}
