import { BadRequestException, Body, Controller, Get, Global, Module, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { LedgerTxnType, Prisma } from '@ipo/database';
import { reconciliationDifference, sumPositions } from '@ipo/shared';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../common/access.service';
import { NotificationsService } from '../notifications/notifications';
import { AuthUser, CurrentUser, isAdmin, Roles } from '../common/auth-user';
import { paginate, parse, zDate, zPage, zRupees } from '../common/validation';
import { FinanceService } from './finance.service';

const bankLabel = (b: { bankName: string; accountMasked: string }) => `${b.bankName} ${b.accountMasked.slice(-4)}`;

@Controller('financial-managers')
export class FinancialManagersController {
  constructor(
    private prisma: PrismaService,
    private finance: FinanceService,
    private access: AccessService,
    private audit: AuditService,
  ) {}

  /** All Financial Managers with consolidated positions (bank-level breakdown on detail). */
  @Get()
  async list(@CurrentUser() user: AuthUser) {
    this.access.requireFinanceView(user);
    const fms = await this.prisma.financialManager.findMany({ orderBy: { name: 'asc' } });
    const banks = await this.prisma.bankAccount.findMany({
      where: { ...this.access.bankWhere(user), financialManagerId: { not: null } },
      select: { id: true, financialManagerId: true },
    });
    const pos = await this.finance.positions({ id: { in: banks.map((b) => b.id) } });
    const rows = fms.map((fm) => {
      const mine = banks.filter((b) => b.financialManagerId === fm.id);
      return { ...fm, bankCount: mine.length, position: sumPositions(mine.map((b) => pos.get(b.id)!)) };
    });
    const visible = isAdmin(user) ? rows : rows.filter((r) => r.bankCount > 0);
    return { items: visible, total: sumPositions(visible.map((r) => r.position)) };
  }

  @Post()
  @Roles('SUPER_ADMIN')
  async create(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const b = parse(
      z.object({
        name: z.string().trim().min(2),
        phone: z.string().trim().optional(),
        email: z.string().trim().email().optional(),
        notes: z.string().trim().optional(),
      }),
      body,
    );
    const fm = await this.prisma.financialManager.create({ data: b });
    await this.audit.log(user, 'financial_manager.created', 'FinancialManager', fm.id, { after: fm });
    return fm;
  }

  @Get(':id')
  async get(@CurrentUser() user: AuthUser, @Param('id') id: string, @Query() query: unknown) {
    this.access.requireFinanceView(user);
    const q = parse(zPage.extend({ pageSize: z.coerce.number().int().min(1).max(500).default(100) }), query);
    const fm = await this.prisma.financialManager.findUnique({ where: { id } });
    if (!fm) throw new NotFoundException('Financial Manager not found');
    const where: Prisma.BankAccountWhereInput = {
      AND: [
        this.access.bankWhere(user),
        { financialManagerId: id },
        q.q
          ? {
              OR: [
                { bankName: { contains: q.q, mode: 'insensitive' } },
                { investor: { fullName: { contains: q.q, mode: 'insensitive' } } },
                { investor: { code: { contains: q.q, mode: 'insensitive' } } },
              ],
            }
          : {},
      ],
    };
    const [banks, totalBanks, totalPos] = await Promise.all([
      this.prisma.bankAccount.findMany({
        where,
        orderBy: [{ bankName: 'asc' }, { createdAt: 'asc' }],
        include: { investor: { select: { id: true, code: true, fullName: true } } },
        ...paginate(q.page, q.pageSize),
      }),
      this.prisma.bankAccount.count({ where }),
      this.finance.totals({ AND: [this.access.bankWhere(user), { financialManagerId: id }] }),
    ]);
    const pos = await this.finance.positions({ id: { in: banks.map((b) => b.id) } });
    // Bank-name groups (e.g. all SBI accounts) for the expandable view.
    const allBanks = await this.prisma.bankAccount.findMany({ where: { AND: [this.access.bankWhere(user), { financialManagerId: id }] }, select: { id: true, bankName: true } });
    const allPos = await this.finance.positions({ id: { in: allBanks.map((b) => b.id) } });
    const groups = new Map<string, string[]>();
    for (const b of allBanks) groups.set(b.bankName, [...(groups.get(b.bankName) ?? []), b.id]);
    const byBankName = [...groups.entries()]
      .map(([bankName, ids]) => ({ bankName, accounts: ids.length, position: sumPositions(ids.map((i) => allPos.get(i)!)) }))
      .sort((a, b) => b.position.ledgerBalance - a.position.ledgerBalance);
    return {
      ...fm,
      position: totalPos,
      byBankName,
      banks: { items: banks.map((b) => ({ ...b, position: pos.get(b.id) })), total: totalBanks, page: q.page, pageSize: q.pageSize },
    };
  }

  @Patch(':id')
  @Roles('SUPER_ADMIN')
  async update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(
      z.object({
        name: z.string().trim().min(2).optional(),
        phone: z.string().trim().nullable().optional(),
        email: z.string().trim().email().nullable().optional(),
        notes: z.string().trim().nullable().optional(),
        isActive: z.boolean().optional(),
      }),
      body,
    );
    const before = await this.prisma.financialManager.findUniqueOrThrow({ where: { id } });
    const after = await this.prisma.financialManager.update({ where: { id }, data: b });
    await this.audit.log(user, 'financial_manager.updated', 'FinancialManager', id, { before, after });
    return after;
  }

  /** Put existing investor bank accounts under this Financial Manager's oversight. */
  @Post(':id/banks')
  @Roles('SUPER_ADMIN')
  async attachBanks(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ bankAccountIds: z.array(z.string()).min(1).max(1000) }), body);
    await this.prisma.financialManager.findUniqueOrThrow({ where: { id } });
    const r = await this.prisma.bankAccount.updateMany({ where: { id: { in: b.bankAccountIds } }, data: { financialManagerId: id } });
    await this.audit.log(user, 'financial_manager.banks_attached', 'FinancialManager', id, { after: b });
    return { attached: r.count };
  }
}

