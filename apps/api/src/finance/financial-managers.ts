import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { Prisma } from '@ipo/database';
import { formatINR, maskAccountNumber } from '@ipo/shared';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../common/access.service';
import { AuthUser, CurrentUser, Roles } from '../common/auth-user';
import { paginate, parse, zDate, zPage, zRupees } from '../common/validation';
import { FinanceService } from './finance.service';

type Tx = Prisma.TransactionClient;

/**
 * Financial Managers and their OWN bank accounts (e.g. SBI, Mehsana, BoB).
 * This ledger is separate from individuals' bank accounts and from IPO blocks.
 */
@Controller('financial-managers')
export class FinancialManagersController {
  constructor(
    private prisma: PrismaService,
    private access: AccessService,
    private audit: AuditService,
    private finance: FinanceService,
  ) {}

  /** Balance per FM bank account. */
  private async balances(db: Tx | PrismaService, bankIds?: string[]) {
    const sums = await db.fmLedgerEntry.groupBy({
      by: ['financialBankAccountId'],
      where: bankIds ? { financialBankAccountId: { in: bankIds } } : {},
      _sum: { amountPaise: true },
    });
    return new Map(sums.map((s) => [s.financialBankAccountId, Number(s._sum.amountPaise ?? 0)]));
  }

  private async positions(banks: { id: string; isActive: boolean }[]) {
    const bankIds = banks.map(b => b.id);
    const [balances, applications] = await Promise.all([
      this.balances(this.prisma, bankIds),
      this.prisma.ipoApplication.findMany({ where: { fundingBankId: { in: bankIds } }, include: { fundBlock: true, allotment: true } }),
    ]);
    return new Map(banks.map(bank => {
      const apps = applications.filter(a => a.fundingBankId === bank.id);
      const heldPaise = apps.reduce((s, a) => s + (a.fundBlock && ['CONFIRMED', 'RELEASE_EXPECTED'].includes(a.fundBlock.status) ? Number(a.fundBlock.amountPaise) : 0), 0);
      const allottedPaise = apps.reduce((s, a) => s + (a.allotmentStatus === 'CONFIRMED' ? Number(a.allotment?.costPaise ?? 0) : 0), 0);
      const totalPaise = balances.get(bank.id) ?? 0;
      return [bank.id, { balancePaise: totalPaise, heldPaise, allottedPaise, bankBalancePaise: totalPaise - allottedPaise, availablePaise: totalPaise - allottedPaise - heldPaise, allottedCount: apps.filter(a => (a.allotment?.allottedQty ?? 0) > 0).length }];
    }));
  }

  @Get('options')
  async options(@CurrentUser() user: AuthUser) {
    return { items: await this.prisma.financialManager.findMany({ where: { isActive: true, ...(user.role === 'SUPER_ADMIN' ? {} : { loginId: user.id }) }, select: { id: true, name: true, loginId: true, bankAccounts: { where: { isActive: true }, select: { id: true, bankName: true, accountMasked: true } } }, orderBy: { name: 'asc' } }) };
  }

  @Get()
  async list(@CurrentUser() user: AuthUser) {
    this.access.requireFinanceView(user);
    const fms = await this.prisma.financialManager.findMany({
      where: user.role === 'SUPER_ADMIN' ? {} : { loginId: user.id },
      orderBy: { name: 'asc' },
      include: { bankAccounts: { orderBy: { createdAt: 'asc' } } },
    });
    const positions = await this.positions(fms.flatMap(fm => fm.bankAccounts));
    const items = fms.map((fm) => {
      const banks = fm.bankAccounts.map((b) => ({ ...b, ...positions.get(b.id)! }));
      return { ...fm, bankAccounts: banks, heldPaise: banks.reduce((s, b) => s + b.heldPaise, 0), allottedPaise: banks.reduce((s, b) => s + b.allottedPaise, 0), bankBalancePaise: banks.reduce((s, b) => s + b.bankBalancePaise, 0), availablePaise: banks.reduce((s, b) => s + b.availablePaise, 0), allottedCount: banks.reduce((s, b) => s + b.allottedCount, 0), totalPaise: banks.filter((b) => b.isActive).reduce((s, b) => s + b.balancePaise, 0) };
    });
    // Individuals' own funds and holdings, shown separately (not part of any Financial Manager).
    const individuals = await this.finance.totals(this.access.bankWhere(user));
    const holdings = await this.prisma.holding.findMany({
      where: { investor: this.access.investorWhere(user) },
      select: { quantity: true, avgCostPaise: true, ipo: { select: { listingPricePaise: true } } },
    });
    const holdingsValuePaise = holdings.reduce((s, h) => s + h.quantity * Number(h.ipo?.listingPricePaise ?? h.avgCostPaise), 0);
    return {
      items,
      totalPaise: items.reduce((s, x) => s + x.totalPaise, 0),
      individuals: { ...individuals, holdingsValuePaise },
    };
  }

