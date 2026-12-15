import { BadRequestException, Body, Controller, Get, Module, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { Prisma } from '@ipo/database';
import { applicationAmount, rupeesToPaise } from '@ipo/shared';
import { z } from 'zod';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../common/access.service';
import { AuthUser, CurrentUser, isAdmin } from '../common/auth-user';
import { paginate, parse, zPage } from '../common/validation';
import { parseCsv } from '../common/csv';
import { ApplicationsService } from './applications.service';

const BID = ['DRAFT', 'PREPARED', 'SUBMITTED', 'ACCEPTED', 'REJECTED', 'CANCELLED', 'EXTERNAL_UNKNOWN'] as const;
const MANDATE = ['NOT_REQUESTED', 'PENDING_APPROVAL', 'APPROVED', 'BLOCK_CONFIRMED', 'FAILED', 'RELEASE_EXPECTED', 'RELEASED', 'DEBITED'] as const;
const ALLOT = ['AWAITING_RESULT', 'ALLOTTED', 'PARTIALLY_ALLOTTED', 'NOT_ALLOTTED', 'RECONCILIATION_PENDING', 'CONFIRMED'] as const;

const zPrice = z.union([z.number(), z.string()]).transform((v) => rupeesToPaise(v)).optional();

const appInclude = {
  investor: { select: { id: true, code: true, fullName: true, panMasked: true, assignedManager: { select: { id: true, name: true } } } },
  ipo: { select: { id: true, name: true, status: true, lotSize: true } },
  bankAccount: { select: { id: true, bankName: true, accountMasked: true } },
  sharedPool: { select: { id: true, upiId: true } },
  fundBlock: true,
  allotment: true,
} satisfies Prisma.IpoApplicationInclude;

@Controller()
export class ApplicationsController {
  constructor(
    private prisma: PrismaService,
    private access: AccessService,
    private audit: AuditService,
    private apps: ApplicationsService,
  ) {}

  @Get('applications')
  async list(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    const q = parse(
      zPage.extend({
        ipoId: z.string().optional(),
        bidStatus: z.enum(BID).optional(),
        mandateStatus: z.enum(MANDATE).optional(),
        allotmentStatus: z.enum(ALLOT).optional(),
        financialManagerId: z.string().optional(),
        managerId: z.string().optional(),
        sharedPoolId: z.string().optional(),
        batchId: z.string().optional(),
      }),
      query,
    );
    const where: Prisma.IpoApplicationWhereInput = {
      AND: [
        this.access.applicationWhere(user),
        {
          ipoId: q.ipoId,
          bidStatus: q.bidStatus,
          mandateStatus: q.mandateStatus,
          allotmentStatus: q.allotmentStatus,
          batchId: q.batchId,
          sharedPoolId: q.sharedPoolId,
          ...(q.financialManagerId ? { fundingBank: { financialManagerId: q.financialManagerId } } : {}),
        },
        q.managerId && isAdmin(user) ? { investor: { assignedManagerId: q.managerId } } : {},
        q.q
          ? {
              OR: [
                { code: { contains: q.q, mode: 'insensitive' } },
                { externalRef: { contains: q.q, mode: 'insensitive' } },
                { investor: { fullName: { contains: q.q, mode: 'insensitive' } } },
                { investor: { code: { contains: q.q, mode: 'insensitive' } } },
              ],
            }
          : {},
      ],
    };
    const [items, total, totals] = await Promise.all([
      this.prisma.ipoApplication.findMany({ where, include: appInclude, orderBy: { createdAt: 'desc' }, ...paginate(q.page, q.pageSize) }),
      this.prisma.ipoApplication.count({ where }),
      this.prisma.ipoApplication.aggregate({ where, _sum: { amountPaise: true } }),
    ]);
    return { items, total, page: q.page, pageSize: q.pageSize, totalAmountPaise: Number(totals._sum.amountPaise ?? 0) };
  }

  @Get('applications/:id')
  async get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const app = await this.prisma.ipoApplication.findFirst({
      where: { id, ...this.access.applicationWhere(user) },
      include: { ...appInclude, preparedBy: { select: { name: true } }, batch: { select: { code: true } } },
    });
    if (!app) throw new NotFoundException('Application not found');
    return app;
  }

  @Post('applications/draft')
  async draft(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const b = parse(
      z.object({ ipoId: z.string(), investorId: z.string(), lots: z.coerce.number().int().min(1).default(1), bidPrice: zPrice, bankAccountId: z.string().optional() }),
      body,
    );
    await this.access.assertInvestor(user, b.investorId);
    return this.prisma.$transaction((tx) =>
      this.apps.createApplication(tx, user, { investorId: b.investorId, ipoId: b.ipoId, lots: b.lots, bidPricePaise: b.bidPrice, bankAccountId: b.bankAccountId }),
    );
  }

  @Patch('applications/:id')
  async update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ lots: z.coerce.number().int().min(1).optional(), bidPrice: zPrice, externalRef: z.string().trim().optional() }), body);
    const app = await this.get(user, id);
    return this.prisma.$transaction(async (tx) => {
      const data: Prisma.IpoApplicationUpdateInput = {};
      if (b.lots !== undefined || b.bidPrice !== undefined) {
        if (app.bidStatus !== 'DRAFT' && app.bidStatus !== 'PREPARED') throw new BadRequestException('Only draft or prepared applications can be edited');
        const ipo = await tx.ipoIssue.findUniqueOrThrow({ where: { id: app.ipoId } });
        const price = b.bidPrice ?? Number(app.bidPricePaise);
        if (price < Number(ipo.priceBandLowPaise) || price > Number(ipo.priceBandHighPaise)) throw new BadRequestException('Bid price must be within the price band');
        const amt = applicationAmount(b.lots ?? app.lots, ipo.lotSize, price);
        Object.assign(data, { lots: b.lots ?? app.lots, quantity: amt.quantity, bidPricePaise: BigInt(price), amountPaise: BigInt(amt.amountPaise) });
      }
      if (b.externalRef !== undefined) data.externalRef = b.externalRef;
      await tx.ipoApplication.update({ where: { id }, data });
      await this.audit.log(user, 'application.updated', 'IpoApplication', id, { before: app, after: data }, tx);
      return this.apps.revalidate(tx, user, id);
    });
  }

  @Post('applications/:id/revalidate')
  async revalidate(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.get(user, id);
    return this.prisma.$transaction((tx) => this.apps.revalidate(tx, user, id));
  }

  @Post('applications/:id/status-events')
  async statusEvent(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(
      z.object({
        kind: z.enum(['BID', 'MANDATE']),
        toStatus: z.string(),
        externalRef: z.string().trim().optional(),
        note: z.string().trim().optional(),
        idempotencyKey: z.string().min(8).optional(),
      }),
      body,
    );
    await this.get(user, id);
    return this.apps.applyStatusEvent(user, id, { ...b, source: 'MANUAL' });
  }

  /** Apply the same status change to many applications (e.g. after a bulk submission on IPO Premium). */
  @Post('applications/bulk-status')
  async bulkStatus(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const b = parse(z.object({ ids: z.array(z.string()).min(1).max(1000), kind: z.enum(['BID', 'MANDATE']), toStatus: z.string(), note: z.string().optional() }), body);
    const allowed = await this.prisma.ipoApplication.findMany({ where: { id: { in: b.ids }, ...this.access.applicationWhere(user) }, select: { id: true, code: true } });
    const results: { id: string; code: string; ok: boolean; error?: string; duplicate?: boolean }[] = [];
    for (const a of allowed) {
      try {
        const r = await this.apps.applyStatusEvent(user, a.id, { kind: b.kind, toStatus: b.toStatus, note: b.note, source: 'MANUAL' });
        results.push({ id: a.id, code: a.code, ok: true, duplicate: r.duplicate });
      } catch (e) {
        const resp = (e as { response?: { message?: string } }).response;
        results.push({ id: a.id, code: a.code, ok: false, error: resp?.message ?? (e as Error).message });
      }
    }
    return { processed: results.length, ok: results.filter((r) => r.ok).length, results };
  }

  /** Import a bid/mandate status report (CSV with columns: application, kind, status, externalRef). */
  @Post('applications/status-import')
  async statusImport(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const { csv } = parse(z.object({ csv: z.string().min(1).max(5_000_000) }), body);
    const { rows } = parseCsv(csv);
    const codes = rows.map((r) => r.application);
    const apps = await this.prisma.ipoApplication.findMany({ where: { code: { in: codes }, ...this.access.applicationWhere(user) }, select: { id: true, code: true } });
    const byCode = new Map(apps.map((a) => [a.code, a.id]));
    const results = [];
    for (const [i, r] of rows.entries()) {
      const id = byCode.get(r.application);
      if (!id) {
        results.push({ row: i + 2, ok: false, error: `Unknown application ${r.application}` });
        continue;
      }
      try {
        const kind = (r.kind || 'BID').toUpperCase() as 'BID' | 'MANDATE';
        const out = await this.apps.applyStatusEvent(user, id, { kind, toStatus: r.status.toUpperCase(), externalRef: r.externalRef, source: 'IMPORT' });
        results.push({ row: i + 2, ok: true, duplicate: out.duplicate });
      } catch (e) {
        const resp = (e as { response?: { message?: string } }).response;
        results.push({ row: i + 2, ok: false, error: resp?.message ?? (e as Error).message });
      }
    }
    return { total: rows.length, ok: results.filter((r) => r.ok).length, results };
  }

  @Get('applications/:id/history')
  async history(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.get(user, id);
    return this.prisma.applicationStatusEvent.findMany({ where: { applicationId: id }, orderBy: { createdAt: 'asc' }, include: { createdBy: { select: { name: true } } } });
  }

  // ─────────── batches ───────────

  @Post('application-batches')
  async createBatch(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const b = parse(
      z.object({ ipoId: z.string(), investorIds: z.array(z.string()).max(1000), financialManagerId: z.string().min(1), sharedPoolId: z.string().min(1), allPoolAccounts: z.boolean().optional(), lots: z.coerce.number().int().min(1).default(1), bidPrice: zPrice, note: z.string().optional() }),
      body,
    );
    if (b.allPoolAccounts && !b.sharedPoolId) throw new BadRequestException('Choose a shared pool');
    if (!b.allPoolAccounts && !b.investorIds.length) throw new BadRequestException('Select at least one account');
    return this.prisma.$transaction(
      async (tx) => {
        const pool = await tx.defaultUpi.findFirst({ where: { id: b.sharedPoolId, isActive: true, approvalStatus: 'APPROVED', financialBankAccount: { isActive: true, financialManagerId: b.financialManagerId, financialManager: { isActive: true, ...(isAdmin(user) ? {} : { loginId: user.id }) } } }, include: { financialBankAccount: { include: { financialManager: true } } } });
        const loginId = pool?.financialBankAccount?.financialManager.loginId;
        if (!loginId) throw new BadRequestException('Choose an approved pool belonging to the selected financial manager');
        const accounts = await tx.investor.findMany({ where: {
          ...this.access.investorWhere(user),
          assignedManagerId: loginId,
          id: b.allPoolAccounts ? undefined : { in: b.investorIds },
          ...(b.sharedPoolId ? { status: 'ACTIVE', bankAccounts: { some: { isPrimary: true, isActive: true, sharedUpiId: b.sharedPoolId, sharedUpi: { isActive: true } } } } : {}),
        }, select: { id: true }, orderBy: { id: 'asc' } });
        if (!accounts.length || (!b.allPoolAccounts && accounts.length !== new Set(b.investorIds).size)) throw new BadRequestException('Selection changed. Refresh and check the assigned accounts and pool.');
        const code = await this.prisma.nextCode(tx, 'BAT', 4);
        const batch = await tx.applicationBatch.create({ data: { code, ipoId: b.ipoId, createdById: user.id, note: b.note } });
        const results = [];
        for (const { id: investorId } of accounts) {
          const r = await this.apps.createApplication(tx, user, { investorId, ipoId: b.ipoId, lots: b.lots, bidPricePaise: b.bidPrice, batchId: batch.id, sharedPoolId: b.sharedPoolId });
          results.push({ investorId, applicationId: r.application.id, code: r.application.code, created: r.created, status: r.application.bidStatus, issues: r.issues });
        }
        await this.audit.log(user, 'batch.created', 'ApplicationBatch', batch.id, { after: { code, count: results.length } }, tx);
        return {
          batch,
          summary: {
            requested: results.length,
            prepared: results.filter((r) => r.created && r.status === 'PREPARED').length,
            heldForReview: results.filter((r) => r.created && r.status === 'DRAFT').length,
            skippedExisting: results.filter((r) => !r.created).length,
          },
          results,
        };
      },
      { timeout: 120_000 },
    );
  }

  @Get('application-batches')
  async batches(@CurrentUser() user: AuthUser) {
    return this.prisma.applicationBatch.findMany({
      where: isAdmin(user) ? {} : { createdById: user.id },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { ipo: { select: { name: true } }, _count: { select: { applications: true } } },
    });
  }

  @Get('application-batches/:id')
  async batch(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const batch = await this.prisma.applicationBatch.findUnique({ where: { id }, include: { ipo: { select: { name: true } } } });
    if (!batch) throw new NotFoundException('Batch not found');
    const applications = await this.prisma.ipoApplication.findMany({ where: { batchId: id, ...this.access.applicationWhere(user) }, include: appInclude });
    return { ...batch, applications };
  }

  @Post('application-batches/:id/validate')
  async validateBatch(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const apps = await this.prisma.ipoApplication.findMany({ where: { batchId: id, ...this.access.applicationWhere(user) }, select: { id: true } });
    const out = await this.prisma.$transaction(async (tx) => Promise.all(apps.map((a) => this.apps.revalidate(tx, user, a.id))), { timeout: 120_000 });
    return { prepared: out.filter((a) => a.bidStatus === 'PREPARED').length, held: out.filter((a) => a.bidStatus === 'DRAFT').length };
  }

  // ─────────── mandates ───────────

  @Get('mandates')
  async mandates(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    const q = parse(zPage.extend({ status: z.enum(MANDATE).optional(), ipoId: z.string().optional() }), query);
    const where: Prisma.IpoApplicationWhereInput = {
      AND: [this.access.applicationWhere(user), { mandateStatus: q.status ?? { not: 'NOT_REQUESTED' }, ipoId: q.ipoId }],
    };
    const [items, total] = await Promise.all([
      this.prisma.ipoApplication.findMany({ where, include: appInclude, orderBy: { updatedAt: 'desc' }, ...paginate(q.page, q.pageSize) }),
      this.prisma.ipoApplication.count({ where }),
    ]);
    return { items, total, page: q.page, pageSize: q.pageSize };
  }
}