@Controller('finance')
export class FinanceController {
  constructor(
    private prisma: PrismaService,
    private finance: FinanceService,
    private access: AccessService,
    private audit: AuditService,
    private notify: NotificationsService,
  ) {}

  @Get('summary')
  async summary(@CurrentUser() user: AuthUser) {
    this.access.requireFinanceView(user);
    const scope = this.access.bankWhere(user);
    const [position, added, debited, allotmentCost] = await Promise.all([
      this.finance.totals(scope),
      this.sumByType(user, ['ADD_MONEY', 'OPENING_BALANCE'], 'credit'),
      this.sumByType(user, ['DEBIT_MONEY'], 'debit'),
      this.sumByType(user, ['ALLOTMENT_DEBIT'], 'debit'),
    ]);
    return { ...position, totalInvested: added, externalDebits: debited, allotmentCost };
  }

  /** Bank accounts with positions — used for pickers and the bank-wise view. */
  @Get('banks')
  async banks(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    this.access.requireFinanceView(user);
    const q = parse(zPage.extend({ financialManagerId: z.string().optional(), investorId: z.string().optional() }), query);
    const where: Prisma.BankAccountWhereInput = {
      AND: [
        this.access.bankWhere(user),
        q.financialManagerId ? { financialManagerId: q.financialManagerId } : {},
        q.investorId ? { investorId: q.investorId } : {},
        q.q
          ? {
              OR: [
                { bankName: { contains: q.q, mode: 'insensitive' } },
                { accountMasked: { contains: q.q } },
                { investor: { fullName: { contains: q.q, mode: 'insensitive' } } },
                { investor: { code: { contains: q.q, mode: 'insensitive' } } },
              ],
            }
          : {},
      ],
    };
    const [items, total] = await Promise.all([
      this.prisma.bankAccount.findMany({
        where,
        include: { investor: { select: { id: true, code: true, fullName: true } }, financialManager: { select: { id: true, name: true } } },
        orderBy: { createdAt: 'asc' },
        ...paginate(q.page, q.pageSize),
      }),
      this.prisma.bankAccount.count({ where }),
    ]);
    const pos = await this.finance.positions({ id: { in: items.map((i) => i.id) } });
    return { items: items.map((i) => ({ ...i, position: pos.get(i.id) })), total, page: q.page, pageSize: q.pageSize };
  }