  @Post()
  @Roles('SUPER_ADMIN')
  async create(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const b = parse(z.object({ name: z.string().trim().min(2), phone: z.string().trim().optional(), email: z.string().trim().email().optional(), notes: z.string().trim().optional() }), body);
    const fm = await this.prisma.financialManager.create({ data: b });
    await this.audit.log(user, 'financial_manager.created', 'FinancialManager', fm.id, { after: fm });
    return fm;
  }

  @Get('transactions')
  async transactions(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    this.access.requireFinanceView(user);
    const q = parse(zPage.extend({ financialManagerId: z.string().optional(), bankId: z.string().optional() }), query);
    const where: Prisma.FmLedgerTransactionWhereInput = {
      entries: {
        some: {
          financialBankAccount: {
            ...(user.role === 'SUPER_ADMIN' ? {} : { financialManager: { loginId: user.id } }),
            ...(q.financialManagerId ? { financialManagerId: q.financialManagerId } : {}),
            ...(q.bankId ? { id: q.bankId } : {}),
          },
        },
      },
      ...(q.q ? { OR: [{ code: { contains: q.q, mode: 'insensitive' } }, { note: { contains: q.q, mode: 'insensitive' } }, { recipient: { contains: q.q, mode: 'insensitive' } }, { reference: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.fmLedgerTransaction.findMany({
        where,
        orderBy: [{ txnDate: 'desc' }, { createdAt: 'desc' }],
        include: {
          entries: { include: { financialBankAccount: { select: { bankName: true, nickname: true, accountMasked: true, financialManager: { select: { name: true } } } } } },
          createdBy: { select: { name: true } },
          reversedBy: { select: { code: true } },
          reverses: { select: { code: true } },
        },
        ...paginate(q.page, q.pageSize),
      }),
      this.prisma.fmLedgerTransaction.count({ where }),
    ]);
    return { items, total, page: q.page, pageSize: q.pageSize };
  }

  @Get(':id')
  async get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    this.access.requireFinanceView(user);
    const fm = await this.prisma.financialManager.findFirst({ where: { id, ...(user.role === 'SUPER_ADMIN' ? {} : { loginId: user.id }) }, include: { bankAccounts: { orderBy: { createdAt: 'asc' } } } });
    if (!fm) throw new NotFoundException('Financial Manager not found');
    const positions = await this.positions(fm.bankAccounts);
    const banks = fm.bankAccounts.map((b) => ({ ...b, ...positions.get(b.id)! }));
    const activity = user.role === 'SUPER_ADMIN' && fm.loginId ? await this.activity(fm.loginId) : null;
    return { ...fm, activity, bankAccounts: banks, heldPaise: banks.reduce((s, b) => s + b.heldPaise, 0), allottedPaise: banks.reduce((s, b) => s + b.allottedPaise, 0), bankBalancePaise: banks.reduce((s, b) => s + b.bankBalancePaise, 0), availablePaise: banks.reduce((s, b) => s + b.availablePaise, 0), allottedCount: banks.reduce((s, b) => s + b.allottedCount, 0), totalPaise: banks.filter((b) => b.isActive).reduce((s, b) => s + b.balancePaise, 0) };
  }

  private async activity(loginId: string) {
    const investor = { assignedManagerId: loginId };
    const submitted: Prisma.IpoApplicationWhereInput = {
      investor,
      OR: [
        { bidStatus: { in: ['SUBMITTED', 'ACCEPTED'] } },
        { statusEvents: { some: { kind: 'BID', toStatus: { in: ['SUBMITTED', 'ACCEPTED'] } } } },
      ],
    };
    const [accounts, issues, blocks] = await Promise.all([
      this.prisma.investor.count({ where: investor }),
      this.prisma.ipoApplication.groupBy({ by: ['ipoId'], where: submitted, _count: true }),
      this.prisma.fundBlock.groupBy({ by: ['status'], where: { application: { investor } }, _count: true, _sum: { amountPaise: true } }),
    ]);
    return { accounts, ipos: issues.length, bids: issues.reduce((sum, issue) => sum + issue._count, 0),
      blocks: blocks.map((b) => ({ status: b.status, count: b._count, amount: Number(b._sum.amountPaise ?? 0) })) };
  }

  @Patch(':id')
  @Roles('SUPER_ADMIN')
  async update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ loginId: z.string().nullable().optional(), name: z.string().trim().min(2).optional(), phone: z.string().trim().nullable().optional(), email: z.string().trim().email().nullable().optional(), notes: z.string().trim().nullable().optional(), isActive: z.boolean().optional() }), body);
    if (b.loginId && !await this.prisma.user.findFirst({ where: { id: b.loginId, role: 'ACCOUNT_MANAGER', status: 'ACTIVE' } })) throw new BadRequestException('Choose an active account manager');
    if (b.loginId && await this.prisma.financialManager.findFirst({ where: { loginId: b.loginId, id: { not: id } } })) throw new BadRequestException('This login is linked to another financial manager');
    const before = await this.prisma.financialManager.findUniqueOrThrow({ where: { id } });
    const after = await this.prisma.financialManager.update({ where: { id }, data: b });
    await this.audit.log(user, 'financial_manager.updated', 'FinancialManager', id, { before, after });
    return after;
  }

  /** Add one of the Financial Manager's own bank accounts. */
  @Post(':id/banks')
  async addBank(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    this.access.requireFinanceEntry(user);
    const b = parse(
      z.object({
        bankName: z.string().trim().min(2, 'Bank name is required'),
        nickname: z.string().trim().max(30).optional(),
        accountNumber: z.string().trim().regex(/^\d{4,18}$/, 'Enter the account number (or at least its last 4 digits)'),
        ifsc: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'IFSC must look like SBIN0001234').optional().or(z.literal('').transform(() => undefined)),
      }),
      body,
    );
    await this.prisma.financialManager.findUniqueOrThrow({ where: { id } });
    const bank = await this.prisma.financialBankAccount.create({
      data: { financialManagerId: id, bankName: b.bankName, nickname: b.nickname, ifsc: b.ifsc, accountMasked: maskAccountNumber(b.accountNumber) },
    });
    await this.audit.log(user, 'fm_bank.created', 'FinancialManager', id, { after: bank });
    return bank;
  }

  @Patch('banks/:bankId')
  async updateBank(@CurrentUser() user: AuthUser, @Param('bankId') bankId: string, @Body() body: unknown) {
    this.access.requireFinanceEntry(user);
    const b = parse(z.object({ bankName: z.string().trim().min(2).optional(), nickname: z.string().trim().max(30).nullable().optional(), isActive: z.boolean().optional() }), body);
    const before = await this.prisma.financialBankAccount.findUniqueOrThrow({ where: { id: bankId } });
    if (b.isActive === false) {
      const bal = (await this.balances(this.prisma, [bankId])).get(bankId) ?? 0;
      const apps = await this.prisma.ipoApplication.count({ where: { fundingBankId: bankId, fundBlock: { status: { in: ['PENDING', 'CONFIRMED', 'RELEASE_EXPECTED'] } } } });
      if (apps || bal !== 0) throw new BadRequestException(`Move the remaining ${formatINR(bal)} out before closing this account`);
    }
    const after = await this.prisma.financialBankAccount.update({ where: { id: bankId }, data: b });
    await this.audit.log(user, 'fm_bank.updated', 'FinancialManager', before.financialManagerId, { before, after });
    return after;
  }

  // ─────────── money movements on FM banks (records of what happened at the bank) ───────────

  private async post(user: AuthUser, input: { type: string; lines: [string, number][]; txnDate: Date; idempotencyKey: string; category?: string; note?: string; recipient?: string; reference?: string; reversesId?: string; skipCheck?: boolean }) {
    return this.prisma.serializable(async (tx) => {
      const dup = await tx.fmLedgerTransaction.findUnique({ where: { idempotencyKey: input.idempotencyKey }, include: { entries: true } });
      if (dup) return { ...dup, duplicate: true };
      const banks = await tx.financialBankAccount.findMany({ where: { id: { in: input.lines.map((l) => l[0]) }, ...(user.role === 'SUPER_ADMIN' ? {} : { financialManager: { loginId: user.id } }) } });
      if (banks.length !== new Set(input.lines.map((l) => l[0])).size) throw new NotFoundException('Bank account not found');
      if (banks.some((b) => !b.isActive) && !input.skipCheck) throw new BadRequestException('Bank account is closed');
      if (!input.skipCheck) {
        const bal = await this.balances(tx, banks.map((b) => b.id));
        const funded = await tx.ipoApplication.findMany({ where: { fundingBankId: { in: banks.map(b => b.id) } }, include: { fundBlock: true, allotment: true } });
        for (const a of funded) {
          const held = a.fundBlock && ['CONFIRMED', 'RELEASE_EXPECTED'].includes(a.fundBlock.status) ? Number(a.fundBlock.amountPaise) : 0;
          const debit = a.allotmentStatus === 'CONFIRMED' ? Number(a.allotment?.costPaise ?? 0) : 0;
          bal.set(a.fundingBankId!, (bal.get(a.fundingBankId!) ?? 0) - held - debit);
        }
        for (const [id, amt] of input.lines) {
          if (amt < 0 && (bal.get(id) ?? 0) + amt < 0) {
            const b = banks.find((x) => x.id === id)!;
            throw new ConflictException(`Insufficient recorded balance in ${b.nickname ?? b.bankName}: available ${formatINR(bal.get(id) ?? 0)}`);
          }
        }
      }
      const code = await this.prisma.nextCode(tx, 'FMT', 6);
      const txn = await tx.fmLedgerTransaction.create({
        data: {
          code,
          type: input.type,
          txnDate: input.txnDate,
          category: input.category,
          note: input.note,
          recipient: input.recipient,
          reference: input.reference,
          idempotencyKey: input.idempotencyKey,
          reversesId: input.reversesId,
          createdById: user.id,
          entries: { create: input.lines.map(([financialBankAccountId, amt]) => ({ financialBankAccountId, amountPaise: BigInt(amt) })) },
        },
        include: { entries: true },
      });
      await this.audit.log(user, `fm_ledger.${input.type.toLowerCase()}`, 'FmLedgerTransaction', txn.id, { after: txn }, tx);
      return { ...txn, duplicate: false };
    });
  }

  @Post('funds/add')
  async addFunds(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    this.access.requireFinanceEntry(user);
    const b = parse(
      z.object({
        bankId: z.string(),
        amount: zRupees,
        txnDate: zDate.default(() => new Date()),
        category: z.string().trim().default('Add Money'),
        note: z.string().trim().min(1, 'Add a note describing the purpose'),
        reference: z.string().trim().optional(),
        idempotencyKey: z.string().min(8).default(() => randomUUID()),
      }),
      body,
    );
    return this.post(user, { type: 'ADD_MONEY', lines: [[b.bankId, b.amount]], txnDate: b.txnDate, idempotencyKey: b.idempotencyKey, category: b.category, note: b.note, reference: b.reference });
  }

  @Post('funds/debit')
  async debitFunds(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    this.access.requireFinanceEntry(user);
    const b = parse(
      z.object({
        bankId: z.string(),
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
    return this.post(user, { type: 'DEBIT_MONEY', lines: [[b.bankId, -b.amount]], txnDate: b.txnDate, idempotencyKey: b.idempotencyKey, category: b.purpose, recipient: b.recipient, note: b.note ?? b.purpose, reference: b.reference });
  }

  /** Move money between two Financial Manager bank accounts in one atomic transaction. */
  @Post('funds/transfer')
  async transfer(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    this.access.requireFinanceEntry(user);
    const b = parse(
      z.object({
        fromBankId: z.string(),
        toBankId: z.string(),
        amount: zRupees,
        txnDate: zDate.default(() => new Date()),
        note: z.string().trim().min(1, 'Add a note'),
        reference: z.string().trim().optional(),
        idempotencyKey: z.string().min(8).default(() => randomUUID()),
      }),
      body,
    );
    if (b.fromBankId === b.toBankId) throw new BadRequestException('Source and destination must differ');
    return this.post(user, { type: 'TRANSFER', lines: [[b.fromBankId, -b.amount], [b.toBankId, b.amount]], txnDate: b.txnDate, idempotencyKey: b.idempotencyKey, category: 'Internal transfer', note: b.note, reference: b.reference });
  }

  /** Super Admin correction: equal and opposite entries; the original stays visible. */
  @Post('transactions/:id/reverse')
  @Roles('SUPER_ADMIN')
  async reverse(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ reason: z.string().trim().min(5, 'Explain why') }), body);
    const orig = await this.prisma.fmLedgerTransaction.findUnique({ where: { id }, include: { entries: true, reversedBy: true } });
    if (!orig) throw new NotFoundException('Transaction not found');
    if (orig.reversedBy) throw new ConflictException('Already reversed');
    if (orig.reversesId) throw new BadRequestException('A reversal cannot itself be reversed');
    return this.post(user, {
      type: 'ADJUSTMENT',
      lines: orig.entries.map((e) => [e.financialBankAccountId, -Number(e.amountPaise)] as [string, number]),
      txnDate: new Date(),
      idempotencyKey: `fm-reversal:${orig.id}`,
      category: 'Reversal',
      note: `Reversal of ${orig.code}: ${b.reason}`,
      reversesId: orig.id,
      skipCheck: true,
    });
  }
}
