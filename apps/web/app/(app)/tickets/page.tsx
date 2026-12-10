'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Plus } from 'lucide-react';
import { api, Paged } from '@/lib/api';
import { useApi, useDebounced } from '@/lib/hooks';
import { fmtDate, label } from '@/lib/format';
import { Button, Card, Empty, ErrorBox, Field, Input, Kpi, Loading, Modal, PageHeader, Pagination, SearchBox, Select, Status, Textarea } from '@/components/ui';

const CATEGORIES = ['BANK_ISSUE', 'DEMAT_LOGIN', 'PAN_KYC', 'UPI_MANDATE', 'IPO_APPLICATION', 'ALLOTMENT', 'SHARE_TRANSFER', 'FINANCIAL_MISMATCH', 'OTHER'];
interface T { id: string; code: string; title: string; category: string; priority: string; status: string; updatedAt: string; investor: { id: string; code: string; fullName: string } | null; assignedTo: { name: string } | null; createdBy: { name: string }; _count: { comments: number } }

function Inner() {
  const sp = useSearchParams();
  const router = useRouter();
  const [status, setStatus] = useState('');
  const [active, setActive] = useState(true);
  const [category, setCategory] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [create, setCreate] = useState(sp.get('new') === '1');
  const dq = useDebounced(q);
  const { data, error, loading, reload } = useApi<Paged<T> & { counts: Record<string, number> }>('/tickets', { status, active: !status && active ? true : undefined, category, q: dq, page, pageSize: 50 });
  const c = data?.counts ?? {};
  return (
    <div className="space-y-4">
      <PageHeader title="Support tickets" actions={<Button onClick={() => setCreate(true)}><Plus size={14} /> New ticket</Button>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Kpi label="Open" value={c.OPEN ?? 0} tone={c.OPEN ? 'alert' : undefined} />
        <Kpi label="In progress" value={c.IN_PROGRESS ?? 0} />
        <Kpi label="Awaiting information" value={c.AWAITING_INFORMATION ?? 0} />
        <Kpi label="Resolved" value={c.RESOLVED ?? 0} tone="teal" />
        <Kpi label="Closed" value={c.CLOSED ?? 0} />
      </div>
      <Card pad={false}>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Ticket, title or holder" />
          <Select className="w-48" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} placeholder="Any status" options={['OPEN', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'RESOLVED', 'CLOSED'].map((v) => ({ value: v, label: label(v) }))} />
          <Select className="w-48" value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }} placeholder="Any category" options={CATEGORIES.map((v) => ({ value: v, label: label(v) }))} />
          {!status && <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Unresolved only</label>}
        </div>
        <ErrorBox error={error} />
        {loading && !data ? <Loading /> : !data?.items.length ? <Empty text="No tickets." /> : (
          <table className="tbl">
            <thead><tr><th>Ticket</th><th>Priority</th><th>Title</th><th>Account</th><th>Category</th><th>Assigned</th><th>Status</th><th className="num">Comments</th><th>Updated</th></tr></thead>
            <tbody>{data.items.map((t) => (
              <tr key={t.id}>
                <td><Link className="font-mono text-xs text-primary" href={`/tickets/${t.id}`}>{t.code}</Link></td>
                <td><Status value={t.priority} /></td>
                <td className="font-medium"><Link href={`/tickets/${t.id}`}>{t.title}</Link></td>
                <td className="text-xs">{t.investor ? <Link className="text-primary" href={`/accounts/${t.investor.id}`}>{t.investor.fullName}</Link> : '—'}</td>
                <td className="text-xs">{label(t.category)}</td>
                <td className="text-xs">{t.assignedTo?.name ?? '—'}</td>
                <td><Status value={t.status} /></td>
                <td className="num">{t._count.comments}</td>
                <td className="text-xs text-muted">{fmtDate(t.updatedAt)}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
        {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
      {create && <NewTicket investorId={sp.get('investorId') ?? undefined} onClose={() => setCreate(false)} onDone={(id) => { setCreate(false); reload(); router.push(`/tickets/${id}`); }} />}
    </div>
  );
}

function NewTicket({ investorId, onClose, onDone }: { investorId?: string; onClose: () => void; onDone: (id: string) => void }) {
  const [f, setF] = useState({ title: '', description: '', category: 'BANK_ISSUE', priority: 'MEDIUM' });
  const [acc, setAcc] = useState<{ id: string; fullName: string; code: string } | null>(null);
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const preset = useApi<{ id: string; fullName: string; code: string }>(investorId ? `/accounts/${investorId}` : null);
  const search = useApi<Paged<{ id: string; fullName: string; code: string }>>(dq ? '/accounts' : null, { q: dq, pageSize: 8 });
  const [error, setError] = useState<string | null>(null);
  const chosen = acc ?? preset.data;
  return (
    <Modal open onClose={onClose} title="New ticket" wide>
      <div className="space-y-3">
        <Field label="Account (optional)">
          {chosen ? (
            <div className="flex justify-between rounded-lg border border-line bg-slate-50 px-3 py-2 text-sm"><span>{chosen.fullName} · {chosen.code}</span><button className="text-xs text-primary" onClick={() => { setAcc(null); preset.setData(null); }}>Change</button></div>
          ) : (
            <>
              <Input placeholder="Search account" value={q} onChange={(e) => setQ(e.target.value)} />
              {search.data && <div className="mt-1 rounded border border-line">{search.data.items.map((a) => <button key={a.id} className="block w-full px-3 py-1.5 text-left text-xs hover:bg-blue-50" onClick={() => setAcc(a)}>{a.fullName} · {a.code}</button>)}</div>}
            </>
          )}
        </Field>
        <Field label="Title"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Category"><Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} options={CATEGORIES.map((v) => ({ value: v, label: label(v) }))} /></Field>
          <Field label="Priority"><Select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })} options={['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((v) => ({ value: v, label: label(v) }))} /></Field>
        </div>
        <Field label="Description"><Textarea rows={4} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <ErrorBox error={error} />
        <div className="flex justify-end"><Button disabled={f.title.length < 3 || f.description.length < 3} onClick={() => api<{ id: string }>('/tickets', { body: { ...f, investorId: chosen?.id } }).then((t) => onDone(t.id)).catch((e) => setError(e.message))}>Create ticket</Button></div>
      </div>
    </Modal>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><Inner /></Suspense>;
}
