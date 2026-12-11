import { Controller, Get, Module, Query } from '@nestjs/common';
import { Prisma } from '@ipo/database';
import { z } from 'zod';
import { PrismaService } from '../common/prisma.service';
import { AccessService } from '../common/access.service';
import { FinanceService } from '../finance/finance.service';
import { AuthUser, CurrentUser, isAdmin } from '../common/auth-user';
import { parse } from '../common/validation';

const ACTIVE_BIDS = ['PREPARED', 'SUBMITTED', 'ACCEPTED', 'EXTERNAL_UNKNOWN'] as const;

@Controller()
export class DashboardController {
  constructor(
    private prisma: PrismaService,
    private access: AccessService,
    private finance: FinanceService,
  ) {}

  @Get('dashboard/summary')
  async summary(@CurrentUser() user: AuthUser) {
    const inv = this.access.investorWhere(user);
    const app = this.access.applicationWhere(user);
    const [accounts, activeApps, allotments, tickets, sharesAgg, pendingCorrections, fmCount, bankCount, discrepancies, sharedUpi] = await Promise.all([
      this.prisma.investor.groupBy({ by: ['status'], where: inv, _count: true }),
      this.prisma.ipoApplication.count({ where: { ...app, bidStatus: { in: [...ACTIVE_BIDS] }, allotmentStatus: 'AWAITING_RESULT' } }),
      this.prisma.allotment.count({ where: { application: app, allottedQty: { gt: 0 } } }),
      this.prisma.ticket.count({ where: { ...this.access.ticketWhere(user), status: { in: ['OPEN', 'IN_PROGRESS', 'AWAITING_INFORMATION'] } } }),
      this.prisma.allotment.aggregate({ where: { application: app }, _sum: { allottedQty: true } }),
      this.prisma.correctionRequest.count({ where: { status: 'REQUESTED', ...(isAdmin(user) ? {} : { requestedById: user.id }) } }),
      isAdmin(user) ? this.prisma.financialManager.count({ where: { isActive: true } }) : Promise.resolve(null),
      this.prisma.bankAccount.count({ where: this.access.bankWhere(user) }),
      this.prisma.reconciliation.count({ where: { bankAccount: this.access.bankWhere(user), differencePaise: { not: 0 }, createdAt: { gte: new Date(Date.now() - 30 * 86400_000) } } }),
      this.prisma.investor.count({ where: { ...inv, bankAccounts: { some: { isPrimary: true, upiId: null, sharedUpiId: { not: null } } } } }),
    ]);
    const byStatus = Object.fromEntries(accounts.map((a) => [a.status, a._count]));
    const holdingsValue = await this.holdingsValue(user);

    let finance = null;
    if (user.canViewFinance) {
      const pos = await this.finance.totals(this.access.bankWhere(user));
      const credits = await this.prisma.ledgerEntry.aggregate({
        where: { bankAccount: this.access.bankWhere(user), amountPaise: { gt: 0 }, transaction: { type: { in: ['ADD_MONEY', 'OPENING_BALANCE'] }, reversedBy: null } },
        _sum: { amountPaise: true },
      });
      const debits = await this.prisma.ledgerEntry.aggregate({
        where: { bankAccount: this.access.bankWhere(user), transaction: { type: 'DEBIT_MONEY', reversedBy: null } },
        _sum: { amountPaise: true },
      });
      finance = { ...pos, totalInvested: Number(credits._sum.amountPaise ?? 0), externalDebits: Math.abs(Number(debits._sum.amountPaise ?? 0)) };
    }

    return {
      finance,
      accounts: { total: Object.values(byStatus).reduce((s, n) => s + n, 0), byStatus },
      activeApplications: activeApps,
      allotments,
      totalAllottedShares: sharesAgg._sum.allottedQty ?? 0,
      holdingsValuePaise: holdingsValue,
      unresolvedTickets: tickets,
      pendingCorrections,
      financialManagers: fmCount,
      bankAccounts: bankCount,
      recentDiscrepancies: discrepancies,
      onSharedDefaultUpi: sharedUpi,
    };
  }

