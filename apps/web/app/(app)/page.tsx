'use client';

import Link from 'next/link';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useAuth } from '@/lib/auth';
import { useApi } from '@/lib/hooks';
import { formatINR, formatINRCompact, fmtDate, num } from '@/lib/format';
import { Card, ErrorBox, Kpi, Loading, PageHeader, Status } from '@/components/ui';

interface Summary {
  finance: null | { ledgerBalance: number; pendingBlock: number; confirmedBlock: number; releaseExpected: number; available: number; projectedAvailable: number; totalInvested: number; externalDebits: number };
  accounts: { total: number; byStatus: Record<string, number> };
  activeApplications: number;
  allotments: number;
  totalAllottedShares: number;
  holdingsValuePaise: number;
  unresolvedTickets: number;
  pendingCorrections: number;
  financialManagers: number | null;
  bankAccounts: number;
  recentDiscrepancies: number;
  onSharedDefaultUpi: number;
}
interface IpoRow { id: string; name: string; status: string; openDate: string; applications: number; allotments: number; allotmentRate: number | null; rejected: number; confirmedBlockedPaise: number }
interface Manager { id: string; name: string; assigned: number; active: number; applications: number; pendingMandates: number; allotments: number; openTickets: number; pendingCorrections: number }

const L = (p: number) => Math.round(p / 100 / 1e5); // paise → lakh for axis

