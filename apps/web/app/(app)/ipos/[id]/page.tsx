'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useApi } from '@/lib/hooks';
import { formatINR, fmtDate, label } from '@/lib/format';
import { Button, Card, ErrorBox, Field, Input, KV, Loading, Modal, Notice, PageHeader, Status } from '@/components/ui';
import { IpoForm } from '@/components/ipo-form';

interface Ipo {
  id: string; name: string; sector: string | null; description: string | null; status: string; board: string;
  priceBandLowPaise: number; priceBandHighPaise: number; lotSize: number; issueSizeCrore: string | null; freshIssueCrore: string | null; ofsCrore: string | null; retailReservationPct: string | null;
  openDate: string | null; closeDate: string | null; allotmentDate: string | null; listingDate: string | null; listingPricePaise: number | null;
  isin: string | null; registrar: string | null; leadManagers: string | null; sourceName: string | null; sourceUpdatedAt: string | null;
  financials: { year: string; revenueCr: number; patCr: number; netWorthCr?: number; debtCr?: number }[] | null;
  peers: { name: string; pe?: number | null; roe?: number | null }[] | null;
  subscriptions: { id: string; day: number; retailX: string; niiX: string; qibX: string; totalX: string; capturedAt: string }[];
  gmpHistory: { id: string; gmpPaise: number; capturedAt: string; source: string | null }[];
  scores: { id: string; score: string; calculatedAt: string; missing: string[]; breakdown: { key: string; label: string; weight: number; input: number | null; contribution: number }[]; model: { version: number } }[];
  applicationStats: { bidStatus: string; count: number; amountPaise: number }[];
}

