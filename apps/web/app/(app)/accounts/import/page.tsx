'use client';

import { useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { fmtDate } from '@/lib/format';
import { Button, Card, ErrorBox, Kpi, Notice, PageHeader, Status } from '@/components/ui';

interface Preview { summary: { total: number; valid: number; invalid: number }; rows: { row: number; name: string; panMasked: string | null; errors: string[] }[] }
interface Result { totalRows: number; imported: number; failed: { row: number; errors: string[] }[] }

export default function ImportPage() {
  const [csv, setCsv] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const tpl = useApi<{ columns: string[]; example: string[] }>('/accounts/import/template');
  const history = useApi<{ id: string; fileName: string; totalRows: number; okRows: number; failedRows: number; createdAt: string; createdBy: { name: string } }[]>('/accounts/import/history');

  function downloadText(name: string, text: string) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv' }));
    a.download = name;
    a.click();
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setPreview(null);
    setResult(null);
    if (!/\.csv$/i.test(file.name)) {
      setError('Save your Excel sheet as CSV (File → Save As → CSV UTF-8) and upload that file.');
      return;
    }
    const text = await file.text();
    setCsv(text);
    setFileName(file.name);
    setBusy(true);
    try {
      setPreview(await api<Preview>('/accounts/import/preview', { body: { csv: text } }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!csv) return;
    setBusy(true);
    try {
      setResult(await api<Result>('/accounts/import/confirm', { body: { csv, fileName } }));
      setPreview(null);
      history.reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const errorReport = (rows: { row: number; errors: string[] }[]) =>
    downloadText('import-errors.csv', ['row,errors', ...rows.map((r) => `${r.row},"${r.errors.join('; ').replace(/"/g, '""')}"`)].join('\r\n'));

  return (
    <div className="max-w-5xl space-y-4">
      <PageHeader title="Bulk import accounts" back="/accounts" />
      <Card title="1. Download the template">
        <p className="mb-3 text-sm text-slate-600">Required columns: fullName, pan, mobile, clientId, bankName, accountNumber, ifsc. Optional: email, dateOfBirth (YYYY-MM-DD), address, broker, upiId, financialManager (name), assignedManagerEmail.</p>
        <Button variant="secondary" onClick={() => tpl.data && downloadText('accounts-template.csv', [tpl.data.columns.join(','), ...tpl.data.example].join('\r\n'))}>
          <Download size={14} /> Download CSV template
        </Button>
      </Card>
      <Card title="2. Upload and preview">
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-primary px-4 py-3 text-sm text-primary hover:bg-blue-50">
          <Upload size={16} /> Choose CSV file
          <input type="file" accept=".csv,text/csv" className="hidden" onChange={onFile} />
        </label>
        {fileName && <span className="ml-3 text-sm text-muted">{fileName}</span>}
        <div className="mt-3"><ErrorBox error={error} /></div>
        {busy && <p className="mt-3 text-sm text-muted">Checking every row…</p>}
      </Card>

      {preview && (
        <Card title="3. Review" actions={<div className="flex gap-2">{preview.summary.invalid > 0 && <Button size="sm" variant="secondary" onClick={() => errorReport(preview.rows.filter((r) => r.errors.length))}>Download error report</Button>}<Button size="sm" onClick={confirm} loading={busy} disabled={!preview.summary.valid}>Import {preview.summary.valid} valid rows</Button></div>}>
          <div className="mb-3 grid grid-cols-3 gap-3">
            <Kpi label="Rows in file" value={preview.summary.total} />
            <Kpi label="Valid" value={preview.summary.valid} tone="teal" />
            <Kpi label="With errors" value={preview.summary.invalid} tone={preview.summary.invalid ? 'alert' : undefined} />
          </div>
          {preview.summary.invalid > 0 && <Notice tone="warn">Rows with errors are not imported. Fix them in your file and upload again; already-imported rows will then show as duplicates.</Notice>}
          <div className="mt-3 max-h-[420px] overflow-auto rounded border border-line">
            <table className="tbl">
              <thead><tr><th>Row</th><th>Name</th><th>PAN</th><th>Result</th></tr></thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.row}>
                    <td>{r.row}</td>
                    <td>{r.name}</td>
                    <td className="font-mono text-xs">{r.panMasked ?? '—'}</td>
                    <td className="whitespace-normal">{r.errors.length ? <span className="text-xs text-alert">{r.errors.join('; ')}</span> : <Status value="ACTIVE" text="OK" />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {result && (
        <Notice tone={result.failed.length ? 'warn' : 'ok'}>
          Imported {result.imported} of {result.totalRows} rows.{' '}
          {result.failed.length > 0 && <button className="underline" onClick={() => errorReport(result.failed)}>Download the {result.failed.length} failed rows</button>}
        </Notice>
      )}

      <Card title="Import history" pad={false}>
        <table className="tbl">
          <thead><tr><th>Date</th><th>File</th><th>By</th><th className="num">Rows</th><th className="num">Imported</th><th className="num">Failed</th></tr></thead>
          <tbody>
            {history.data?.map((h) => (
              <tr key={h.id}><td>{fmtDate(h.createdAt, true)}</td><td>{h.fileName ?? '—'}</td><td>{h.createdBy.name}</td><td className="num">{h.totalRows}</td><td className="num">{h.okRows}</td><td className="num">{h.failedRows}</td></tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
