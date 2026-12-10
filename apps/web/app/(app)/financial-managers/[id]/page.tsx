'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { useApi, useDebounced } from '@/lib/hooks';
import { formatINR } from '@/lib/format';
import { Card, ErrorBox, Kpi, Loading, PageHeader, Pagination, SearchBox } from '@/components/ui';

interface Pos { ledgerBalance: number; pendingBlock: number; confirmedBlock: number; available: number; projectedAvailable: number }
interface Detail {
  id: string; name: string; phone: string | null; notes: string | null; position: Pos;
  byBankName: { bankName: string; accounts: number; position: Pos }[];
  banks: { items: { id: string; bankName: string; accountMasked: string; ifsc: string; upiId: string | null; investor: { id: string; code: string; fullName: string }; position: Pos }[]; total: number; page: number; pageSize: number };
}

export default function FMDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const dq = useDebounced(q);
  const { data, error, loading } = useApi<Detail>(`/financial-managers/${id}`, { q: dq, page, pageSize: 50 });
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const d = data!;
  return (
    <div className="space-y-4">
      <PageHeader back="/financial-managers" title={d.name} subtitle={[d.phone, d.notes].filter(Boolean).join(' · ')} actions={<Link href={`/finance/transactions?financialManagerId=${id}`} className="text-sm text-primary">View transactions →</Link>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Bank balance" value={formatINR(d.position.ledgerBalance)} />
        <Kpi label="Confirmed blocked" value={formatINR(d.position.confirmedBlock)} tone="primary" />
        <Kpi label="Available" value={formatINR(d.position.available)} tone="teal" />
        <Kpi label="Pending mandates" value={formatINR(d.position.pendingBlock)} />
      </div>
      <Card title="By bank" pad={false}>
        <table className="tbl">
          <thead><tr><th>Bank</th><th className="num">Accounts</th><th className="num">Balance</th><th className="num">Blocked</th><th className="num">Available</th></tr></thead>
          <tbody>{d.byBankName.map((b) => <tr key={b.bankName}><td>{b.bankName}</td><td className="num">{b.accounts}</td><td className="num">{formatINR(b.position.ledgerBalance)}</td><td className="num">{formatINR(b.position.confirmedBlock)}</td><td className="num">{formatINR(b.position.available)}</td></tr>)}</tbody>
        </table>
      </Card>
      <Card title="Individual bank accounts" pad={false} actions={<SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Holder, code or bank" />}>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Holder</th><th>Bank</th><th>Account</th><th>UPI ID</th><th className="num">Balance</th><th className="num">Pending</th><th className="num">Blocked</th><th className="num">Available</th></tr></thead>
            <tbody>
              {d.banks.items.map((b) => (
                <tr key={b.id}>
                  <td><Link className="text-primary" href={`/accounts/${b.investor.id}`}>{b.investor.fullName}</Link><div className="text-[11px] text-muted">{b.investor.code}</div></td>
                  <td>{b.bankName}</td>
                  <td>{b.accountMasked}</td>
                  <td className="text-xs">{b.upiId ?? '—'}</td>
                  <td className="num">{formatINR(b.position.ledgerBalance)}</td>
                  <td className="num">{formatINR(b.position.pendingBlock)}</td>
                  <td className="num">{formatINR(b.position.confirmedBlock)}</td>
                  <td className="num font-medium">{formatINR(b.position.available)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pagination page={d.banks.page} pageSize={d.banks.pageSize} total={d.banks.total} onPage={setPage} />
      </Card>
    </div>
  );
}