  /** Record money already received into a tracked bank (does not move real money). */
  @Post('add-money')
  async addMoney(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    this.access.requireFinanceEntry(user);
    const b = parse(
      z.object({
        bankAccountId: z.string(),
        amount: zRupees,
        txnDate: zDate.default(() => new Date()),
        category: z.enum(['Add Money', 'Opening Balance', 'Share Sale', 'Refund', 'Other Funding']).default('Add Money'),
        note: z.string().trim().min(1, 'Add a note describing the purpose'),
        reference: z.string().trim().optional(),
        idempotencyKey: z.string().min(8).default(() => randomUUID()),
      }),
      body,
    );
    await this.access.assertBank(user, b.bankAccountId);
    const { txn, duplicate } = await this.prisma.serializable((tx) =>
      this.finance.post(tx, user, {
        type: b.category === 'Opening Balance' ? 'OPENING_BALANCE' : 'ADD_MONEY',
        category: b.category,
        entries: [{ bankAccountId: b.bankAccountId, amountPaise: b.amount }],
        txnDate: b.txnDate,
        note: b.note,
        reference: b.reference,
        idempotencyKey: b.idempotencyKey,
      }),
    );
    return { ...txn, duplicate };
  }

  @Post('debit-money')
  async debitMoney(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    this.access.requireFinanceEntry(user);
    const b = parse(
      z.object({
        bankAccountId: z.string(),
        amount: zRupees,
        recipient: z.string().trim().min(1, 'Recipient is required'),
        purpose: z.string().trim().min(1, 'Purpose is required'),
        txnDate: zDate.default(() => new Date()),
        note: z.string().trim().optional(),
        reference: z.string().trim().optional(),
        idempotencyKey: z.string().min(8).default(() => randomUUID()),
      }),
      body,
    );
    await this.access.assertBank(user, b.bankAccountId);
    const { txn, duplicate } = await this.prisma.serializable((tx) =>
      this.finance.post(tx, user, {
        type: 'DEBIT_MONEY',
        category: b.purpose,
        recipient: b.recipient,
        entries: [{ bankAccountId: b.bankAccountId, amountPaise: -b.amount }],
        txnDate: b.txnDate,
        note: b.note ?? b.purpose,
        reference: b.reference,
        idempotencyKey: b.idempotencyKey,
      }),
    );
    return { ...txn, duplicate };
  }

  /** Movement between two bank accounts of the same investor, as one atomic transaction. */
  @Post('transfers')
  async transfer(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    this.access.requireFinanceEntry(user);
    const b = parse(
      z.object({
        fromBankAccountId: z.string(),
        toBankAccountId: z.string(),
        amount: zRupees,
        txnDate: zDate.default(() => new Date()),
        note: z.string().trim().min(1, 'Add a note'),
        reference: z.string().trim().optional(),
        idempotencyKey: z.string().min(8).default(() => randomUUID()),
      }),
      body,
    );
    if (b.fromBankAccountId === b.toBankAccountId) throw new BadRequestException('Source and destination must differ');
    const [from, to] = await Promise.all([
      this.access.assertBank(user, b.fromBankAccountId),
      this.access.assertBank(user, b.toBankAccountId),
    ]);
    if (from.investorId !== to.investorId) {
      throw new BadRequestException(
        'Internal transfers are only between accounts of the same account holder. Record a debit and a separate credit instead.',
      );
    }
    const { txn, duplicate } = await this.prisma.serializable((tx) =>
      this.finance.post(tx, user, {
        type: 'INTERNAL_TRANSFER',
        category: 'Internal transfer',
        entries: [
          { bankAccountId: from.id, amountPaise: -b.amount },
          { bankAccountId: to.id, amountPaise: b.amount },
        ],
        txnDate: b.txnDate,
        note: b.note,
        reference: b.reference,
        idempotencyKey: b.idempotencyKey,
      }),
    );
    return { ...txn, duplicate };
  }

