'use client';

import Link from 'next/link';
import { useState } from 'react';
import clsx from 'clsx';
import { api, Paged } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { fmtDate, label } from '@/lib/format';
import { Button, Card, Empty, Loading, PageHeader, Pagination } from '@/components/ui';

interface N { id: string; type: string; title: string; body: string | null; link: string | null; readAt: string | null; createdAt: string }

export default function NotificationsPage() {
  const [unread, setUnread] = useState(false);
  const [page, setPage] = useState(1);
  const { data, loading, reload } = useApi<Paged<N> & { unread: number }>('/notifications', { unread: unread || undefined, page, pageSize: 50 });
  const read = (id: string) => api(`/notifications/${id}/read`, { method: 'PATCH', body: {} }).then(reload);
  return (
    <div>
      <PageHeader title="Notifications" subtitle={data ? `${data.unread} unread` : undefined} actions={<Button variant="secondary" onClick={() => api('/notifications/read-all', { body: {} }).then(reload)}>Mark all as read</Button>} />
      <Card pad={false}>
        <div className="border-b border-line p-3"><label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={unread} onChange={(e) => { setUnread(e.target.checked); setPage(1); }} /> Unread only</label></div>
        {loading && !data ? <Loading /> : !data?.items.length ? <Empty text="You're all caught up." /> : (
          <ul className="divide-y divide-line">
            {data.items.map((n) => (
              <li key={n.id} className={clsx('flex items-start justify-between gap-3 px-4 py-3', !n.readAt && 'bg-blue-50/50')}>
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-muted">{label(n.type)}</div>
                  {n.link ? <Link href={n.link} onClick={() => !n.readAt && read(n.id)} className="text-sm font-medium text-navy hover:text-primary">{n.title}</Link> : <div className="text-sm font-medium">{n.title}</div>}
                  {n.body && <div className="text-xs text-slate-600">{n.body}</div>}
                  <div className="text-[11px] text-muted">{fmtDate(n.createdAt, true)}</div>
                </div>
                {!n.readAt && <button className="whitespace-nowrap text-xs text-primary" onClick={() => read(n.id)}>Mark read</button>}
              </li>
            ))}
          </ul>
        )}
        {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
    </div>
  );
}
