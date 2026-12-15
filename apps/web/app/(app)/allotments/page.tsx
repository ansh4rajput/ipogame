'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Upload } from 'lucide-react';
import { api, Paged } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useApi, useDebounced } from '@/lib/hooks';
import { formatINR, fmtDate, label } from '@/lib/format';
import { ActionModal, nextActions } from '@/components/app-actions';
import { Button, Card, Empty, ErrorBox, Kpi, Loading, Modal, Notice, PageHeader, Pagination, SearchBox, Select, Status, Textarea } from '@/components/ui';

interface Row {
  id: string; appliedQty: number; allottedQty: number; creditedQty: number; issuePricePaise: number; costPaise: number; status: string; recordedAt: string;
  application: { id: string; code: string; mandateStatus: string; investor: { id: string; code: string; fullName: string }; ipo: { id: string; name: string; listingDate: string | null; listingPricePaise: number | null }; fundBlock: { status: string; amountPaise: number } | null };
}

export default function AllotmentsPage() {
  const { user } = useAuth();
  const [ipoId, setIpoId] = useState('');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [imp, setImp] = useState(false);
  const [act, setAct] = useState<{ row: Row; action: ReturnType<typeof nextActions>[number] } | null>(null);
  const dq = useDebounced(q);
  const ipos = useApi<Paged<{ id: string; name: string }>>('/ipos', { pageSize: 100 });
  const { data, error, loading, reload } = useApi<Paged<Row> & { totalShares: number; totalCostPaise: number }>('/allotments', { ipoId, status, q: dq, page, pageSize: 50 });

  const toLite = (r: Row) => ({ id: r.application.id, code: r.application.code, bidStatus: 'ACCEPTED', mandateStatus: r.application.mandateStatus, allotmentStatus: r.status, quantity: r.appliedQty, allotment: { allottedQty: r.allottedQty, creditedQty: r.creditedQty, status: r.status } });

  return (
    <div className="space-y-4">
      <PageHeader title="Allotments" subtitle="Results from the registrar. Shares are never sold from this system." actions={<Button variant="secondary" onClick={() => setImp(true)}><Upload size={14} /> Import allotment file</Button>} />
      {data && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <Kpi label="Results recorded" value={data.total.toLocaleString('en-IN')} />
          <Kpi label="Shares allotted" value={data.totalShares.toLocaleString('en-IN')} tone="teal" />
          <Kpi label="Total allotment cost" value={formatINR(data.totalCostPaise)} />
        </div>
      )}
      <Card pad={false}>
        <div className="flex flex-wrap gap-2 border-b border-line p-3">
          <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Application or holder" />
          <Select className="w-56" value={ipoId} onChange={(e) => { setIpoId(e.target.value); setPage(1); }} placeholder="All IPOs" options={(ipos.data?.items ?? []).map((i) => ({ value: i.id, label: i.name }))} />
          <Select className="w-48" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} placeholder="Any result" options={['ALLOTTED', 'NOT_ALLOTTED', 'FAILED'].map((v) => ({ value: v, label: label(v) }))} />
        </div>
        <ErrorBox error={error} />
        {loading && !data ? <Loading /> : !data?.items.length ? <Empty text="No allotment results recorded." /> : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>IPO</th><th>Application</th><th>Holder</th><th className="num">Applied</th><th className="num">Allotted</th><th className="num">Credited</th><th className="num">Issue price</th><th className="num">Cost</th><th>Result</th><th>Funds</th><th>Recorded</th><th></th></tr></thead>
              <tbody>{data.items.map((r) => {
                const acts = r.status === 'FAILED' ? [] : nextActions(toLite(r), !!user?.canEnterFinance).filter((x) => x.special && x.special !== 'allot');
                return (
                  <tr key={r.id}>
                    <td className="text-xs">{r.application.ipo.name}</td>
                    <td><Link className="font-mono text-xs text-primary" href={`/bids/${r.application.id}`}>{r.application.code}</Link></td>
                    <td>{r.application.investor.fullName}<div className="text-[11px] text-muted">{r.application.investor.code}</div></td>
                    <td className="num">{r.appliedQty}</td>
                    <td className="num font-medium">{r.allottedQty}</td>
                    <td className="num">{r.creditedQty}</td>
                    <td className="num">{formatINR(r.issuePricePaise)}</td>
                    <td className="num">{formatINR(r.costPaise)}</td>
                    <td><Status value={r.status} /></td>
                    <td><Status value={r.application.fundBlock?.status} /></td>
                    <td className="text-xs text-muted">{fmtDate(r.recordedAt)}</td>
                    <td className="whitespace-nowrap">{acts.map((x) => <Button key={x.key} size="sm" variant="secondary" className="mr-1" onClick={() => setAct({ row: r, action: x })}>{x.label}</Button>)}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        )}
        {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
      {imp && <ImportAllotments onClose={() => setImp(false)} onDone={() => { setImp(false); reload(); }} />}
      {act && <ActionModal app={toLite(act.row)} action={act.action} onClose={() => setAct(null)} onDone={() => { setAct(null); reload(); }} />}
    </div>
  );
}

function ImportAllotments({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [csv, setCsv] = useState('application,allottedQty\n');
  const [result, setResult] = useState<{ total: number; imported: number; errors: { row: number; error: string }[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal open onClose={result ? onDone : onClose} title="Import registrar allotment results" wide>
      {result ? (
        <div className="space-y-2 text-sm">
          <Notice tone={result.errors.length ? 'warn' : 'ok'}>Recorded {result.imported} of {result.total} rows.</Notice>
          <ul className="max-h-60 overflow-y-auto text-xs">{result.errors.map((e) => <li key={e.row}>Row {e.row}: {e.error}</li>)}</ul>
          <div className="flex justify-end"><Button onClick={onDone}>Done</Button></div>
        </div>
      ) : (
        <div className="space-y-3">
          <Notice>Columns: application (e.g. APP-000123), allottedQty (0 for not allotted). Only bids with a confirmed fund block can receive a result; other rows are reported back.</Notice>
          <input type="file" accept=".csv" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setCsv(await f.text()); }} />
          <Textarea rows={8} className="font-mono text-xs" value={csv} onChange={(e) => setCsv(e.target.value)} />
          <ErrorBox error={error} />
          <div className="flex justify-end"><Button onClick={() => api<typeof result>('/allotments/import', { body: { csv } }).then(setResult).catch((e) => setError(e.message))}>Import</Button></div>
        </div>
      )}
    </Modal>
  );
}