@Controller()
export class AllotmentsController {
  constructor(
    private prisma: PrismaService,
    private access: AccessService,
    private audit: AuditService,
    private apps: ApplicationsService,
  ) {}

  @Get('allotments')
  async list(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    const q = parse(zPage.extend({ ipoId: z.string().optional(), status: z.enum(['ALLOTTED', 'NOT_ALLOTTED', 'FAILED']).optional() }), query);
    if (q.status === 'FAILED') {
      const where: Prisma.IpoApplicationWhereInput = { AND: [this.access.applicationWhere(user), { ipoId: q.ipoId, OR: [{ bidStatus: 'REJECTED' }, { mandateStatus: 'FAILED' }], ...(q.q ? { investor: { fullName: { contains: q.q, mode: 'insensitive' } } } : {}) }] };
      const [apps, total] = await Promise.all([this.prisma.ipoApplication.findMany({ where, include: { ...appInclude, ipo: true }, ...paginate(q.page, q.pageSize) }), this.prisma.ipoApplication.count({ where })]);
      return { items: apps.map(a => ({ id: a.id, appliedQty: a.quantity, allottedQty: 0, creditedQty: 0, issuePricePaise: a.bidPricePaise, costPaise: 0, status: 'FAILED', recordedAt: a.updatedAt, application: a })), total, page: q.page, pageSize: q.pageSize, totalShares: 0, totalCostPaise: 0 };
    }
    const where: Prisma.AllotmentWhereInput = {
      application: { AND: [this.access.applicationWhere(user), { ipoId: q.ipoId }, q.q ? { OR: [{ code: { contains: q.q, mode: 'insensitive' } }, { investor: { fullName: { contains: q.q, mode: 'insensitive' } } }] } : {}] },
      ...(q.status === 'ALLOTTED' ? { allottedQty: { gt: 0 } } : q.status === 'NOT_ALLOTTED' ? { allottedQty: 0 } : {}),
    };
    const [items, total, sums] = await Promise.all([
      this.prisma.allotment.findMany({
        where,
        orderBy: { recordedAt: 'desc' },
        include: {
          application: {
            select: {
              id: true,
              code: true,
              mandateStatus: true,
              investor: { select: { id: true, code: true, fullName: true } },
              ipo: { select: { id: true, name: true, listingDate: true, listingPricePaise: true } },
              fundBlock: { select: { status: true, amountPaise: true } },
            },
          },
        },
        ...paginate(q.page, q.pageSize),
      }),
      this.prisma.allotment.count({ where }),
      this.prisma.allotment.aggregate({ where, _sum: { allottedQty: true, costPaise: true } }),
    ]);
    return { items, total, page: q.page, pageSize: q.pageSize, totalShares: sums._sum.allottedQty ?? 0, totalCostPaise: Number(sums._sum.costPaise ?? 0) };
  }

