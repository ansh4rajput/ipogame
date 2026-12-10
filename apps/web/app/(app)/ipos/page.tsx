'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Paged } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useApi, useDebounced } from '@/lib/hooks';
import { formatINR, fmtDate } from '@/lib/format';
import { Button, Card, Empty, ErrorBox, Loading, PageHeader, Pagination, SearchBox, Status, Tabs } from '@/components/ui';
import { IpoForm } from '@/components/ipo-form';

interface Ipo {
  id: string; name: string; sector: string | null; status: string; priceBandLowPaise: number; priceBandHighPaise: number; lotSize: number;
  openDate: string | null; closeDate: string | null; listingDate: string | null; issueSizeCrore: string | null;
  _count: { applications: number }; subscriptions: { retailX: string; totalX: string }[]; gmpHistory: { gmpPaise: number }[]; scores: { score: string }[];
}

export default function IposPage() {
  const { isAdmin } = useAuth();
  const [status, setStatus] = useState('OPEN');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [create, setCreate] = useState(false);
  const dq = useDebounced(q);
  const { data, error, loading, reload } = useApi<Paged<Ipo>>('/ipos', { status: status || undefined, q: dq, page, pageSize: 25 });

  return (
    <div>
      <PageHeader title="Mainboard IPOs" subtitle="Research data with source and timestamp. GMP is unofficial market sentiment." actions={isAdmin && <Button onClick={() => setCreate(true)}><Plus size={14} /> Add IPO</Button>} />
      <Tabs value={status} onChange={(v) => { setStatus(v); setPage(1); }} tabs={[{ value: 'OPEN', label: 'Open' }, { value: 'UPCOMING', label: 'Upcoming' }, { value: 'CLOSED', label: 'Closed' }, { value: 'LISTED', label: 'Listed' }, { value: '', label: 'All' }]} />
      <Card pad={false}>
        <div className="border-b border-line p-3"><SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Company or sector" /></div>
        <ErrorBox error={error} />
        {loading && !data ? <Loading /> : !data?.items.length ? <Empty text="No IPOs in this view." /> : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>Company</th><th>Status</th><th>Dates</th><th className="num">Price band</th><th className="num">Lot</th><th className="num">Min. investment</th><th className="num">Retail sub.</th><th className="num">GMP*</th><th className="num">Score</th><th className="num">Our apps</th></tr></thead>
              <tbody>
                {data.items.map((i) => (
                  <tr key={i.id}>
                    <td><Link href={`/ipos/${i.id}`} className="font-medium text-primary">{i.name}</Link><div className="text-[11px] text-muted">{i.sector} {i.issueSizeCrore && `· ₹${Number(i.issueSizeCrore).toLocaleString('en-IN')} Cr`}</div></td>
                    <td><Status value={i.status} /></td>
                    <td className="whitespace-nowrap text-xs">{fmtDate(i.openDate)} – {fmtDate(i.closeDate)}<div className="text-muted">Lists {fmtDate(i.listingDate)}</div></td>
                    <td className="num">₹{i.priceBandLowPaise / 100}–{i.priceBandHighPaise / 100}</td>
                    <td className="num">{i.lotSize}</td>
                    <td className="num">{formatINR(i.lotSize * i.priceBandHighPaise)}</td>
                    <td className="num">{i.subscriptions[0] ? `${Number(i.subscriptions[0].retailX).toFixed(2)}x` : '—'}</td>
                    <td className="num">{i.gmpHistory[0] ? formatINR(i.gmpHistory[0].gmpPaise) : '—'}</td>
                    <td className="num">{i.scores[0] ? Number(i.scores[0].score).toFixed(1) : '—'}</td>
                    <td className="num">{i._count.applications}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="px-3 py-2 text-[11px] text-muted">*GMP (grey market premium) is unofficial and unregulated. Research scores are internal aids, not predictions of listing gains or allotment.</p>
          </div>
        )}
        {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
      {create && <IpoForm onClose={() => setCreate(false)} onDone={() => { setCreate(false); reload(); }} />}
    </div>
  );
}
