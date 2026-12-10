import { BadRequestException, Controller, Get, Module, NotFoundException, Param, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import ExcelJS from 'exceljs';
import { Prisma } from '@ipo/database';
import { sumPositions } from '@ipo/shared';
import { z } from 'zod';
import { PrismaService } from '../common/prisma.service';
import { AccessService } from '../common/access.service';
import { AuditService } from '../audit/audit.service';
import { FinanceService } from '../finance/finance.service';
import { AuthUser, CurrentUser, isAdmin } from '../common/auth-user';
import { parse } from '../common/validation';
import { toCsv } from '../common/csv';

type Cell = string | number | null;
interface Table {
  headers: string[];
  rows: Cell[][];
  totals?: Cell[];
}
interface Filters {
  from?: Date;
  to?: Date;
  ipoId?: string;
  financialManagerId?: string;
}
interface ReportDef {
  id: string;
  group: 'Financial' | 'IPO and account' | 'Operational';
  title: string;
  finance?: boolean;
  adminOnly?: boolean;
  available?: boolean;
  run?: (user: AuthUser, f: Filters) => Promise<Table>;
}

const d = (x: Date | null | undefined) => (x ? x.toISOString().slice(0, 10) : '');
const MAX_ROWS = 50_000;

@Controller('reports')
export class ReportsController {
  private defs: ReportDef[];

  constructor(
    private prisma: PrismaService,
    private access: AccessService,
    private audit: AuditService,
    private finance: FinanceService,
  ) {
    this.defs = this.buildDefs();
  }

  @Get()
  catalog(@CurrentUser() user: AuthUser) {
    return this.defs.map((r) => ({
      id: r.id,
      group: r.group,
      title: r.title,
      available: r.available !== false,
      permitted: (!r.finance || user.canViewFinance) && (!r.adminOnly || isAdmin(user)),
    }));
  }

  @Get(':id/preview')
  async preview(@CurrentUser() user: AuthUser, @Param('id') id: string, @Query() query: unknown) {
    const { def, table } = await this.generate(user, id, query);
    return { id: def.id, title: def.title, headers: table.headers, rows: table.rows.slice(0, 200), totalRows: table.rows.length, totals: table.totals };
  }

  @Get(':id/export')
  async export(@CurrentUser() user: AuthUser, @Param('id') id: string, @Query() query: unknown, @Res() res: Response) {
    const format = parse(z.object({ format: z.enum(['csv', 'xlsx']).default('xlsx') }).passthrough(), query).format;
    const { def, table, filters } = await this.generate(user, id, query);
    const stamp = new Date();
    const filterText = Object.entries(filters)
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}=${v instanceof Date ? d(v) : v}`)
      .join('; ') || 'none';
    const meta = [
      [def.title],
      [`Generated ${stamp.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST by ${user.name}`],
      [`Filters: ${filterText}`],
      [`Data as recorded in the system at generation time. Identity numbers are masked.`],
    ];
    const fileBase = `${def.id}-${stamp.toISOString().slice(0, 10)}`;
    await this.audit.log(user, 'report.exported', 'Report', def.id, { after: { format, rows: table.rows.length, filters: filterText } });

    if (format === 'csv') {
      const body = toCsv(table.headers, [...table.rows, ...(table.totals ? [table.totals] : [])]);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${fileBase}.csv"`);
      res.send('﻿' + meta.map((m) => m[0]).join('\r\n') + '\r\n\r\n' + body);
      return;
    }
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Bulk IPO Management';
    const ws = wb.addWorksheet(def.id);
    meta.forEach((m, i) => {
      ws.addRow(m);
      ws.getRow(i + 1).font = i === 0 ? { bold: true, size: 14 } : { italic: true, color: { argb: 'FF555555' } };
    });
    ws.addRow([]);
    const header = ws.addRow(table.headers);
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.eachCell((c) => (c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14243B' } }));
    table.rows.forEach((r) => ws.addRow(r));
    if (table.totals) ws.addRow(table.totals).font = { bold: true };
    ws.columns.forEach((col, i) => {
      const max = Math.max(table.headers[i]?.length ?? 8, ...table.rows.slice(0, 500).map((r) => String(r[i] ?? '').length));
      col.width = Math.min(48, Math.max(10, max + 2));
    });
    ws.views = [{ state: 'frozen', ySplit: meta.length + 2 }];
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileBase}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  }

  private async generate(user: AuthUser, id: string, query: unknown) {
    const def = this.defs.find((r) => r.id === id);
    if (!def) throw new NotFoundException('Unknown report');
    if (def.available === false || !def.run) throw new BadRequestException('This report belongs to a later phase');
    if (def.finance) this.access.requireFinanceView(user);
    if (def.adminOnly && !isAdmin(user)) throw new BadRequestException('Only the Super Admin can run this report');
    const filters = parse(
      z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional(), ipoId: z.string().optional(), financialManagerId: z.string().optional() }).passthrough(),
      query,
    );
    const f: Filters = { from: filters.from, to: filters.to, ipoId: filters.ipoId, financialManagerId: filters.financialManagerId };
    const table = await def.run(user, f);
    if (table.rows.length > MAX_ROWS) table.rows = table.rows.slice(0, MAX_ROWS);
    return { def, table, filters: f };
  }

  // ─────────── report definitions ───────────

  private buildDefs(): ReportDef[] {
    const bankScope = (u: AuthUser, f: Filters): Prisma.BankAccountWhereInput => ({
      AND: [this.access.bankWhere(u), f.financialManagerId ? { financialManagerId: f.financialManagerId } : {}],
    });
    const dateRange = (f: Filters) => (f.from || f.to ? { gte: f.from, lte: f.to } : undefined);

    const ledgerReport = (types: Prisma.LedgerTransactionWhereInput['type']) => async (u: AuthUser, f: Filters): Promise<Table> => {
      const txns = await this.prisma.ledgerTransaction.findMany({
        where: { type: types, txnDate: dateRange(f), entries: { some: { bankAccount: bankScope(u, f) } } },
        orderBy: { txnDate: 'desc' },
        take: MAX_ROWS,
        include: {
          entries: { include: { bankAccount: { select: { bankName: true, accountMasked: true, investor: { select: { code: true, fullName: true } }, financialManager: { select: { name: true } } } } } },
          createdBy: { select: { name: true } },
        },
      });
      let total = 0;
      const rows: Cell[][] = [];
      for (const t of txns)
        for (const e of t.entries) {
          total += Number(e.amountPaise);
          rows.push([
            t.code, d(t.txnDate), t.type, e.bankAccount.investor.code, e.bankAccount.investor.fullName,
            `${e.bankAccount.bankName} ${e.bankAccount.accountMasked}`, e.bankAccount.financialManager?.name ?? '',
            Number(e.amountPaise) / 100, t.recipient ?? '', t.category ?? '', t.note ?? '', t.reference ?? '', t.createdBy.name,
          ]);
        }
      return {
        headers: ['Txn', 'Date', 'Type', 'Account', 'Holder', 'Bank', 'Financial Manager', 'Amount (₹)', 'Recipient', 'Category', 'Note', 'Reference', 'Entered by'],
        rows,
        totals: ['Total', '', '', '', '', '', '', total / 100, '', '', '', '', ''],
      };
    };

    const blockReport = (statuses: Prisma.FundBlockWhereInput['status']) => async (u: AuthUser, f: Filters): Promise<Table> => {
      const blocks = await this.prisma.fundBlock.findMany({
        where: { status: statuses, bankAccount: bankScope(u, f), application: f.ipoId ? { ipoId: f.ipoId } : undefined },
        orderBy: { updatedAt: 'desc' },
        take: MAX_ROWS,
        include: { application: { select: { code: true, ipo: { select: { name: true } }, investor: { select: { code: true, fullName: true } } } }, bankAccount: { select: { bankName: true, accountMasked: true } } },
      });
      const total = blocks.reduce((s, b) => s + Number(b.amountPaise), 0);
      return {
        headers: ['Application', 'IPO', 'Account', 'Holder', 'Bank', 'Block status', 'Amount (₹)', 'Confirmed at', 'Released at'],
        rows: blocks.map((b) => [b.application.code, b.application.ipo.name, b.application.investor.code, b.application.investor.fullName, `${b.bankAccount.bankName} ${b.bankAccount.accountMasked}`, b.status, Number(b.amountPaise) / 100, d(b.confirmedAt), d(b.releasedAt)]),
        totals: ['Total', '', '', '', '', '', total / 100, '', ''],
      };
    };

    return [
      {
        id: 'FIN-01', group: 'Financial', title: 'Total funding provided', finance: true,
        run: async (u, f) => {
          const fms = await this.prisma.financialManager.findMany({ orderBy: { name: 'asc' } });
          const rows: Cell[][] = [];
          let total = 0;
          for (const fm of fms) {
            const agg = await this.prisma.ledgerEntry.aggregate({
              where: { amountPaise: { gt: 0 }, bankAccount: { AND: [this.access.bankWhere(u), { financialManagerId: fm.id }] }, transaction: { type: { in: ['ADD_MONEY', 'OPENING_BALANCE'] }, txnDate: dateRange(f), reversedBy: null } },
              _sum: { amountPaise: true },
              _count: true,
            });
            const amt = Number(agg._sum.amountPaise ?? 0);
            total += amt;
            rows.push([fm.name, agg._count, amt / 100]);
          }
          return { headers: ['Financial Manager', 'Entries', 'Funds added (₹)'], rows, totals: ['Total', '', total / 100] };
        },
      },
      {
        id: 'FIN-02', group: 'Financial', title: 'Financial Manager-wise balances', finance: true,
        run: async (u) => {
          const fms = await this.prisma.financialManager.findMany({ orderBy: { name: 'asc' } });
          const all = [];
          const rows: Cell[][] = [];
          for (const fm of fms) {
            const p = await this.finance.totals({ AND: [this.access.bankWhere(u), { financialManagerId: fm.id }] });
            const banks = await this.prisma.bankAccount.count({ where: { AND: [this.access.bankWhere(u), { financialManagerId: fm.id }] } });
            all.push(p);
            rows.push([fm.name, banks, p.ledgerBalance / 100, p.pendingBlock / 100, p.confirmedBlock / 100, p.available / 100, p.projectedAvailable / 100]);
          }
          const t = sumPositions(all);
          return {
            headers: ['Financial Manager', 'Bank accounts', 'Ledger balance (₹)', 'Pending blocks (₹)', 'Confirmed blocks (₹)', 'Available (₹)', 'Projected available (₹)'],
            rows,
            totals: ['Total', '', t.ledgerBalance / 100, t.pendingBlock / 100, t.confirmedBlock / 100, t.available / 100, t.projectedAvailable / 100],
          };
        },
      },
      {
        id: 'FIN-03', group: 'Financial', title: 'Bank-wise balances', finance: true,
        run: async (u, f) => {
          const banks = await this.prisma.bankAccount.findMany({
            where: bankScope(u, f),
            include: { investor: { select: { code: true, fullName: true } }, financialManager: { select: { name: true } } },
            orderBy: { createdAt: 'asc' },
          });
          const pos = await this.finance.positions({ id: { in: banks.map((b) => b.id) } });
          const t = sumPositions([...pos.values()]);
          return {
            headers: ['Account', 'Holder', 'Bank', 'Account no.', 'IFSC', 'Financial Manager', 'Ledger balance (₹)', 'Confirmed blocks (₹)', 'Available (₹)'],
            rows: banks.map((b) => {
              const p = pos.get(b.id)!;
              return [b.investor.code, b.investor.fullName, b.bankName, b.accountMasked, b.ifsc, b.financialManager?.name ?? '', p.ledgerBalance / 100, p.confirmedBlock / 100, p.available / 100];
            }),
            totals: ['Total', '', '', '', '', '', t.ledgerBalance / 100, t.confirmedBlock / 100, t.available / 100],
          };
        },
      },
      { id: 'FIN-04', group: 'Financial', title: 'Add Money history', finance: true, run: ledgerReport({ in: ['ADD_MONEY', 'OPENING_BALANCE'] }) },
      { id: 'FIN-05', group: 'Financial', title: 'Debit Money history', finance: true, run: ledgerReport('DEBIT_MONEY') },
      { id: 'FIN-06', group: 'Financial', title: 'Internal bank transfers', finance: true, run: ledgerReport('INTERNAL_TRANSFER') },
      {
        id: 'FIN-07', group: 'Financial', title: 'Bank reconciliation', finance: true,
        run: async (u, f) => {
          const recs = await this.prisma.reconciliation.findMany({
            where: { bankAccount: bankScope(u, f), statementDate: dateRange(f) },
            orderBy: { statementDate: 'desc' },
            take: MAX_ROWS,
            include: { bankAccount: { select: { bankName: true, accountMasked: true, investor: { select: { code: true, fullName: true } } } }, createdBy: { select: { name: true } } },
          });
          return {
            headers: ['Statement date', 'Account', 'Holder', 'Bank', 'Statement (₹)', 'Ledger (₹)', 'Difference (₹)', 'Note', 'Recorded by'],
            rows: recs.map((r) => [d(r.statementDate), r.bankAccount.investor.code, r.bankAccount.investor.fullName, `${r.bankAccount.bankName} ${r.bankAccount.accountMasked}`, Number(r.statementBalancePaise) / 100, Number(r.ledgerBalancePaise) / 100, Number(r.differencePaise) / 100, r.note ?? '', r.createdBy.name]),
          };
        },
      },
      { id: 'FIN-08', group: 'Financial', title: 'Confirmed blocked funds', finance: true, run: blockReport('CONFIRMED') },
      { id: 'FIN-09', group: 'Financial', title: 'Pending mandates', finance: true, run: blockReport('PENDING') },
      { id: 'FIN-10', group: 'Financial', title: 'Expected and confirmed fund releases', finance: true, run: blockReport({ in: ['RELEASE_EXPECTED', 'RELEASED'] }) },
      {
        id: 'IPO-01', group: 'IPO and account', title: 'Individual account and application history',
        run: async (u, f) => {
          const apps = await this.prisma.ipoApplication.findMany({
            where: { ...this.access.applicationWhere(u), ipoId: f.ipoId, createdAt: dateRange(f) },
            orderBy: [{ investor: { code: 'asc' } }, { createdAt: 'desc' }],
            take: MAX_ROWS,
            include: { investor: { select: { code: true, fullName: true, panMasked: true } }, ipo: { select: { name: true } }, allotment: true },
          });
          return {
            headers: ['Account', 'Holder', 'PAN (masked)', 'IPO', 'Application', 'Amount (₹)', 'Bid status', 'Mandate', 'Allotment', 'Shares allotted', 'Date'],
            rows: apps.map((a) => [a.investor.code, a.investor.fullName, a.investor.panMasked, a.ipo.name, a.code, Number(a.amountPaise) / 100, a.bidStatus, a.mandateStatus, a.allotmentStatus, a.allotment?.allottedQty ?? '', d(a.createdAt)]),
          };
        },
      },
      {
        id: 'IPO-02', group: 'IPO and account', title: 'IPO application and bid status',
        run: async (u, f) => {
          const apps = await this.prisma.ipoApplication.findMany({
            where: { ...this.access.applicationWhere(u), ipoId: f.ipoId, createdAt: dateRange(f) },
            orderBy: { createdAt: 'desc' },
            take: MAX_ROWS,
            include: { investor: { select: { code: true, fullName: true, assignedManager: { select: { name: true } } } }, ipo: { select: { name: true } }, bankAccount: { select: { bankName: true, accountMasked: true } } },
          });
          const total = apps.reduce((s, a) => s + Number(a.amountPaise), 0);
          return {
            headers: ['Application', 'IPO', 'Account', 'Holder', 'Lots', 'Qty', 'Bid price (₹)', 'Amount (₹)', 'UPI ID', 'Bank', 'Bid status', 'Mandate', 'External ref', 'Account Manager'],
            rows: apps.map((a) => [a.code, a.ipo.name, a.investor.code, a.investor.fullName, a.lots, a.quantity, Number(a.bidPricePaise) / 100, Number(a.amountPaise) / 100, a.upiId ?? '', `${a.bankAccount.bankName} ${a.bankAccount.accountMasked}`, a.bidStatus, a.mandateStatus, a.externalRef ?? '', a.investor.assignedManager?.name ?? '']),
            totals: ['Total', '', '', '', '', '', '', total / 100, '', '', '', '', '', ''],
          };
        },
      },
      {
        id: 'IPO-03', group: 'IPO and account', title: 'IPO allotment results',
        run: async (u, f) => {
          const al = await this.prisma.allotment.findMany({
            where: { application: { ...this.access.applicationWhere(u), ipoId: f.ipoId }, recordedAt: dateRange(f) },
            orderBy: { recordedAt: 'desc' },
            take: MAX_ROWS,
            include: { application: { select: { code: true, ipo: { select: { name: true } }, investor: { select: { code: true, fullName: true } } } } },
          });
          const cost = al.reduce((s, a) => s + Number(a.costPaise), 0);
          const shares = al.reduce((s, a) => s + a.allottedQty, 0);
          return {
            headers: ['IPO', 'Application', 'Account', 'Holder', 'Applied qty', 'Allotted qty', 'Credited qty', 'Issue price (₹)', 'Cost (₹)', 'Status', 'Recorded'],
            rows: al.map((a) => [a.application.ipo.name, a.application.code, a.application.investor.code, a.application.investor.fullName, a.appliedQty, a.allottedQty, a.creditedQty, Number(a.issuePricePaise) / 100, Number(a.costPaise) / 100, a.status, d(a.recordedAt)]),
            totals: ['Total', '', '', '', '', shares, '', '', cost / 100, '', ''],
          };
        },
      },
      {
        id: 'IPO-04', group: 'IPO and account', title: 'Verified holdings and valuation',
        run: async (u) => {
          const hs = await this.prisma.holding.findMany({
            where: { investor: this.access.investorWhere(u) },
            take: MAX_ROWS,
            include: { investor: { select: { code: true, fullName: true } }, ipo: { select: { name: true, listingPricePaise: true } } },
          });
          return {
            headers: ['Account', 'Holder', 'Security', 'ISIN', 'Quantity', 'Avg cost (₹)', 'Cost value (₹)', 'Listing price (₹)', 'Indicative value (₹)', 'Indicative gain (₹)', 'Verified'],
            rows: hs.map((h) => {
              const cost = h.quantity * Number(h.avgCostPaise);
              const lp = h.ipo?.listingPricePaise ? Number(h.ipo.listingPricePaise) : null;
              const val = lp ? h.quantity * lp : null;
              return [h.investor.code, h.investor.fullName, h.ipo?.name ?? h.symbol, h.isin ?? '', h.quantity, Number(h.avgCostPaise) / 100, cost / 100, lp ? lp / 100 : '', val !== null ? val / 100 : '', val !== null ? (val - cost) / 100 : '', d(h.verifiedAt)];
            }),
          };
        },
      },
      { id: 'IPO-05', group: 'IPO and account', title: 'Gift transfer tracking', available: false },
      {
        id: 'IPO-06', group: 'IPO and account', title: 'Historical IPO research and performance',
        run: async (_u, f) => {
          const ipos = await this.prisma.ipoIssue.findMany({
            where: { openDate: dateRange(f) },
            orderBy: { openDate: 'desc' },
            include: { scores: { orderBy: { calculatedAt: 'desc' }, take: 1 }, subscriptions: { orderBy: { capturedAt: 'desc' }, take: 1 } },
          });
          return {
            headers: ['IPO', 'Status', 'Open', 'Close', 'Listing', 'Price band (₹)', 'Lot', 'Retail sub (x)', 'Total sub (x)', 'Research score', 'Listing price (₹)', 'Listing gain %'],
            rows: ipos.map((i) => {
              const hi = Number(i.priceBandHighPaise);
              const lp = i.listingPricePaise ? Number(i.listingPricePaise) : null;
              return [i.name, i.status, d(i.openDate), d(i.closeDate), d(i.listingDate), `${Number(i.priceBandLowPaise) / 100}–${hi / 100}`, i.lotSize, i.subscriptions[0] ? Number(i.subscriptions[0].retailX) : '', i.subscriptions[0] ? Number(i.subscriptions[0].totalX) : '', i.scores[0] ? Number(i.scores[0].score) : '', lp ? lp / 100 : '', lp ? Math.round(((lp - hi) / hi) * 10000) / 100 : ''];
            }),
          };
        },
      },
      {
        id: 'OPS-01', group: 'Operational', title: 'Account Manager activity', adminOnly: true,
        run: async (_u, f) => {
          const rows = await this.prisma.auditEvent.groupBy({ by: ['actorId', 'action'], where: { createdAt: dateRange(f), actorId: { not: null } }, _count: true });
          const users = await this.prisma.user.findMany({ select: { id: true, name: true, role: true } });
          const um = new Map(users.map((x) => [x.id, x]));
          return {
            headers: ['Employee', 'Role', 'Action', 'Count'],
            rows: rows.sort((a, b) => b._count - a._count).map((r) => [um.get(r.actorId!)?.name ?? '', um.get(r.actorId!)?.role ?? '', r.action, r._count]),
          };
        },
      },
      {
        id: 'OPS-02', group: 'Operational', title: 'Tickets, notes and audit activity',
        run: async (u, f) => {
          const ts = await this.prisma.ticket.findMany({
            where: { ...this.access.ticketWhere(u), createdAt: dateRange(f) },
            orderBy: { createdAt: 'desc' },
            take: MAX_ROWS,
            include: { investor: { select: { code: true, fullName: true } }, assignedTo: { select: { name: true } }, createdBy: { select: { name: true } }, _count: { select: { comments: true } } },
          });
          return {
            headers: ['Ticket', 'Title', 'Category', 'Priority', 'Status', 'Account', 'Holder', 'Assigned to', 'Created by', 'Comments', 'Created', 'Resolved', 'Resolution'],
            rows: ts.map((t) => [t.code, t.title, t.category, t.priority, t.status, t.investor?.code ?? '', t.investor?.fullName ?? '', t.assignedTo?.name ?? '', t.createdBy.name, t._count.comments, d(t.createdAt), d(t.resolvedAt), t.resolution ?? '']),
          };
        },
      },
    ];
  }
}

@Module({ controllers: [ReportsController] })
export class ReportsModule {}