  /** IPO-wise application, mandate and allotment overview. */
  @Get('dashboard/ipos')
  async ipos(@CurrentUser() user: AuthUser) {
    const app = this.access.applicationWhere(user);
    const ipos = await this.prisma.ipoIssue.findMany({ orderBy: [{ openDate: 'desc' }], take: 20, select: { id: true, name: true, status: true, openDate: true, closeDate: true } });
    const ids = ipos.map((i) => i.id);
    const [apps, allot, blocks, rejected, mandatesOk] = await Promise.all([
      this.prisma.ipoApplication.groupBy({ by: ['ipoId'], where: { ...app, ipoId: { in: ids }, bidStatus: { not: 'CANCELLED' } }, _count: true, _sum: { amountPaise: true } }),
      this.prisma.ipoApplication.groupBy({ by: ['ipoId'], where: { ...app, ipoId: { in: ids }, allotmentStatus: { in: ['ALLOTTED', 'PARTIALLY_ALLOTTED', 'CONFIRMED'] } }, _count: true }),
      this.prisma.fundBlock.groupBy({ by: ['status'], where: { application: { ...app, ipoId: { in: ids } }, status: { in: ['PENDING', 'CONFIRMED', 'RELEASE_EXPECTED'] } }, _sum: { amountPaise: true } }),
      this.prisma.ipoApplication.groupBy({ by: ['ipoId'], where: { ...app, ipoId: { in: ids }, bidStatus: 'REJECTED' }, _count: true }),
      this.prisma.ipoApplication.groupBy({ by: ['ipoId'], where: { ...app, ipoId: { in: ids }, mandateStatus: { in: ['BLOCK_CONFIRMED', 'APPROVED', 'DEBITED', 'RELEASE_EXPECTED', 'RELEASED'] } }, _count: true }),
    ]);
    const m = <T extends { ipoId: string }>(arr: T[]) => new Map(arr.map((a) => [a.ipoId, a]));
    const appsM = m(apps), allotM = m(allot), rejM = m(rejected), mandM = m(mandatesOk);
    const perIpoBlocks = await this.prisma.fundBlock.groupBy({
      by: ['applicationId'],
      where: { application: { ...app, ipoId: { in: ids } }, status: { in: ['CONFIRMED', 'RELEASE_EXPECTED'] } },
      _sum: { amountPaise: true },
    });
    const appIpo = await this.prisma.ipoApplication.findMany({ where: { id: { in: perIpoBlocks.map((b) => b.applicationId) } }, select: { id: true, ipoId: true } });
    const appToIpo = new Map(appIpo.map((a) => [a.id, a.ipoId]));
    const blockedByIpo = new Map<string, number>();
    for (const b of perIpoBlocks) {
      const ipoId = appToIpo.get(b.applicationId)!;
      blockedByIpo.set(ipoId, (blockedByIpo.get(ipoId) ?? 0) + Number(b._sum.amountPaise ?? 0));
    }
    return {
      blocksByStatus: Object.fromEntries(blocks.map((b) => [b.status, Number(b._sum.amountPaise ?? 0)])),
      items: ipos.map((i) => {
        const count = appsM.get(i.id)?._count ?? 0;
        const allotted = allotM.get(i.id)?._count ?? 0;
        return {
          ...i,
          applications: count,
          appliedAmountPaise: Number(appsM.get(i.id)?._sum.amountPaise ?? 0),
          allotments: allotted,
          allotmentRate: count ? Math.round((allotted / count) * 1000) / 10 : null,
          rejected: rejM.get(i.id)?._count ?? 0,
          mandatesApproved: mandM.get(i.id)?._count ?? 0,
          confirmedBlockedPaise: blockedByIpo.get(i.id) ?? 0,
        };
      }),
    };
  }

  /** Account Manager workload (Super Admin sees everyone, managers see themselves). */
  @Get('dashboard/managers')
  async managers(@CurrentUser() user: AuthUser) {
    const users = await this.prisma.user.findMany({
      where: isAdmin(user) ? { role: 'ACCOUNT_MANAGER' } : { id: user.id },
      select: { id: true, name: true, status: true, lastLoginAt: true },
      orderBy: { name: 'asc' },
    });
    return Promise.all(
      users.map(async (u) => {
        const scope = { investor: { assignedManagerId: u.id } };
        const [assigned, active, apps, pendingMandates, allotments, openTickets, corrections] = await Promise.all([
          this.prisma.investor.count({ where: { assignedManagerId: u.id } }),
          this.prisma.investor.count({ where: { assignedManagerId: u.id, status: 'ACTIVE' } }),
          this.prisma.ipoApplication.count({ where: scope }),
          this.prisma.ipoApplication.count({ where: { ...scope, mandateStatus: { in: ['PENDING_APPROVAL', 'APPROVED'] } } }),
          this.prisma.allotment.count({ where: { application: scope, allottedQty: { gt: 0 } } }),
          this.prisma.ticket.count({ where: { OR: [{ assignedToId: u.id }, scope], status: { in: ['OPEN', 'IN_PROGRESS', 'AWAITING_INFORMATION'] } } }),
          this.prisma.correctionRequest.count({ where: { requestedById: u.id, status: 'REQUESTED' } }),
        ]);
        return { ...u, assigned, active, applications: apps, pendingMandates, allotments, openTickets, pendingCorrections: corrections };
      }),
    );
  }

