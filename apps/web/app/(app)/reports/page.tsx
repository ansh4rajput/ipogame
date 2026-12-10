'use client';

import { useState } from 'react';
import { Download, Eye } from 'lucide-react';
import { api, download, Paged } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { Button, Card, ErrorBox, Field, Input, Loading, Modal, Notice, PageHeader, Select, Status } from '@/components/ui';

interface R { id: string; group: string; title: string; available: boolean; permitted: boolean }
interface Preview { title: string; headers: string[]; rows: (string | number | null)[][]; totalRows: number; totals?: (string | number | null)[] }

export default function ReportsPage() {
  const { data, loading } = useApi<R[]>('/reports');
  const ipos = useApi<Paged<{ id: string; name: string }>>('/ipos', { pageSize: 100 });
  const fms = useApi<{ items: { id: string; name: string }[] }>('/financial-managers');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [ipoId, setIpoId] = useState('');
  const [fmId, setFmId] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const filters = { from: from || undefined, to: to ? `${to}T23:59:59` : undefined, ipoId: ipoId || undefined, financialManagerId: fmId || undefined };

  async function exp(id: string, format: 'xlsx' | 'csv') {
    setBusy(id + format);
    setError(null);
    try {
      await download(`/reports/${id}/export`, { ...filters, format });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (loading && !data) return <Loading />;
  const groups = [...new Set(data!.map((r) => r.group))];
  return (
    <div className="space-y-4">
      <PageHeader title="Reports" subtitle={`${data!.length} reports · exports include title, filters, generation time and your name. Identity numbers stay masked.`} />
      <Card title="Filters (apply where relevant)">
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          <Field label="IPO"><Select value={ipoId} onChange={(e) => setIpoId(e.target.value)} placeholder="All IPOs" options={(ipos.data?.items ?? []).map((i) => ({ value: i.id, label: i.name }))} /></Field>
          <Field label="Financial Manager"><Select value={fmId} onChange={(e) => setFmId(e.target.value)} placeholder="All" options={(fms.data?.items ?? []).map((i) => ({ value: i.id, label: i.name }))} /></Field>
        </div>
      </Card>
      <ErrorBox error={error} />
      {groups.map((g) => (
        <Card key={g} title={`${g} reports`} pad={false}>
          <table className="tbl">
            <tbody>
              {data!.filter((r) => r.group === g).map((r) => (
                <tr key={r.id}>
                  <td className="w-24 font-mono text-xs">{r.id}</td>
                  <td className="font-medium">{r.title}</td>
                  <td className="w-[340px] text-right">
                    {!r.available ? <Status value="UPCOMING" text="Later phase" /> : !r.permitted ? <span className="text-xs text-muted">Not available for your role</span> : (
                      <span className="inline-flex gap-1">
                        <Button size="sm" variant="ghost" onClick={() => api<Preview>(`/reports/${r.id}/preview`, { query: filters }).then(setPreview).catch((e) => setError(e.message))}><Eye size={13} /> Preview</Button>
                        <Button size="sm" variant="secondary" loading={busy === r.id + 'xlsx'} onClick={() => exp(r.id, 'xlsx')}><Download size={13} /> Excel</Button>
                        <Button size="sm" variant="secondary" loading={busy === r.id + 'csv'} onClick={() => exp(r.id, 'csv')}><Download size={13} /> CSV</Button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ))}
      <Notice>For a PDF, open Preview and use your browser&apos;s Print → Save as PDF.</Notice>
      {preview && (
        <Modal open wide onClose={() => setPreview(null)} title={`${preview.title} — first ${Math.min(200, preview.totalRows)} of ${preview.totalRows} rows`}>
          <div className="max-h-[60vh] overflow-auto">
            <table className="tbl">
              <thead><tr>{preview.headers.map((h) => <th key={h}>{h}</th>)}</tr></thead>
              <tbody>
                {preview.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={typeof c === 'number' ? 'num' : ''}>{typeof c === 'number' ? c.toLocaleString('en-IN') : c}</td>)}</tr>)}
                {preview.totals && <tr className="font-semibold">{preview.totals.map((c, j) => <td key={j} className={typeof c === 'number' ? 'num' : ''}>{typeof c === 'number' ? c.toLocaleString('en-IN') : c}</td>)}</tr>}
              </tbody>
            </table>
          </div>
        </Modal>
      )}
    </div>
  );
}