  @Get('transactions')
  async transactions(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    this.access.requireFinanceView(user);
    const q = parse(
      zPage.extend({
        type: z.enum(['OPENING_BALANCE', 'ADD_MONEY', 'DEBIT_MONEY', 'INTERNAL_TRANSFER', 'ALLOTMENT_DEBIT', 'ADJUSTMENT']).optional(),
        bankAccountId: z.string().optional(),
        financialManagerId: z.string().optional(),
        investorId: z.string().optional(),
        from: zDate.optional(),
        to: zDate.optional(),
      }),
      query,
    );
    const entryScope: Prisma.LedgerEntryWhereInput = {
      bankAccount: {
        AND: [
          this.access.bankWhere(user),
          q.bankAccountId ? { id: q.bankAccountId } : {},
          q.financialManagerId ? { financialManagerId: q.financialManagerId } : {},
          q.investorId ? { investorId: q.investorId } : {},
        ],
      },
    };
    const where: Prisma.LedgerTransactionWhereInput = {
      type: q.type,
      txnDate: { gte: q.from, lte: q.to },
      entries: { some: entryScope },
      ...(q.q
        ? {
            OR: [
              { code: { contains: q.q, mode: 'insensitive' } },
              { note: { contains: q.q, mode: 'insensitive' } },
              { recipient: { contains: q.q, mode: 'insensitive' } },
              { reference: { contains: q.q, mode: 'insensitive' } },
              { category: { contains: q.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.ledgerTransaction.findMany({
        where,
        orderBy: [{ txnDate: 'desc' }, { createdAt: 'desc' }],
        include: {
          entries: {
            include: {
              bankAccount: {
                select: { id: true, bankName: true, accountMasked: true, investor: { select: { code: true, fullName: true } }, financialManager: { select: { name: true } } },
              },
            },
          },
          createdBy: { select: { name: true } },
          reversedBy: { select: { code: true } },
          reverses: { select: { code: true } },
        },
        ...paginate(q.page, q.pageSize),
      }),
      this.prisma.ledgerTransaction.count({ where }),
    ]);
    return { items, total, page: q.page, pageSize: q.pageSize };
  }

  // ─────────── reconciliation ───────────

  @Post('reconciliation')
  async reconcile(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    this.access.requireFinanceEntry(user);
    const b = parse(
      z.object({
        bankAccountId: z.string(),
        statementBalance: z.union([z.number(), z.string()]).transform((v) => Math.round(Number(String(v).replace(/[₹,\s]/g, '')) * 100)),
        statementDate: zDate.default(() => new Date()),
        note: z.string().trim().optional(),
      }),
      body,
    );
    if (!Number.isSafeInteger(b.statementBalance)) throw new BadRequestException('Invalid statement balance');
    const bank = await this.access.assertBank(user, b.bankAccountId);
    const pos = (await this.finance.positions({ id: bank.id })).get(bank.id)!;
    const diff = reconciliationDifference(b.statementBalance, pos.ledgerBalance);
    const rec = await this.prisma.reconciliation.create({
      data: {
        bankAccountId: bank.id,
        statementBalancePaise: BigInt(b.statementBalance),
        ledgerBalancePaise: BigInt(pos.ledgerBalance),
        differencePaise: BigInt(diff),
        statementDate: b.statementDate,
        note: b.note,
        createdById: user.id,
      },
    });
    await this.audit.log(user, 'reconciliation.recorded', 'BankAccount', bank.id, { after: rec });
    if (diff !== 0) await this.finance.alertDiscrepancy(bankLabel(bank), diff);
    return rec;
  }

  @Get('reconciliations')
  async reconciliations(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    this.access.requireFinanceView(user);
    const q = parse(zPage.extend({ onlyDifferences: z.coerce.boolean().optional() }), query);
    const where: Prisma.ReconciliationWhereInput = {
      bankAccount: this.access.bankWhere(user),
      ...(q.onlyDifferences ? { differencePaise: { not: 0 } } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.reconciliation.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        include: {
          bankAccount: { select: { bankName: true, accountMasked: true, investor: { select: { code: true, fullName: true } } } },
          createdBy: { select: { name: true } },
        },
        ...paginate(q.page, q.pageSize),
      }),
      this.prisma.reconciliation.count({ where }),
    ]);
    return { items, total, page: q.page, pageSize: q.pageSize };
  }

  // ─────────── corrections ───────────

  /** Anyone with finance access may request a correction; only the Super Admin applies it. */
  @Post('correction-requests')
  async requestCorrection(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    this.access.requireFinanceView(user);
    const b = parse(z.object({ transactionId: z.string(), reason: z.string().trim().min(5) }), body);
    const txn = await this.prisma.ledgerTransaction.findFirst({
      where: { id: b.transactionId, entries: { some: { bankAccount: this.access.bankWhere(user) } } },
    });
    if (!txn) throw new NotFoundException('Transaction not found');
    const cr = await this.prisma.correctionRequest.create({ data: { transactionId: txn.id, reason: b.reason, requestedById: user.id } });
    await this.audit.log(user, 'correction.requested', 'LedgerTransaction', txn.id, { after: cr });
    await this.notify.toAdmins({
      type: 'CORRECTION_REQUESTED',
      title: `Correction requested for ${txn.code}`,
      body: b.reason,
      link: '/finance/corrections',
    });
    return cr;
  }

  @Get('correction-requests')
  async corrections(@CurrentUser() user: AuthUser) {
    this.access.requireFinanceView(user);
    const rows = await this.prisma.correctionRequest.findMany({
      where: isAdmin(user) ? {} : { requestedById: user.id },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { requestedBy: { select: { name: true } }, reviewedBy: { select: { name: true } } },
    });
    const txns = await this.prisma.ledgerTransaction.findMany({
      where: { id: { in: rows.map((r) => r.transactionId) } },
      select: { id: true, code: true, type: true, note: true, entries: { select: { amountPaise: true } } },
    });
    const byId = new Map(txns.map((t) => [t.id, t]));
    return rows.map((r) => ({ ...r, transaction: byId.get(r.transactionId) }));
  }

  @Post('correction-requests/:id/approve')
  @Roles('SUPER_ADMIN')
  async approve(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ note: z.string().trim().optional() }), body ?? {});
    const cr = await this.prisma.correctionRequest.findUnique({ where: { id } });
    if (!cr || cr.status !== 'REQUESTED') throw new BadRequestException('Request is not pending');
    const result = await this.prisma.serializable(async (tx) => {
      const rev = await this.finance.reverse(tx, user, cr.transactionId, cr.reason);
      await tx.correctionRequest.update({
        where: { id },
        data: { status: 'APPROVED', reviewedById: user.id, reviewNote: b.note, reviewedAt: new Date() },
      });
      return rev.txn;
    });
    await this.notify.toUsers([cr.requestedById], { type: 'CORRECTION_APPROVED', title: 'Your correction request was approved', link: '/finance/transactions' });
    return result;
  }

  @Post('correction-requests/:id/reject')
  @Roles('SUPER_ADMIN')
  async reject(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ note: z.string().trim().min(1) }), body);
    const cr = await this.prisma.correctionRequest.findUnique({ where: { id } });
    if (!cr || cr.status !== 'REQUESTED') throw new BadRequestException('Request is not pending');
    const updated = await this.prisma.correctionRequest.update({
      where: { id },
      data: { status: 'REJECTED', reviewedById: user.id, reviewNote: b.note, reviewedAt: new Date() },
    });
    await this.audit.log(user, 'correction.rejected', 'LedgerTransaction', cr.transactionId, { after: updated });
    await this.notify.toUsers([cr.requestedById], { type: 'CORRECTION_REJECTED', title: 'Your correction request was rejected', body: b.note });
    return updated;
  }

  /** Super Admin adjustment entry (e.g. after reconciliation). Signed amount in rupees. */
  @Post('adjustments')
  @Roles('SUPER_ADMIN')
  async adjust(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const b = parse(
      z.object({
        bankAccountId: z.string(),
        direction: z.enum(['CREDIT', 'DEBIT']),
        amount: zRupees,
        note: z.string().trim().min(5, 'Explain the adjustment'),
        txnDate: zDate.default(() => new Date()),
        idempotencyKey: z.string().min(8).default(() => randomUUID()),
      }),
      body,
    );
    await this.access.assertBank(user, b.bankAccountId);
    const { txn } = await this.prisma.serializable((tx) =>
      this.finance.post(tx, user, {
        type: 'ADJUSTMENT',
        category: 'Super Admin adjustment',
        entries: [{ bankAccountId: b.bankAccountId, amountPaise: b.direction === 'CREDIT' ? b.amount : -b.amount }],
        txnDate: b.txnDate,
        note: b.note,
        idempotencyKey: b.idempotencyKey,
        skipFundsCheck: true,
      }),
    );
    return txn;
  }

  private async sumByType(user: AuthUser, types: LedgerTxnType[], side: 'credit' | 'debit') {
    const r = await this.prisma.ledgerEntry.aggregate({
      where: {
        bankAccount: this.access.bankWhere(user),
        amountPaise: side === 'credit' ? { gt: 0 } : { lt: 0 },
        transaction: { type: { in: types }, reversedBy: null },
      },
      _sum: { amountPaise: true },
    });
    return Math.abs(Number(r._sum.amountPaise ?? 0));
  }
}

@Global()
@Module({
  providers: [FinanceService],
  controllers: [FinancialManagersController, FinanceController],
  exports: [FinanceService],
})
export class FinanceModule {}
