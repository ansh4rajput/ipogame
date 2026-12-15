'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useApi } from '@/lib/hooks';
import { formatINR, fmtDate, label } from '@/lib/format';
import { ActionModal, AppLite, nextActions } from '@/components/app-actions';
import { Button, Card, ErrorBox, Field, Input, KV, Loading, Notice, PageHeader, Status } from '@/components/ui';

interface App extends AppLite {
  sharedPool: { upiId: string } | null;
  lots: number; bidPricePaise: number; amountPaise: number; upiId: string | null; validationNotes: string[] | null; createdAt: string;
  investor: { id: string; code: string; fullName: string; panMasked: string; assignedManager: { name: string } | null };
  ipo: { id: string; name: string; status: string; lotSize: number };
  bankAccount: { bankName: string; accountMasked: string };
  fundBlock: { status: string; amountPaise: number; confirmedAt: string | null; releasedAt: string | null } | null;
  allotment: { allottedQty: number; creditedQty: number; costPaise: number; status: string } | null;
  preparedBy: { name: string }; batch: { code: string } | null;
}
interface Ev { id: string; kind: string; fromStatus: string; toStatus: string; source: string; externalRef: string | null; note: string | null; createdAt: string; createdBy: { name: string } | null }

export default function ApplicationDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { user } = useAuth();
  const app = useApi<App>(`/applications/${id}`);
  const hist = useApi<Ev[]>(`/applications/${id}/history`);
  const [action, setAction] = useState<ReturnType<typeof nextActions>[number] | null>(null);
  const [editLots, setEditLots] = useState('');
  const [err, setErr] = useState<string | null>(null);

  if (app.loading && !app.data) return <Loading />;
  if (app.error) return <ErrorBox error={app.error} />;
  const a = app.data!;
  const actions = nextActions(a, !!user?.canEnterFinance);
  const reload = () => { app.reload(); hist.reload(); };

  return (
    <div className="space-y-4">
      <PageHeader back="/bids" title={<span className="font-mono">{a.code}</span>} subtitle={<>{a.ipo.name} · <Link className="text-primary" href={`/accounts/${a.investor.id}`}>{a.investor.fullName}</Link> ({a.investor.code})</>} />
      <div className="grid grid-cols-3 gap-3">
        <Card><div className="text-xs text-muted">Bid status</div><div className="mt-1"><Status value={a.bidStatus} /></div></Card>
        <Card><div className="text-xs text-muted">Mandate status</div><div className="mt-1"><Status value={a.mandateStatus} /></div></Card>
        <Card><div className="text-xs text-muted">Allotment status</div><div className="mt-1"><Status value={a.allotmentStatus} /></div></Card>
      </div>

      {a.bidStatus === 'DRAFT' && a.validationNotes?.length ? (
        <Notice tone="warn">
          <div className="font-medium">Held for review. Fix these, then revalidate:</div>
          <ul className="ml-4 list-disc">{a.validationNotes.map((n) => <li key={n}>{n}</li>)}</ul>
          <Button size="sm" className="mt-2" onClick={() => api(`/applications/${id}/revalidate`, { body: {} }).then(reload)}>Revalidate</Button>
        </Notice>
      ) : null}

      {actions.length > 0 && (
        <Card title="Next steps">
          <div className="flex flex-wrap gap-2">
            {actions.map((x) => <Button key={x.key} variant={x.tone === 'danger' ? 'danger' : x.tone === 'secondary' ? 'secondary' : 'primary'} size="sm" onClick={() => setAction(x)}>{x.label}</Button>)}
          </div>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Application">
          <KV items={[
            ['Lots / quantity', `${a.lots} / ${a.quantity} shares`], ['Bid price', formatINR(a.bidPricePaise)], ['Amount', formatINR(a.amountPaise)], ['Category', 'Retail individual'],
            ['PAN (masked)', a.investor.panMasked], ['Payment UPI', a.upiId], ['Shared pool', a.sharedPool?.upiId ?? '—'], ['Bank', `${a.bankAccount.bankName} ${a.bankAccount.accountMasked}`], ['External reference', a.externalRef],
            ['Prepared by', a.preparedBy.name], ['Batch', a.batch?.code], ['Created', fmtDate(a.createdAt, true)], ['Account Manager', a.investor.assignedManager?.name],
          ]} />
          {(a.bidStatus === 'DRAFT' || a.bidStatus === 'PREPARED') && (
            <div className="mt-4 flex items-end gap-2">
              <Field label="Change lots"><Input className="w-24" inputMode="numeric" value={editLots} onChange={(e) => setEditLots(e.target.value.replace(/\D/g, ''))} placeholder={String(a.lots)} /></Field>
              <Button size="sm" variant="secondary" disabled={!editLots} onClick={() => api(`/applications/${id}`, { method: 'PATCH', body: { lots: Number(editLots) } }).then(() => { setEditLots(''); reload(); }).catch((e) => setErr(e.message))}>Update</Button>
            </div>
          )}
          <div className="mt-2"><ErrorBox error={err} /></div>
        </Card>
        <Card title="Funds and allotment">
          <KV items={[
            ['Fund block', a.fundBlock ? <Status key="b" value={a.fundBlock.status} /> : 'Not requested'], ['Blocked amount', a.fundBlock ? formatINR(a.fundBlock.amountPaise) : '—'],
            ['Block confirmed', fmtDate(a.fundBlock?.confirmedAt, true)], ['Released', fmtDate(a.fundBlock?.releasedAt, true)],
            ['Shares allotted', a.allotment ? String(a.allotment.allottedQty) : '—'], ['Allotment cost', a.allotment ? formatINR(a.allotment.costPaise) : '—'],
            ['Shares credited', a.allotment ? String(a.allotment.creditedQty) : '—'],
          ]} />
          <p className="mt-3 text-[11px] text-muted">A confirmed block lowers available funds but is not a debit. Only the actual allotment cost is posted to the ledger, once.</p>
        </Card>
      </div>

      <Card title="Status history">
        {!hist.data ? <Loading /> : (
          <ol className="space-y-3 border-l-2 border-line pl-4">
            {hist.data.map((e) => (
              <li key={e.id} className="text-sm">
                <div><span className="text-xs font-semibold text-muted">{label(e.kind)}</span> · {label(e.fromStatus)} → <span className="font-medium">{label(e.toStatus)}</span></div>
                <div className="text-xs text-muted">{fmtDate(e.createdAt, true)} · {e.createdBy?.name ?? 'System'} · {label(e.source)}{e.externalRef ? ` · ref ${e.externalRef}` : ''}</div>
                {e.note && <div className="text-xs">{e.note}</div>}
              </li>
            ))}
          </ol>
        )}
      </Card>
      {action && <ActionModal app={a} action={action} onClose={() => setAction(null)} onDone={() => { setAction(null); reload(); }} />}
    </div>
  );
}
