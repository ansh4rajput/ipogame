'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Plus, Upload } from 'lucide-react';
import { api, Paged } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { PoolSelect } from '@/components/pool-select';
import { useApi, useDebounced } from '@/lib/hooks';
import { formatINR, fmtDate, label } from '@/lib/format';
import { Button, Card, Empty, ErrorBox, Field, Loading, Modal, Notice, PageHeader, Pagination, SearchBox, Select, Status, Textarea } from '@/components/ui';

interface App {
  id: string; code: string; lots: number; quantity: number; bidPricePaise: number; amountPaise: number; upiId: string | null; externalRef: string | null;
  sharedPool: { upiId: string } | null;
  bidStatus: string; mandateStatus: string; allotmentStatus: string; createdAt: string; updatedAt: string; validationNotes: string[] | null;
  investor: { id: string; code: string; fullName: string; panMasked: string; assignedManager: { name: string } | null };
  ipo: { id: string; name: string };
}
const BID = ['DRAFT', 'PREPARED', 'SUBMITTED', 'ACCEPTED', 'REJECTED', 'CANCELLED', 'EXTERNAL_UNKNOWN'];
const MANDATE = ['NOT_REQUESTED', 'PENDING_APPROVAL', 'APPROVED', 'BLOCK_CONFIRMED', 'FAILED', 'RELEASE_EXPECTED', 'RELEASED', 'DEBITED'];
const ALLOT = ['AWAITING_RESULT', 'ALLOTTED', 'PARTIALLY_ALLOTTED', 'NOT_ALLOTTED', 'CONFIRMED'];
const opts = (a: string[]) => a.map((v) => ({ value: v, label: label(v) }));

