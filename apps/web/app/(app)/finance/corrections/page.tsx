'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useApi } from '@/lib/hooks';
import { formatINR, fmtDate, label } from '@/lib/format';
import { Button, Card, Empty, ErrorBox, Loading, PageHeader, Status } from '@/components/ui';

interface CR {
  id: string; reason: string; status: string; createdAt: string; reviewNote: string | null;
  requestedBy: { name: string }; reviewedBy: { name: string } | null;
  transaction?: { code: string; type: string; note: string | null; entries: { amountPaise: number }[] };
}

export default function CorrectionsPage() {
  const { isAdmin } = useAuth();
  const { data, error, loading, reload } = useApi<CR[]>('/finance/correction-requests');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function act(id: string, action: 'approve' | 'reject') {
    const note = action === 'reject' ? prompt('Reason for rejecting?') : '';
    if (action === 'reject' && !note) return;
    setBusy(id);
    setErr(null);
    try {
      await api(`/finance/correction-requests/${id}/${action}`, { body: { note: note || undefined } });
      reload();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <PageHeader back="/finance/transactions" title="Correction requests" subtitle="Approving a request posts an equal and opposite reversal. The original entry stays visible." />
      <ErrorBox error={error ?? err} />
      <Card pad={false}>
        {loading && !data ? <Loading /> : !data?.length ? <Empty text="No correction requests." /> : (
          <table className="tbl">
            <thead><tr><th>Requested</th><th>Transaction</th><th className="num">Amount</th><th>Reason</th><th>By</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {data.map((c) => (
                <tr key={c.id}>
                  <td className="whitespace-nowrap">{fmtDate(c.createdAt, true)}</td>
                  <td className="font-mono text-xs">{c.transaction?.code}<div className="font-sans text-[11px] text-muted">{label(c.transaction?.type)}</div></td>
                  <td className="num">{c.transaction ? formatINR(c.transaction.entries.reduce((s, e) => s + e.amountPaise, 0)) : '—'}</td>
                  <td className="max-w-[300px] whitespace-normal text-xs">{c.reason}{c.reviewNote && <div className="text-muted">Review: {c.reviewNote}</div>}</td>
                  <td className="text-xs">{c.requestedBy.name}</td>
                  <td><Status value={c.status} /></td>
                  <td className="whitespace-nowrap">
                    {isAdmin && c.status === 'REQUESTED' && (
                      <span className="flex gap-1">
                        <Button size="sm" loading={busy === c.id} onClick={() => act(c.id, 'approve')}>Approve &amp; reverse</Button>
                        <Button size="sm" variant="secondary" onClick={() => act(c.id, 'reject')}>Reject</Button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