  @Post('allotments')
  async record(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const b = parse(z.object({ applicationId: z.string(), allottedQty: z.coerce.number().int().min(0) }), body);
    const app = await this.prisma.ipoApplication.findFirst({ where: { id: b.applicationId, ...this.access.applicationWhere(user) } });
    if (!app) throw new NotFoundException('Application not found');
    return this.prisma.serializable((tx) => this.apps.recordAllotment(tx, user, b.applicationId, b.allottedQty));
  }

  /** Import a registrar allotment file: CSV columns application, allottedQty. Row-level errors are reported. */
  @Post('allotments/import')
  async import(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const { csv, fileName } = parse(z.object({ csv: z.string().min(1).max(5_000_000), fileName: z.string().optional() }), body);
    const { rows } = parseCsv(csv);
    const apps = await this.prisma.ipoApplication.findMany({ where: { code: { in: rows.map((r) => r.application) }, ...this.access.applicationWhere(user) }, select: { id: true, code: true } });
    const byCode = new Map(apps.map((a) => [a.code, a.id]));
    const run = await this.prisma.importRun.create({ data: { kind: 'ALLOTMENTS', fileName, totalRows: rows.length, okRows: 0, failedRows: 0, errors: [], createdById: user.id } });
    const errors: { row: number; error: string }[] = [];
    let ok = 0;
    for (const [i, r] of rows.entries()) {
      const id = byCode.get(r.application);
      const qty = Number(r.allottedQty);
      if (!id) errors.push({ row: i + 2, error: `Unknown application ${r.application}` });
      else if (!Number.isInteger(qty) || qty < 0) errors.push({ row: i + 2, error: 'allottedQty must be a whole number ≥ 0' });
      else {
        try {
          await this.prisma.serializable((tx) => this.apps.recordAllotment(tx, user, id, qty, run.id));
          ok++;
        } catch (e) {
          const resp = (e as { response?: { message?: string } }).response;
          errors.push({ row: i + 2, error: resp?.message ?? (e as Error).message });
        }
      }
    }
    await this.prisma.importRun.update({ where: { id: run.id }, data: { okRows: ok, failedRows: errors.length, errors } });
    await this.audit.log(user, 'allotment.imported', 'ImportRun', run.id, { after: { ok, failed: errors.length } });
    return { total: rows.length, imported: ok, errors };
  }