function Inner() {
  const sp = useSearchParams();
  const { isAdmin } = useAuth();
  const [ipoId, setIpoId] = useState(sp.get('ipoId') ?? '');
  const [bid, setBid] = useState('');
  const [mandate, setMandate] = useState('');
  const [allot, setAllot] = useState('');
  const [sharedPoolId, setPool] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState(false);
  const [imp, setImp] = useState(false);
  const dq = useDebounced(q);
  const ipos = useApi<Paged<{ id: string; name: string }>>('/ipos', { pageSize: 100 });
  const { data, error, loading, reload } = useApi<Paged<App> & { totalAmountPaise: number }>('/applications', { sharedPoolId, ipoId, bidStatus: bid, mandateStatus: mandate, allotmentStatus: allot, q: dq, page, pageSize: 50 });
  const reset = () => { setPage(1); setSel(new Set()); };
  const toggle = (id: string) => { const n = new Set(sel); if (n.has(id)) n.delete(id); else n.add(id); setSel(n); };

  return (
    <div>
      <PageHeader
        title="BIDs"
        subtitle={isAdmin ? 'All IPO applications' : 'Applications for your assigned accounts'}
        actions={<>
          <Button variant="secondary" onClick={() => setImp(true)}><Upload size={14} /> Import status report</Button>
          <Link href="/bids/prepare"><Button><Plus size={14} /> Prepare applications</Button></Link>
        </>}
      />
      <Card pad={false}>
        <div className="flex flex-wrap gap-2 border-b border-line p-3">
          <PoolSelect value={sharedPoolId} onChange={v => { setPool(v); reset(); }} />
          <SearchBox value={q} onChange={(v) => { setQ(v); reset(); }} placeholder="Application, holder, reference" />
          <Select className="w-52" value={ipoId} onChange={(e) => { setIpoId(e.target.value); reset(); }} placeholder="All IPOs" options={(ipos.data?.items ?? []).map((i) => ({ value: i.id, label: i.name }))} />
          <Select className="w-40" value={bid} onChange={(e) => { setBid(e.target.value); reset(); }} placeholder="Bid: any" options={opts(BID)} />
          <Select className="w-44" value={mandate} onChange={(e) => { setMandate(e.target.value); reset(); }} placeholder="Mandate: any" options={opts(MANDATE)} />
          <Select className="w-44" value={allot} onChange={(e) => { setAllot(e.target.value); reset(); }} placeholder="Allotment: any" options={opts(ALLOT)} />
        </div>
        {sharedPoolId && <Link className="block px-3 py-2 text-sm text-primary" href={`/finance/transactions?sharedPoolId=${sharedPoolId}`}>View ledger transactions for this pool →</Link>}
        {sel.size > 0 && (
          <div className="flex items-center gap-3 border-b border-line bg-blue-50 px-3 py-2 text-sm">
            <span>{sel.size} selected</span>
            <Button size="sm" onClick={() => setBulk(true)}>Update status</Button>
            <button className="text-xs text-muted" onClick={() => setSel(new Set())}>Clear</button>
          </div>
        )}
        <ErrorBox error={error} />
        {loading && !data ? <Loading /> : !data?.items.length ? <Empty text="No applications match." /> : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr>
                <th><input type="checkbox" aria-label="Select page" checked={data.items.every((a) => sel.has(a.id))} onChange={(e) => setSel(e.target.checked ? new Set([...sel, ...data.items.map((a) => a.id)]) : new Set())} /></th>
                <th>Application</th><th>Holder</th><th>IPO</th><th className="num">Lots / qty</th><th className="num">Amount</th><th>Payment UPI</th><th>Bid</th><th>Mandate</th><th>Allotment</th>{isAdmin && <th>Manager</th>}<th>Updated</th>
              </tr></thead>
              <tbody>
                {data.items.map((a) => (
                  <tr key={a.id}>
                    <td><input type="checkbox" aria-label={`Select ${a.code}`} checked={sel.has(a.id)} onChange={() => toggle(a.id)} /></td>
                    <td><Link href={`/bids/${a.id}`} className="font-mono text-xs text-primary">{a.code}</Link>{a.externalRef && <div className="text-[10px] text-muted">{a.externalRef}</div>}</td>
                    <td>{a.investor.fullName}<div className="text-[11px] text-muted">{a.investor.code} · {a.investor.panMasked}</div></td>
                    <td className="text-xs">{a.ipo.name}</td>
                    <td className="num">{a.lots} / {a.quantity}</td>
                    <td className="num">{formatINR(a.amountPaise)}</td>
                    <td className="text-xs">{a.upiId ?? '—'}{a.sharedPool && <div className="text-muted">Shared pool</div>}</td>
                    <td><Status value={a.bidStatus} />{a.bidStatus === 'DRAFT' && a.validationNotes?.length ? <div className="mt-0.5 max-w-[180px] whitespace-normal text-[10px] text-alert">{a.validationNotes[0]}</div> : null}</td>
                    <td><Status value={a.mandateStatus} /></td>
                    <td><Status value={a.allotmentStatus} /></td>
                    {isAdmin && <td className="text-xs">{a.investor.assignedManager?.name ?? '—'}</td>}
                    <td className="whitespace-nowrap text-xs text-muted">{fmtDate(a.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && (
          <div className="flex items-center justify-between">
            <span className="px-3 text-xs text-muted">Total application amount: <span className="font-medium text-navy">{formatINR(data.totalAmountPaise)}</span></span>
            <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </div>
        )}
      </Card>
      {bulk && <BulkModal ids={[...sel]} onClose={() => setBulk(false)} onDone={() => { setBulk(false); setSel(new Set()); reload(); }} />}
      {imp && <ImportModal onClose={() => setImp(false)} onDone={() => { setImp(false); reload(); }} />}
    </div>
  );
}

function BulkModal({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const [target, setTarget] = useState('BID:SUBMITTED');
  const [result, setResult] = useState<{ ok: number; processed: number; results: { code: string; ok: boolean; error?: string }[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [kind, to] = target.split(':');
  return (
    <Modal open onClose={result ? onDone : onClose} title={`Update ${ids.length} applications`}>
      {result ? (
        <div className="space-y-2 text-sm">
          <Notice tone={result.ok === result.processed ? 'ok' : 'warn'}>{result.ok} of {result.processed} updated. Applications whose current status does not allow this step were skipped.</Notice>
          <ul className="max-h-60 overflow-y-auto text-xs">{result.results.filter((r) => !r.ok).map((r) => <li key={r.code}><span className="font-mono">{r.code}</span>: {r.error}</li>)}</ul>
          <div className="flex justify-end"><Button onClick={onDone}>Done</Button></div>
        </div>
      ) : (
        <div className="space-y-3">
          <Field label="New status">
            <Select value={target} onChange={(e) => setTarget(e.target.value)} options={[
              { value: 'BID:SUBMITTED', label: 'Bid → Submitted on IPO Premium' }, { value: 'BID:ACCEPTED', label: 'Bid → Accepted' }, { value: 'BID:REJECTED', label: 'Bid → Rejected' },
              { value: 'MANDATE:PENDING_APPROVAL', label: 'Mandate → Requested (pending approval)' }, { value: 'MANDATE:BLOCK_CONFIRMED', label: 'Mandate → Bank block confirmed' }, { value: 'MANDATE:FAILED', label: 'Mandate → Failed' },
              { value: 'MANDATE:RELEASED', label: 'Mandate → Bank confirmed unblock' },
            ]} />
          </Field>
          <div className="flex justify-end"><Button loading={busy} onClick={async () => { setBusy(true); setResult(await api('/applications/bulk-status', { body: { ids, kind, toStatus: to } })); setBusy(false); }}>Apply</Button></div>
        </div>
      )}
    </Modal>
  );
}

function ImportModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [csv, setCsv] = useState('application,kind,status,externalRef\n');
  const [result, setResult] = useState<{ total: number; ok: number; results: { row: number; ok: boolean; error?: string }[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal open onClose={result ? onDone : onClose} title="Import bid / mandate status report" wide>
      {result ? (
        <div className="space-y-2 text-sm">
          <Notice tone={result.ok === result.total ? 'ok' : 'warn'}>{result.ok} of {result.total} rows applied. Repeated rows are ignored safely.</Notice>
          <ul className="max-h-60 overflow-y-auto text-xs">{result.results.filter((r) => !r.ok).map((r) => <li key={r.row}>Row {r.row}: {r.error}</li>)}</ul>
          <div className="flex justify-end"><Button onClick={onDone}>Done</Button></div>
        </div>
      ) : (
        <div className="space-y-3">
          <Notice>Paste CSV or choose a file. Columns: application (e.g. APP-000123), kind (BID or MANDATE), status (e.g. ACCEPTED, BLOCK_CONFIRMED), externalRef.</Notice>
          <input type="file" accept=".csv" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setCsv(await f.text()); }} />
          <Textarea rows={8} className="font-mono text-xs" value={csv} onChange={(e) => setCsv(e.target.value)} />
          <ErrorBox error={error} />
          <div className="flex justify-end"><Button onClick={() => api<typeof result>('/applications/status-import', { body: { csv } }).then(setResult).catch((e) => setError(e.message))}>Import</Button></div>
        </div>
      )}
    </Modal>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><Inner /></Suspense>;
}