export default function Dashboard() {
  const { user, isAdmin } = useAuth();
  const s = useApi<Summary>('/dashboard/summary');
  const ipos = useApi<{ items: IpoRow[] }>('/dashboard/ipos');
  const mgr = useApi<Manager[]>('/dashboard/managers');
  const flow = useApi<{ month: string; addedPaise: number; debitedPaise: number }[]>(user?.canViewFinance ? '/analytics/fund-movement' : null, { months: 6 });
  const banks = useApi<{ bankName: string; ledgerBalance: number; available: number; confirmedBlock: number }[]>(user?.canViewFinance ? '/analytics/bank-distribution' : null);

  if (s.loading && !s.data) return <Loading />;
  if (s.error) return <ErrorBox error={s.error} />;
  const d = s.data!;
  const f = d.finance;

  return (
    <div className="space-y-5">
      <PageHeader title={isAdmin ? 'IPO Management Dashboard' : `Welcome, ${user?.name}`} subtitle={isAdmin ? 'Organisation-wide overview' : 'Your assigned accounts'} />

      {f && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Kpi label="Total funds added" value={formatINRCompact(f.totalInvested)} hint="Opening balances + Add Money" />
          <Kpi label="Bank balance (ledger)" value={formatINRCompact(f.ledgerBalance)} />
          <Kpi label="Confirmed blocked" value={formatINRCompact(f.confirmedBlock)} tone="primary" hint={f.releaseExpected ? `${formatINRCompact(f.releaseExpected)} awaiting release` : undefined} />
          <Kpi label="Available funds" value={formatINRCompact(f.available)} tone="teal" />
          <Kpi label="Pending mandates" value={formatINRCompact(f.pendingBlock)} hint="Not yet blocked by bank" />
          <Kpi label="Projected available" value={formatINRCompact(f.projectedAvailable)} hint="After pending mandates" />
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <Kpi label="Individual accounts" value={num(d.accounts.total)} hint={`${num(d.accounts.byStatus.ACTIVE ?? 0)} active`} />
        <Kpi label="Active applications" value={num(d.activeApplications)} />
        <Kpi label="Allotments" value={num(d.allotments)} hint={`${num(d.totalAllottedShares)} shares`} />
        <Kpi label="Holdings value" value={formatINRCompact(d.holdingsValuePaise)} hint="Indicative" />
        <Kpi label="Unresolved tickets" value={num(d.unresolvedTickets)} tone={d.unresolvedTickets ? 'alert' : undefined} />
        <Kpi label="On shared default UPI" value={num(d.onSharedDefaultUpi)} hint="Need their own UPI ID before applying" tone={d.onSharedDefaultUpi ? 'alert' : undefined} />
        <Kpi label={isAdmin ? 'Discrepancies (30d)' : 'Pending corrections'} value={num(isAdmin ? d.recentDiscrepancies : d.pendingCorrections)} tone={(isAdmin ? d.recentDiscrepancies : d.pendingCorrections) ? 'alert' : undefined} />
      </div>

      {f && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="Monthly money movement" className="lg:col-span-2">
            <div className="h-64">
              <ResponsiveContainer>
                <BarChart data={(flow.data ?? []).map((r) => ({ month: r.month.slice(5) + '/' + r.month.slice(2, 4), Added: L(r.addedPaise), Debited: L(r.debitedPaise) }))}>
                  <CartesianGrid vertical={false} stroke="#eef2f6" />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} unit=" L" width={50} />
                  <Tooltip formatter={(v) => `₹${Number(v)} L`} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="Added" fill="#2563eb" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="Debited" fill="#94a3b8" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
          <Card title="Fund distribution">
            <div className="h-64">
              <ResponsiveContainer>
                <PieChart>
                  <Pie
                    dataKey="value"
                    data={[
                      { name: 'Available', value: Math.max(0, f.available) },
                      { name: 'Confirmed blocked', value: f.confirmedBlock },
                    ]}
                    innerRadius={55}
                    outerRadius={85}
                    paddingAngle={2}
                  >
                    <Cell fill="#0f766e" />
                    <Cell fill="#2563eb" />
                  </Pie>
                  <Tooltip formatter={(v) => formatINR(Number(v))} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </Card>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="IPO application overview" className="lg:col-span-2" pad={false} actions={<Link href="/ipos" className="text-xs text-primary">All IPOs</Link>}>
          {ipos.loading && !ipos.data ? (
            <Loading />
          ) : (
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>IPO</th>
                    <th>Status</th>
                    <th className="num">Applications</th>
                    <th className="num">Allotted</th>
                    <th className="num">Rate</th>
                    <th className="num">Rejected</th>
                    <th className="num">Blocked now</th>
                  </tr>
                </thead>
                <tbody>
                  {ipos.data?.items.map((i) => (
                    <tr key={i.id}>
                      <td>
                        <Link href={`/ipos/${i.id}`} className="font-medium text-primary">{i.name}</Link>
                        <div className="text-[11px] text-muted">Opens {fmtDate(i.openDate)}</div>
                      </td>
                      <td><Status value={i.status} /></td>
                      <td className="num">{num(i.applications)}</td>
                      <td className="num">{num(i.allotments)}</td>
                      <td className="num">{i.allotmentRate === null ? '—' : `${i.allotmentRate}%`}</td>
                      <td className="num">{num(i.rejected)}</td>
                      <td className="num">{formatINRCompact(i.confirmedBlockedPaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="px-3 py-2 text-[11px] text-muted">Past allotment rates do not predict future allotments.</p>
            </div>
          )}
        </Card>
        {f && (
          <Card title="Bank-wise balances" pad={false}>
            <table className="tbl">
              <thead>
                <tr>
                  <th>Bank</th>
                  <th className="num">Balance</th>
                  <th className="num">Available</th>
                </tr>
              </thead>
              <tbody>
                {banks.data?.map((b) => (
                  <tr key={b.bankName}>
                    <td className="max-w-[160px] truncate" title={b.bankName}>{b.bankName}</td>
                    <td className="num">{formatINRCompact(b.ledgerBalance)}</td>
                    <td className="num">{formatINRCompact(b.available)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </div>

      <Card title={isAdmin ? 'Account Manager performance' : 'Your workload'} pad={false}>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>Employee</th>
                <th className="num">Assigned</th>
                <th className="num">Active</th>
                <th className="num">Applications</th>
                <th className="num">Pending mandates</th>
                <th className="num">Allotments</th>
                <th className="num">Open tickets</th>
                <th className="num">Pending corrections</th>
              </tr>
            </thead>
            <tbody>
              {mgr.data?.map((m) => (
                <tr key={m.id}>
                  <td className="font-medium">{m.name}</td>
                  <td className="num">{num(m.assigned)}</td>
                  <td className="num">{num(m.active)}</td>
                  <td className="num">{num(m.applications)}</td>
                  <td className="num">{num(m.pendingMandates)}</td>
                  <td className="num">{num(m.allotments)}</td>
                  <td className="num">{num(m.openTickets)}</td>
                  <td className="num">{num(m.pendingCorrections)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