  @Post('allotments/:applicationId/confirm-debit')
  async confirmDebit(@CurrentUser() user: AuthUser, @Param('applicationId') id: string, @Body() body: unknown) {
    this.access.requireFinanceEntry(user);
    const b = parse(z.object({ reference: z.string().trim().optional() }), body ?? {});
    const app = await this.prisma.ipoApplication.findFirst({ where: { id, ...this.access.applicationWhere(user) } });
    if (!app) throw new NotFoundException('Application not found');
    return this.apps.confirmAllotmentDebit(user, id, b.reference);
  }

  @Post('allotments/:applicationId/confirm-release')
  async confirmRelease(@CurrentUser() user: AuthUser, @Param('applicationId') id: string) {
    const app = await this.prisma.ipoApplication.findFirst({ where: { id, ...this.access.applicationWhere(user) } });
    if (!app) throw new NotFoundException('Application not found');
    return this.apps.applyStatusEvent(user, id, { kind: 'MANDATE', toStatus: 'RELEASED', note: 'Bank confirmed unblocking' });
  }

  @Post('allotments/:applicationId/confirm-credit')
  async confirmCredit(@CurrentUser() user: AuthUser, @Param('applicationId') id: string, @Body() body: unknown) {
    const b = parse(z.object({ creditedQty: z.coerce.number().int().min(0) }), body);
    const app = await this.prisma.ipoApplication.findFirst({ where: { id, ...this.access.applicationWhere(user) } });
    if (!app) throw new NotFoundException('Application not found');
    return this.apps.confirmCredit(user, id, b.creditedQty);
  }

  @Get('holdings')
  async holdings(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    const q = parse(zPage, query);
    const where: Prisma.HoldingWhereInput = {
      investor: this.access.investorWhere(user),
      ...(q.q ? { OR: [{ symbol: { contains: q.q, mode: 'insensitive' } }, { investor: { fullName: { contains: q.q, mode: 'insensitive' } } }] } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.holding.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        include: { investor: { select: { id: true, code: true, fullName: true } }, ipo: { select: { name: true, listingPricePaise: true } } },
        ...paginate(q.page, q.pageSize),
      }),
      this.prisma.holding.count({ where }),
    ]);
    return { items, total, page: q.page, pageSize: q.pageSize };
  }
}

@Module({ providers: [ApplicationsService], controllers: [ApplicationsController, AllotmentsController], exports: [ApplicationsService] })
export class ApplicationsModule {}