  /** Monthly money added vs debited (excludes internal transfers, which net to zero). */
  @Get('analytics/fund-movement')
  async fundMovement(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    this.access.requireFinanceView(user);
    const q = parse(z.object({ months: z.coerce.number().int().min(1).max(24).default(6) }), query);
    const since = new Date();
    since.setMonth(since.getMonth() - (q.months - 1), 1);
    since.setHours(0, 0, 0, 0);
    const scopeSql = isAdmin(user) ? Prisma.sql`` : Prisma.sql`AND i."assignedManagerId" = ${user.id}`;
    const rows = await this.prisma.$queryRaw<{ month: string; added: bigint; debited: bigint }[]>`
      SELECT to_char(date_trunc('month', t."txnDate"), 'YYYY-MM') AS month,
             COALESCE(SUM(CASE WHEN e."amountPaise" > 0 AND t.type IN ('ADD_MONEY','OPENING_BALANCE') THEN e."amountPaise" ELSE 0 END), 0) AS added,
             COALESCE(SUM(CASE WHEN e."amountPaise" < 0 AND t.type IN ('DEBIT_MONEY','ALLOTMENT_DEBIT') THEN -e."amountPaise" ELSE 0 END), 0) AS debited
      FROM "LedgerEntry" e
      JOIN "LedgerTransaction" t ON t.id = e."transactionId"
      JOIN "BankAccount" b ON b.id = e."bankAccountId"
      JOIN "Investor" i ON i.id = b."investorId"
      WHERE t."txnDate" >= ${since} ${scopeSql}
      GROUP BY 1 ORDER BY 1`;
    const map = new Map(rows.map((r) => [r.month, r]));
    const out = [];
    for (let k = 0; k < q.months; k++) {
      const d = new Date(since.getFullYear(), since.getMonth() + k, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const r = map.get(key);
      out.push({ month: key, addedPaise: Number(r?.added ?? 0), debitedPaise: Number(r?.debited ?? 0) });
    }
    return out;
  }

  /** Balances grouped by bank name. */
  @Get('analytics/bank-distribution')
  async bankDistribution(@CurrentUser() user: AuthUser) {
    this.access.requireFinanceView(user);
    const banks = await this.prisma.bankAccount.findMany({ where: this.access.bankWhere(user), select: { id: true, bankName: true } });
    const pos = await this.finance.positions({ id: { in: banks.map((b) => b.id) } });
    const groups = new Map<string, { bankName: string; accounts: number; ledgerBalance: number; confirmedBlock: number; available: number }>();
    for (const b of banks) {
      const p = pos.get(b.id)!;
      const g = groups.get(b.bankName) ?? { bankName: b.bankName, accounts: 0, ledgerBalance: 0, confirmedBlock: 0, available: 0 };
      g.accounts++;
      g.ledgerBalance += p.ledgerBalance;
      g.confirmedBlock += p.confirmedBlock;
      g.available += p.available;
      groups.set(b.bankName, g);
    }
    return [...groups.values()].sort((a, b) => b.ledgerBalance - a.ledgerBalance);
  }

  private async holdingsValue(user: AuthUser) {
    const holdings = await this.prisma.holding.findMany({
      where: { investor: this.access.investorWhere(user) },
      select: { quantity: true, avgCostPaise: true, ipo: { select: { listingPricePaise: true } } },
    });
    // Indicative only: listing price where known, otherwise cost.
    return holdings.reduce((s, h) => s + h.quantity * Number(h.ipo?.listingPricePaise ?? h.avgCostPaise), 0);
  }
}

@Module({ controllers: [DashboardController] })
export class DashboardModule {}
