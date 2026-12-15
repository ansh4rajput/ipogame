'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { api, Paged } from '@/lib/api';
import { PoolSelect } from '@/components/pool-select';
import { useApi, useDebounced } from '@/lib/hooks';
import { formatINR } from '@/lib/format';
import { Button, Card, ErrorBox, Field, Input, Kpi, Loading, Notice, PageHeader, Pagination, SearchBox, Select, Status } from '@/components/ui';

interface Ipo { id: string; name: string; status: string; lotSize: number; priceBandLowPaise: number; priceBandHighPaise: number }
interface Acc { id: string; code: string; fullName: string; status: string; verificationStatus: string; bankAccounts: { upiId: string | null; sharedUpi?: { upiId: string; usable: boolean } | null }[]; _count: { applications: number } }
interface BatchResult {
  batch: { id: string; code: string };
  summary: { requested: number; prepared: number; heldForReview: number; skippedExisting: number };
  results: { investorId: string; applicationId: string; code: string; created: boolean; status: string; issues: string[] }[];
}

function Inner() {
  const sp = useSearchParams();
  const ipos = useApi<Paged<Ipo>>('/ipos', { pageSize: 100 });
  const [ipoId, setIpoId] = useState(sp.get('ipoId') ?? '');
  const [lots, setLots] = useState('1');
  const [price, setPrice] = useState('');
  const [sharedPoolId, setPool] = useState('');
  const [q, setQ] = useState('');
  const managers = useApi<{ items: { id: string; name: string; loginId: string | null }[] }>('/financial-managers/options');
  const [financialManagerId, setFinancialManager] = useState('');
  const [allPool, setAllPool] = useState(false);
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState<Map<string, Acc>>(new Map());
  const [result, setResult] = useState<BatchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dq = useDebounced(q);
  const accounts = useApi<Paged<Acc>>('/accounts', { q: allPool ? '' : dq, sharedPoolId, managerId: managers.data?.items.find(m => m.id === financialManagerId)?.loginId, status: 'ACTIVE', page, pageSize: 50 });
  const selectedCount = allPool ? accounts.data?.total ?? 0 : sel.size;
  const preset = sp.get('investorId');

  const available = (ipos.data?.items ?? []).filter((i) => i.status === 'OPEN' || i.status === 'UPCOMING');
  const ipo = available.find((i) => i.id === ipoId);
  useEffect(() => { if (ipo && !price) setPrice(String(ipo.priceBandHighPaise / 100)); }, [ipo, price]);
  useEffect(() => {
    if (preset && !sel.size) api<Acc>(`/accounts/${preset}`).then((a) => setSel(new Map([[a.id, { ...a, _count: { applications: 0 } }]]))).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset]);

  const amount = useMemo(() => (ipo ? Number(lots || 0) * ipo.lotSize * Math.round(Number(price || 0) * 100) : 0), [ipo, lots, price]);
  const overLimit = amount > 2_00_000 * 100;

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      setResult(await api<BatchResult>('/application-batches', { body: { ipoId, investorIds: allPool ? [] : [...sel.keys()], allPoolAccounts: allPool, financialManagerId, sharedPoolId: sharedPoolId || undefined, lots: Number(lots), bidPrice: price } }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (result) {
    return (
      <div className="max-w-5xl space-y-4">
        <PageHeader back="/bids" title={`Batch ${result.batch.code} prepared`} />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Kpi label="Requested" value={result.summary.requested} />
          <Kpi label="Prepared" value={result.summary.prepared} tone="teal" />
          <Kpi label="Held for review" value={result.summary.heldForReview} tone={result.summary.heldForReview ? 'alert' : undefined} />
          <Kpi label="Already had an application" value={result.summary.skippedExisting} />
        </div>
        <Notice>Next: submit the prepared applications on IPO Premium Web, then select them in BIDs and mark them &quot;Submitted&quot; with the reference. Held applications failed a check and will not progress until it is fixed.</Notice>
        <Card pad={false}>
          <table className="tbl">
            <thead><tr><th>Application</th><th>Status</th><th>Issues</th></tr></thead>
            <tbody>{result.results.map((r) => (
              <tr key={r.investorId}><td><Link className="font-mono text-xs text-primary" href={`/bids/${r.applicationId}`}>{r.code}</Link></td><td>{r.created ? <Status value={r.status} text={r.status === 'DRAFT' ? 'Held for review' : undefined} /> : <Status value="CANCELLED" text="Skipped (exists)" />}</td><td className="whitespace-normal text-xs text-alert">{r.issues.join('; ')}</td></tr>
            ))}</tbody>
          </table>
        </Card>
        <div className="flex gap-2"><Link href={`/bids?ipoId=${ipoId}`}><Button>Go to BIDs</Button></Link><Button variant="secondary" onClick={() => { setResult(null); setSel(new Map()); setAllPool(false); }}>Prepare another batch</Button></div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader back="/bids" title="Prepare applications" subtitle="Applications are prepared here and submitted on IPO Premium Web. Each one is checked before it can progress." />
      <Card title="1. IPO and bid">
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="IPO"><Select value={ipoId} onChange={(e) => { setIpoId(e.target.value); setPrice(''); }} placeholder="Choose an open or upcoming IPO" options={available.map((i) => ({ value: i.id, label: `${i.name} (${i.status.toLowerCase()})` }))} /></Field>
          <Field label="Lots per application"><Input inputMode="numeric" value={lots} onChange={(e) => setLots(e.target.value.replace(/\D/g, ''))} /></Field>
          <Field label="Bid price (₹)" hint={ipo ? `Band ₹${ipo.priceBandLowPaise / 100}–${ipo.priceBandHighPaise / 100}` : undefined}><Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
          <Field label="Amount per application" error={overLimit ? 'Above the ₹2,00,000 retail limit' : undefined}><div className="py-2 text-sm font-semibold">{ipo ? `${formatINR(amount)} (${Number(lots || 0) * ipo.lotSize} shares)` : '—'}</div></Field>
        </div>
      </Card>
      <Card title="Payment UPI"><div className="flex flex-wrap items-center gap-3">
        <Select aria-label="Financial manager" className="w-64" value={financialManagerId} onChange={e => { setFinancialManager(e.target.value); setPool(''); setSel(new Map()); setAllPool(false); setPage(1); }} placeholder="1. Choose financial manager" options={(managers.data?.items ?? []).map(m => ({ value: m.id, label: m.name }))} />
        {financialManagerId && <PoolSelect bidding financialManagerId={financialManagerId} value={sharedPoolId} onChange={v => { setPool(v); setSel(new Map()); setAllPool(false); setPage(1); setQ(''); }} />}
        {sharedPoolId && <label><input type="checkbox" checked={allPool} onChange={e => { setAllPool(e.target.checked); setSel(new Map()); setQ(''); setPage(1); }} /> Select all active accounts in this pool across all pages</label>}
      </div></Card>
      <Card title={`2. Select accounts (${selectedCount} selected)`} pad={false} actions={!allPool && <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search active accounts" />}>
        {accounts.loading && !accounts.data ? <Loading /> : (
          <div className="max-h-[480px] overflow-y-auto">
            <table className="tbl">
              <thead><tr>
                <th><input type="checkbox" disabled={allPool || accounts.loading} aria-label="Select page" onChange={(e) => { const n = new Map(sel); for (const a of accounts.data?.items ?? []) { if (e.target.checked) n.set(a.id, a); else n.delete(a.id); } setSel(n); }} /></th>
                <th>Holder</th><th>KYC</th><th>Holder UPI</th><th>Shared pool UPI</th><th className="num">Past applications</th>
              </tr></thead>
              <tbody>{accounts.data?.items.map((a) => (
                <tr key={a.id}>
                  <td><input type="checkbox" aria-label={`Select ${a.fullName}`} disabled={allPool || accounts.loading} checked={allPool || sel.has(a.id)} onChange={() => { const n = new Map(sel); if (n.has(a.id)) n.delete(a.id); else n.set(a.id, a); setSel(n); }} /></td>
                  <td>{a.fullName}<div className="text-[11px] text-muted">{a.code}</div></td>
                  <td><Status value={a.verificationStatus} /></td>
                    <td className="text-xs">{a.bankAccounts[0]?.upiId ?? "—"}</td><td className="font-mono text-xs">{a.bankAccounts[0]?.sharedUpi?.upiId ?? "—"}</td>
                  <td className="num">{a._count.applications}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
        {accounts.data && <Pagination page={accounts.data.page} pageSize={accounts.data.pageSize} total={accounts.data.total} onPage={setPage} />}
      </Card>
      <ErrorBox error={error} />
      <div className="flex items-center gap-3">
        <Button onClick={submit} loading={busy} disabled={!financialManagerId || !sharedPoolId || accounts.loading || !ipo || !selectedCount || overLimit || !Number(lots)}>Prepare {selectedCount} application{selectedCount === 1 ? '' : 's'}</Button>
        {ipo && selectedCount > 0 && <span className="text-sm text-muted">Total {formatINR(amount * selectedCount)}</span>}
      </div>
    </div>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><Inner /></Suspense>;
}