export default function IpoDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { isAdmin } = useAuth();
  const { data, error, loading, reload } = useApi<Ipo>(`/ipos/${id}`);
  const [edit, setEdit] = useState(false);
  const [modal, setModal] = useState<'sub' | 'gmp' | 'score' | null>(null);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const i = data!;
  const score = i.scores[0];
  const hi = i.priceBandHighPaise;
  const gain = i.listingPricePaise ? ((i.listingPricePaise - hi) / hi) * 100 : null;

  return (
    <div className="space-y-4">
      <PageHeader
        back="/ipos"
        title={<span className="flex items-center gap-2">{i.name} <Status value={i.status} /></span>}
        subtitle={`${i.sector ?? ''} · ${label(i.board)} · source: ${i.sourceName ?? '—'}, updated ${fmtDate(i.sourceUpdatedAt, true)}`}
        actions={
          <>
            {isAdmin && <Button variant="secondary" onClick={() => setEdit(true)}>Edit</Button>}
            {(i.status === 'OPEN' || i.status === 'UPCOMING') && <Link href={`/bids/prepare?ipoId=${i.id}`}><Button>Prepare applications</Button></Link>}
          </>
        }
      />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Issue details" className="lg:col-span-2">
          <KV items={[
            ['Price band', `₹${i.priceBandLowPaise / 100} – ₹${hi / 100}`], ['Lot size', `${i.lotSize} shares`], ['Minimum retail investment', formatINR(i.lotSize * hi)], ['Max retail lots (₹2 L)', String(Math.floor(20000000 / (i.lotSize * hi)))],
            ['Issue size', i.issueSizeCrore ? `₹${Number(i.issueSizeCrore).toLocaleString('en-IN')} Cr` : '—'], ['Fresh issue / OFS', `${i.freshIssueCrore ?? '—'} / ${i.ofsCrore ?? '—'} Cr`], ['Retail reservation', i.retailReservationPct ? `${i.retailReservationPct}%` : '—'], ['ISIN', i.isin],
            ['Opens', fmtDate(i.openDate)], ['Closes', fmtDate(i.closeDate)], ['Allotment', fmtDate(i.allotmentDate)], ['Listing', fmtDate(i.listingDate)],
            ['Registrar', i.registrar], ['Lead managers', i.leadManagers], ['Listing price', i.listingPricePaise ? formatINR(i.listingPricePaise) : '—'], ['Listing gain vs upper band', gain === null ? '—' : `${gain.toFixed(2)}%`],
          ]} />
          {i.description && <p className="mt-4 text-sm text-slate-600">{i.description}</p>}
        </Card>
        <Card title="Internal research score" actions={<Button size="sm" variant="ghost" onClick={() => setModal('score')}>Recalculate</Button>}>
          {score ? (
            <>
              <div className="flex items-baseline gap-2"><span className="text-4xl font-semibold text-navy">{Number(score.score).toFixed(1)}</span><span className="text-sm text-muted">/ 100 · model v{score.model.version}</span></div>
              <div className="mt-1 text-[11px] text-muted">Calculated {fmtDate(score.calculatedAt, true)}{score.missing.length ? ` · missing: ${score.missing.join(', ')}` : ''}</div>
              <ul className="mt-3 space-y-1.5 text-xs">
                {score.breakdown.map((b) => (
                  <li key={b.key}>
                    <div className="flex justify-between"><span>{b.label} <span className="text-muted">({b.weight}%)</span></span><span className="tabular-nums">{b.input ?? '—'}</span></div>
                    <div className="mt-0.5 h-1.5 rounded bg-slate-100"><div className="h-1.5 rounded bg-primary" style={{ width: `${b.input ?? 0}%` }} /></div>
                  </li>
                ))}
              </ul>
            </>
          ) : <p className="text-sm text-muted">Not scored yet.</p>}
          <p className="mt-3 text-[11px] text-muted">For internal research only. Not a guarantee of listing gains, allotment or a recommendation to invest.</p>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Subscription by day" actions={isAdmin && <Button size="sm" variant="ghost" onClick={() => setModal('sub')}>Add snapshot</Button>}>
          {i.subscriptions.length ? (
            <div className="h-56"><ResponsiveContainer>
              <LineChart data={i.subscriptions.map((s) => ({ day: `Day ${s.day}`, Retail: Number(s.retailX), NII: Number(s.niiX), QIB: Number(s.qibX) }))}>
                <CartesianGrid vertical={false} stroke="#eef2f6" /><XAxis dataKey="day" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} unit="x" width={40} /><Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} />
                <Line dataKey="Retail" stroke="#2563eb" strokeWidth={2} /><Line dataKey="NII" stroke="#0f766e" strokeWidth={2} /><Line dataKey="QIB" stroke="#14243b" strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer></div>
          ) : <p className="text-sm text-muted">No subscription data yet.</p>}
        </Card>
        <Card title="GMP history (unofficial)" actions={isAdmin && <Button size="sm" variant="ghost" onClick={() => setModal('gmp')}>Add GMP</Button>}>
          {i.gmpHistory.length ? (
            <div className="h-56"><ResponsiveContainer>
              <LineChart data={i.gmpHistory.map((g) => ({ date: fmtDate(g.capturedAt).slice(0, 6), GMP: g.gmpPaise / 100 }))}>
                <CartesianGrid vertical={false} stroke="#eef2f6" /><XAxis dataKey="date" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} unit="₹" width={45} /><Tooltip formatter={(v) => `₹${Number(v)}`} />
                <Line dataKey="GMP" stroke="#dc2626" strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer></div>
          ) : <p className="text-sm text-muted">No GMP data.</p>}
          <p className="mt-2 text-[11px] text-muted">Grey market premium is unofficial and unregulated sentiment.</p>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Financials (₹ Cr)" pad={false} className="lg:col-span-2">
          <table className="tbl"><thead><tr><th>Year</th><th className="num">Revenue</th><th className="num">PAT</th><th className="num">Net worth</th><th className="num">Debt</th></tr></thead>
            <tbody>{(i.financials ?? []).map((r) => <tr key={r.year}><td>{r.year}</td><td className="num">{r.revenueCr}</td><td className="num">{r.patCr}</td><td className="num">{r.netWorthCr ?? '—'}</td><td className="num">{r.debtCr ?? '—'}</td></tr>)}</tbody></table>
          <div className="border-t border-line p-3 text-xs"><span className="font-medium">Peers:</span> {(i.peers ?? []).map((p) => `${p.name} (P/E ${p.pe ?? '—'}, ROE ${p.roe ?? '—'}%)`).join(' · ') || '—'}</div>
        </Card>
        <Card title="Our applications" pad={false}>
          <table className="tbl"><thead><tr><th>Bid status</th><th className="num">Count</th><th className="num">Amount</th></tr></thead>
            <tbody>{i.applicationStats.map((s) => <tr key={s.bidStatus}><td><Status value={s.bidStatus} /></td><td className="num">{s.count}</td><td className="num">{formatINR(s.amountPaise)}</td></tr>)}</tbody></table>
          <div className="p-3"><Link className="text-xs text-primary" href={`/bids?ipoId=${i.id}`}>Open in BIDs →</Link></div>
        </Card>
      </div>

      {edit && (
        <IpoForm id={i.id} onClose={() => setEdit(false)} onDone={() => { setEdit(false); reload(); }}
          initial={{ name: i.name, sector: i.sector ?? '', priceBandLow: String(i.priceBandLowPaise / 100), priceBandHigh: String(hi / 100), lotSize: String(i.lotSize), issueSizeCrore: i.issueSizeCrore ?? '', openDate: i.openDate?.slice(0, 10) ?? '', closeDate: i.closeDate?.slice(0, 10) ?? '', allotmentDate: i.allotmentDate?.slice(0, 10) ?? '', listingDate: i.listingDate?.slice(0, 10) ?? '', registrar: i.registrar ?? '', leadManagers: i.leadManagers ?? '', isin: i.isin ?? '', listingPrice: i.listingPricePaise ? String(i.listingPricePaise / 100) : '' }} />
      )}
      {modal && <SnapshotModal kind={modal} ipo={i} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />}
    </div>
  );
}

