'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useApi } from '@/lib/hooks';
import { fmtDate, label } from '@/lib/format';
import { Button, Card, ErrorBox, KV, Loading, PageHeader, Select, Status, Textarea } from '@/components/ui';

interface Ticket {
  id: string; code: string; title: string; description: string; category: string; priority: string; status: string; resolution: string | null; createdAt: string; resolvedAt: string | null; closedAt: string | null;
  investor: { id: string; code: string; fullName: string } | null; assignedTo: { id: string; name: string } | null; createdBy: { id: string; name: string };
  comments: { id: string; body: string; createdAt: string; author: { name: string; role: string } }[];
  history: { id: string; fromStatus: string | null; toStatus: string; note: string | null; createdAt: string }[];
}

export default function TicketDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { isAdmin } = useAuth();
  const { data, error, loading, reload } = useApi<Ticket>(`/tickets/${id}`);
  const users = useApi<{ id: string; name: string; status: string }[]>(isAdmin ? '/users' : null);
  const [comment, setComment] = useState('');
  const [resolution, setResolution] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const run = (p: Promise<unknown>) => p.then(() => { setErr(null); reload(); }).catch((e) => setErr(e.message));

  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const t = data!;
  const activeT = ['OPEN', 'IN_PROGRESS', 'AWAITING_INFORMATION'].includes(t.status);

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <PageHeader back="/tickets" title={<span>{t.title}</span>} subtitle={<span className="flex items-center gap-2"><span className="font-mono">{t.code}</span><Status value={t.status} /><Status value={t.priority} /></span>} />
        <Card title="Description"><p className="whitespace-pre-wrap text-sm">{t.description}</p></Card>
        <Card title={`Comments (${t.comments.length})`}>
          <ul className="mb-4 space-y-3">
            {t.comments.map((c) => (
              <li key={c.id} className="rounded-lg bg-slate-50 p-3 text-sm">
                <p className="whitespace-pre-wrap">{c.body}</p>
                <div className="mt-1 text-xs text-muted">{c.author.name} ({label(c.author.role)}) · {fmtDate(c.createdAt, true)}</div>
              </li>
            ))}
          </ul>
          <Textarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Add a comment…" />
          <Button size="sm" className="mt-2" disabled={!comment.trim()} onClick={() => run(api(`/tickets/${id}/comments`, { body: { body: comment } }).then(() => setComment('')))}>Post comment</Button>
        </Card>
      </div>
      <div className="space-y-4">
        <Card title="Details">
          <KV items={[
            ['Account', t.investor ? <Link key="a" className="text-primary" href={`/accounts/${t.investor.id}`}>{t.investor.fullName} ({t.investor.code})</Link> : '—'],
            ['Category', label(t.category)], ['Assigned to', t.assignedTo?.name], ['Created by', t.createdBy.name], ['Created', fmtDate(t.createdAt, true)], ['Resolved', fmtDate(t.resolvedAt, true)],
          ]} />
          {t.resolution && <p className="mt-3 rounded bg-emerald-50 p-2 text-xs text-emerald-800">Resolution: {t.resolution}</p>}
        </Card>
        <Card title="Actions">
          <div className="space-y-3">
            {activeT && (
              <Select value={t.status} onChange={(e) => run(api(`/tickets/${id}`, { method: 'PATCH', body: { status: e.target.value } }))} options={['OPEN', 'IN_PROGRESS', 'AWAITING_INFORMATION'].map((v) => ({ value: v, label: label(v) }))} aria-label="Status" />
            )}
            {isAdmin && activeT && (
              <>
                <Select value={t.priority} onChange={(e) => run(api(`/tickets/${id}`, { method: 'PATCH', body: { priority: e.target.value } }))} options={['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((v) => ({ value: v, label: `${label(v)} priority` }))} aria-label="Priority" />
                <Select value={t.assignedTo?.id ?? ''} onChange={(e) => run(api(`/tickets/${id}`, { method: 'PATCH', body: { assignedToId: e.target.value || null } }))} placeholder="Unassigned" options={(users.data ?? []).filter((u) => u.status === 'ACTIVE').map((u) => ({ value: u.id, label: u.name }))} aria-label="Assignee" />
                <Textarea rows={2} value={resolution} onChange={(e) => setResolution(e.target.value)} placeholder="Resolution details" />
                <Button className="w-full" disabled={resolution.trim().length < 3} onClick={() => run(api(`/tickets/${id}/resolve`, { body: { resolution } }))}>Resolve</Button>
              </>
            )}
            {isAdmin && (t.status === 'RESOLVED' || activeT) && <Button variant="secondary" className="w-full" onClick={() => run(api(`/tickets/${id}/close`, { body: {} }))}>Close ticket</Button>}
            {isAdmin && !activeT && <Button variant="secondary" className="w-full" onClick={() => { const r = prompt('Reason for reopening?'); if (r) run(api(`/tickets/${id}/reopen`, { body: { reason: r } })); }}>Reopen</Button>}
            {!isAdmin && <p className="text-[11px] text-muted">Only the Super Admin can resolve or close tickets.</p>}
            <ErrorBox error={err} />
          </div>
        </Card>
        <Card title="History">
          <ol className="space-y-2 text-xs">{t.history.map((h) => <li key={h.id}>{fmtDate(h.createdAt, true)} — {h.fromStatus ? `${label(h.fromStatus)} → ` : ''}<span className="font-medium">{label(h.toStatus)}</span>{h.note ? ` · ${h.note}` : ''}</li>)}</ol>
        </Card>
      </div>
    </div>
  );
}
