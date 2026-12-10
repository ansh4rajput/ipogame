'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Paged } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useApi } from '@/lib/hooks';
import { formatINR, fmtDate, label } from '@/lib/format';
import { ActionModal, AppLite, nextActions } from '@/components/app-actions';
import { Button, Card, Empty, ErrorBox, Loading, PageHeader, Pagination, Status, Tabs } from '@/components/ui';

interface Row extends AppLite {
  amountPaise: number; upiId: string | null; updatedAt: string;
  investor: { id: string; code: string; fullName: string };
  ipo: { name: string };
  bankAccount: { bankName: string; accountMasked: string };
}

export default function MandatesPage() {
  const { user } = useAuth();
  const [status, setStatus] = useState('PENDING_APPROVAL');
  const [page, setPage] = useState(1);
  const [act, setAct] = useState<{ app: Row; action: ReturnType<typeof nextActions>[number] } | null>(null);
  const { data, error, loading, reload } = useApi<Paged<Row>>('/mandates', { status: status || undefined, page, pageSize: 50 });
  return (
    <div>
      <PageHeader title="UPI mandates" subtitle="Each mandate is approved by the account holder in their own UPI app, against their own bank account." />
      <Tabs value={status} onChange={(v) => { setStatus(v); setPage(1); }} tabs={['PENDING_APPROVAL', 'APPROVED', 'BLOCK_CONFIRMED', 'RELEASE_EXPECTED', 'FAILED', 'RELEASED', 'DEBITED', ''].map((s) => ({ value: s, label: s ? label(s) : 'All' }))} />
      <Card pad={false}>
        <ErrorBox error={error} />
        {loading && !data ? <Loading /> : !data?.items.length ? <Empty text="No mandates in this state." /> : (
          <table className="tbl">
            <thead><tr><th>Application</th><th>Holder</th><th>IPO</th><th>UPI ID</th><th>Bank</th><th className="num">Amount</th><th>Mandate</th><th>Updated</th><th>Actions</th></tr></thead>
            <tbody>{data.items.map((a) => (
              <tr key={a.id}>
                <td><Link className="font-mono text-xs text-primary" href={`/bids/${a.id}`}>{a.code}</Link></td>
                <td>{a.investor.fullName}<div className="text-[11px] text-muted">{a.investor.code}</div></td>
                <td className="text-xs">{a.ipo.name}</td>
                <td className="text-xs">{a.upiId}</td>
                <td className="text-xs">{a.bankAccount.bankName} {a.bankAccount.accountMasked.slice(-4)}</td>
                <td className="num">{formatINR(a.amountPaise)}</td>
                <td><Status value={a.mandateStatus} /></td>
                <td className="text-xs text-muted">{fmtDate(a.updatedAt, true)}</td>
                <td className="whitespace-nowrap">{nextActions(a, !!user?.canEnterFinance).filter((x) => x.kind === 'MANDATE' || x.special === 'release').slice(0, 2).map((x) => (
                  <Button key={x.key} size="sm" variant={x.tone === 'danger' ? 'danger' : 'secondary'} className="mr-1" onClick={() => setAct({ app: a, action: x })}>{x.label}</Button>
                ))}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
        {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
      {act && <ActionModal app={act.app} action={act.action} onClose={() => setAct(null)} onDone={() => { setAct(null); reload(); }} />}
    </div>
  );
}
