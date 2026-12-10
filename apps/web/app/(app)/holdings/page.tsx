'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Paged } from '@/lib/api';
import { useApi, useDebounced } from '@/lib/hooks';
import { formatINR, fmtDate } from '@/lib/format';
import { Card, Empty, ErrorBox, Loading, PageHeader, Pagination, SearchBox } from '@/components/ui';

interface H { id: string; symbol: string; isin: string | null; quantity: number; avgCostPaise: number; verifiedAt: string | null; source: string; investor: { id: string; code: string; fullName: string }; ipo: { name: string; listingPricePaise: number | null } | null }

export default function HoldingsPage() {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const dq = useDebounced(q);
  const { data, error, loading } = useApi<Paged<H>>('/holdings', { q: dq, page, pageSize: 50 });
  return (
    <div>
      <PageHeader title="Holdings" subtitle="Securities verified as credited to each holder's own demat account. Values are indicative." />
      <Card pad={false}>
        <div className="border-b border-line p-3"><SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Holder or security" /></div>
        <ErrorBox error={error} />
        {loading && !data ? <Loading /> : !data?.items.length ? <Empty text="No verified holdings yet." /> : (
          <table className="tbl">
            <thead><tr><th>Holder</th><th>Security</th><th className="num">Quantity</th><th className="num">Avg cost</th><th className="num">Cost value</th><th className="num">Listing price</th><th className="num">Indicative value</th><th className="num">Indicative gain</th><th>Verified</th></tr></thead>
            <tbody>{data.items.map((h) => {
              const cost = h.quantity * h.avgCostPaise;
              const lp = h.ipo?.listingPricePaise ?? null;
              const val = lp ? h.quantity * lp : null;
              return (
                <tr key={h.id}>
                  <td><Link className="text-primary" href={`/accounts/${h.investor.id}`}>{h.investor.fullName}</Link><div className="text-[11px] text-muted">{h.investor.code}</div></td>
                  <td>{h.ipo?.name ?? h.symbol}<div className="text-[11px] text-muted">{h.isin}</div></td>
                  <td className="num">{h.quantity}</td>
                  <td className="num">{formatINR(h.avgCostPaise)}</td>
                  <td className="num">{formatINR(cost)}</td>
                  <td className="num">{lp ? formatINR(lp) : '—'}</td>
                  <td className="num">{val !== null ? formatINR(val) : '—'}</td>
                  <td className={`num ${val !== null && val - cost < 0 ? 'text-alert' : 'text-teal'}`}>{val !== null ? formatINR(val - cost) : '—'}</td>
                  <td className="text-xs">{fmtDate(h.verifiedAt)}</td>
                </tr>
              );
            })}</tbody>
          </table>
        )}
        {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
    </div>
  );
}