function SnapshotModal({ kind, ipo, onClose, onDone }: { kind: 'sub' | 'gmp' | 'score'; ipo: Ipo; onClose: () => void; onDone: () => void }) {
  const last = ipo.scores[0];
  const [f, setF] = useState<Record<string, string>>(
    kind === 'score' ? Object.fromEntries((last?.breakdown ?? []).map((b) => [b.key, b.input === null ? '' : String(b.input)])) : { day: String((ipo.subscriptions.at(-1)?.day ?? 0) + 1), retailX: '', niiX: '', qibX: '', totalX: '', gmp: '' },
  );
  const [error, setError] = useState<string | null>(null);
  const keys = kind === 'score' ? (last?.breakdown ?? []).map((b) => [b.key, `${b.label} (0–100)`]) : kind === 'sub' ? [['day', 'Day'], ['retailX', 'Retail (x)'], ['niiX', 'NII (x)'], ['qibX', 'QIB (x)'], ['totalX', 'Total (x)']] : [['gmp', 'GMP (₹)']];
  async function save() {
    try {
      if (kind === 'score') await api(`/ipos/${ipo.id}/research-score`, { body: { inputs: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v === '' ? null : Number(v)])) } });
      else if (kind === 'sub') await api(`/ipos/${ipo.id}/subscriptions`, { body: f });
      else await api(`/ipos/${ipo.id}/gmp-history`, { body: { gmp: f.gmp } });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Modal open onClose={onClose} title={kind === 'score' ? 'Recalculate research score' : kind === 'sub' ? 'Add subscription snapshot' : 'Add GMP (unofficial)'}>
      {kind === 'score' && <div className="mb-3"><Notice>Enter your assessment for each factor from 0 to 100. Leave blank if data is missing; the score is rescaled and the gap is recorded.</Notice></div>}
      <div className="grid gap-3 sm:grid-cols-2">{keys.map(([k, l]) => <Field key={k} label={l}><Input inputMode="decimal" value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>)}</div>
      <div className="mt-3"><ErrorBox error={error} /></div>
      <div className="mt-4 flex justify-end"><Button onClick={save}>Save</Button></div>
    </Modal>
  );
}
