import { BadRequestException, Body, Controller, Get, Module, Param, Patch, Post, Query } from '@nestjs/common';
import { Prisma } from '@ipo/database';
import { IFSC_REGEX, isValidPan, maskAccountNumber, maskPan, MOBILE_REGEX, UPI_REGEX } from '@ipo/shared';
import { z } from 'zod';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../common/access.service';
import { AuthUser, CurrentUser, isAdmin } from '../common/auth-user';
import { paginate, parse, zPage } from '../common/validation';
import { panHash } from '../common/pan-hash';
import { parseCsv } from '../common/csv';

const zAccountInput = z.object({
  fullName: z.string().trim().min(2, 'Name is required'),
  pan: z.string().trim().refine(isValidPan, 'PAN must look like ABCDE1234F'),
  mobile: z.string().trim().regex(MOBILE_REGEX, 'Enter a 10-digit Indian mobile number'),
  email: z.string().trim().email().optional().or(z.literal('').transform(() => undefined)),
  dateOfBirth: z.coerce.date().optional().or(z.literal('').transform(() => undefined)),
  address: z.string().trim().optional(),
  broker: z.string().trim().default('Angel One'),
  clientId: z.string().trim().min(2, 'Broker client ID is required'),
  boId: z.string().trim().optional(),
  bankName: z.string().trim().min(2, 'Bank name is required'),
  accountNumber: z.string().trim().regex(/^\d{9,18}$/, 'Bank account number must be 9–18 digits'),
  ifsc: z.string().trim().toUpperCase().regex(IFSC_REGEX, 'IFSC must look like SBIN0001234'),
  upiId: z.string().trim().regex(UPI_REGEX, 'Enter a valid UPI ID').optional().or(z.literal('').transform(() => undefined)),
  assignedManagerId: z.string().optional(),
  consentScope: z.string().trim().optional(),
});
type AccountInput = z.infer<typeof zAccountInput>;

const IMPORT_COLUMNS = [
  'fullName',
  'pan',
  'mobile',
  'email',
  'dateOfBirth',
  'address',
  'broker',
  'clientId',
  'bankName',
  'accountNumber',
  'ifsc',
  'upiId',
  'assignedManagerEmail',
];

@Controller('accounts')
export class AccountsController {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private access: AccessService,
  ) {}

  @Get()
  async list(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    const q = parse(
      zPage.extend({
        status: z.enum(['ACTIVE', 'FROZEN', 'SUSPENDED', 'CLOSED']).optional(),
        managerId: z.string().optional(),
        sharedPoolId: z.string().optional(),
        upi: z.enum(['own', 'shared', 'missing']).optional(),
        hasOpenTickets: z.coerce.boolean().optional(),
        sort: z.enum(['name', 'updated', 'code']).default('code'),
      }),
      query,
    );
    const where: Prisma.InvestorWhereInput = {
      AND: [
        this.access.investorWhere(user),
        q.status ? { status: q.status } : {},
        q.managerId && isAdmin(user) ? { assignedManagerId: q.managerId } : {},
        q.sharedPoolId ? { bankAccounts: { some: { isPrimary: true, ...(q.status === 'ACTIVE' ? { isActive: true } : {}), sharedUpiId: q.sharedPoolId } } } : {},
        q.upi === 'own' ? { bankAccounts: { some: { isPrimary: true, upiId: { not: null } } } } : {},
        q.upi === 'shared' ? { bankAccounts: { some: { isPrimary: true, sharedUpiId: { not: null } } } } : {},
        q.upi === 'missing' ? { bankAccounts: { some: { isPrimary: true, upiId: null, sharedUpiId: null } } } : {},
        q.hasOpenTickets ? { tickets: { some: { status: { in: ['OPEN', 'IN_PROGRESS', 'AWAITING_INFORMATION'] } } } } : {},
        q.q
          ? {
              OR: [
                { fullName: { contains: q.q, mode: 'insensitive' } },
                { code: { contains: q.q, mode: 'insensitive' } },
                { mobile: { contains: q.q } },
                { panMasked: { contains: q.q.toUpperCase() } },
                { demat: { clientId: { contains: q.q, mode: 'insensitive' } } },
              ],
            }
          : {},
      ],
    };
    const orderBy: Prisma.InvestorOrderByWithRelationInput =
      q.sort === 'name' ? { fullName: 'asc' } : q.sort === 'updated' ? { updatedAt: 'desc' } : { code: 'asc' };
    const [rows, total] = await Promise.all([
      this.prisma.investor.findMany({
        where,
        orderBy,
        ...paginate(q.page, q.pageSize),
        include: {
          demat: true,
          bankAccounts: { where: { isPrimary: true }, select: { id: true, bankName: true, accountMasked: true, upiId: true, sharedUpi: { select: { verifiedBankId: true, isActive: true, upiId: true } } } },
          assignedManager: { select: { id: true, name: true } },
          _count: {
            select: {
              applications: true,
              tickets: { where: { status: { in: ['OPEN', 'IN_PROGRESS', 'AWAITING_INFORMATION'] } } },
            },
          },
        },
      }),
      this.prisma.investor.count({ where }),
    ]);
    const allotCounts = await this.prisma.ipoApplication.groupBy({
      by: ['investorId'],
      where: { investorId: { in: rows.map((r) => r.id) }, allotmentStatus: { in: ['ALLOTTED', 'PARTIALLY_ALLOTTED', 'CONFIRMED'] } },
      _count: true,
    });
    const allotMap = new Map(allotCounts.map((a) => [a.investorId, a._count]));
    const items = rows.map(({ panHash: _h, ...r }) => ({ ...r, bankAccounts: r.bankAccounts.map(({ sharedUpi, ...bank }) => ({
      ...bank, sharedUpi: sharedUpi && { upiId: sharedUpi.upiId, usable: sharedUpi.isActive && sharedUpi.verifiedBankId === bank.id },
    })), allotmentCount: allotMap.get(r.id) ?? 0 }));
    return { items, total, page: q.page, pageSize: q.pageSize };
  }

  @Post()
  async create(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const input = parse(zAccountInput, body);
    if (!isAdmin(user)) input.assignedManagerId = user.id; // managers can only create for themselves
    const errors = await this.validateUniqueness([input]);
    if (errors[0].length) throw new BadRequestException({ message: 'Duplicate account', errors: errors[0] });
    const inv = await this.prisma.$transaction(async (tx) => {
      const created = await this.insertAccount(tx, input, user);
      await this.audit.log(user, 'investor.created', 'Investor', created.id, { after: created }, tx);
      return created;
    });
    return inv;
  }

  @Get('import/template')
  template() {
    return {
      columns: IMPORT_COLUMNS,
      example: [
        'Asha Patel,ABCDE1234F,9876543210,asha@example.test,1990-05-14,Ahmedabad,Angel One,A123456,State Bank of India,123456789012,SBIN0001234,asha@oksbi,manager@example.test',
      ],
    };
  }

  @Post('import/preview')
  async importPreview(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const { csv } = parse(z.object({ csv: z.string().min(1).max(5_000_000) }), body);
    const result = await this.validateImport(csv, user);
    // Never echo the clear PAN back; only the masked form.
    return {
      summary: result.summary,
      rows: result.rows.map((r) => ({
        row: r.row,
        name: r.name,
        panMasked: r.input ? maskPan(r.input.pan) : null,
        errors: r.errors,
      })),
    };
  }

  @Post('import/confirm')
  async importConfirm(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const { csv, fileName } = parse(z.object({ csv: z.string().min(1).max(5_000_000), fileName: z.string().optional() }), body);
    const result = await this.validateImport(csv, user);
    let ok = 0;
    await this.prisma.$transaction(
      async (tx) => {
        for (const row of result.rows) {
          if (row.errors.length || !row.input) continue;
          await this.insertAccount(tx, row.input, user);
          ok++;
        }
        const failed = result.rows.filter((r) => r.errors.length);
        const run = await tx.importRun.create({
          data: {
            kind: 'ACCOUNTS',
            fileName,
            totalRows: result.rows.length,
            okRows: ok,
            failedRows: failed.length,
            errors: failed.map((r) => ({ row: r.row, errors: r.errors })),
            createdById: user.id,
          },
        });
        await this.audit.log(user, 'investor.imported', 'ImportRun', run.id, { after: { ok, failed: failed.length } }, tx);
      },
      { timeout: 120_000 },
    );
    return {
      totalRows: result.rows.length,
      imported: ok,
      failed: result.rows.filter((r) => r.errors.length).map((r) => ({ row: r.row, errors: r.errors })),
    };
  }

  @Get('import/history')
  async importHistory() {
    return this.prisma.importRun.findMany({
      where: { kind: 'ACCOUNTS' },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: { createdBy: { select: { name: true } } },
    });
  }

  @Get(':id')
  async get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.access.assertInvestor(user, id);
    const inv = await this.prisma.investor.findUniqueOrThrow({
      where: { id },
      include: {
        demat: true,
        bankAccounts: { include: { sharedUpi: { select: { id: true, upiId: true, label: true, verifiedBankId: true, isActive: true } } } },
        assignedManager: { select: { id: true, name: true } },
        tickets: {
          where: { status: { in: ['OPEN', 'IN_PROGRESS', 'AWAITING_INFORMATION'] } },
          select: { id: true, code: true, title: true, priority: true, status: true, category: true },
        },
      },
    });
    const { panHash: _h, ...rest } = inv;
    return { ...rest, bankAccounts: rest.bankAccounts.map(({ sharedUpi, ...bank }) => ({
      ...bank, sharedUpi: sharedUpi && { id: sharedUpi.id, label: sharedUpi.label, upiId: sharedUpi.upiId,
        usable: sharedUpi.isActive && sharedUpi.verifiedBankId === bank.id },
    })) };
  }

  @Patch(':id')
  async update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    await this.access.assertInvestor(user, id);
    const b = parse(
      z.object({
        fullName: z.string().trim().min(2).optional(),
        mobile: z.string().trim().regex(MOBILE_REGEX).optional(),
        email: z.string().trim().email().nullable().optional(),
        address: z.string().trim().nullable().optional(),
        dateOfBirth: z.coerce.date().nullable().optional(),
        status: z.enum(['ACTIVE', 'FROZEN', 'SUSPENDED', 'CLOSED']).optional(),
        verificationStatus: z.enum(['PENDING', 'VERIFIED', 'REJECTED']).optional(),
        consentScope: z.string().trim().nullable().optional(),
        assignedManagerId: z.string().nullable().optional(),
        demat: z
          .object({
            broker: z.string().trim().optional(),
            clientId: z.string().trim().optional(),
            status: z.enum(['ACTIVE', 'FROZEN', 'SUSPENDED', 'CLOSED']).optional(),
          })
          .optional(),
        bank: z
          .object({
            id: z.string(),
            bankName: z.string().trim().optional(),
            ifsc: z.string().trim().toUpperCase().regex(IFSC_REGEX).optional(),
            upiId: z.string().trim().regex(UPI_REGEX).nullable().optional(),
          })
          .optional(),
      }),
      body,
    );
    if (!isAdmin(user) && b.assignedManagerId !== undefined) {
      throw new BadRequestException('Only the Super Admin can reassign accounts');
    }
    const before = await this.get(user, id);
    await this.prisma.$transaction(async (tx) => {
      const { demat, bank, ...fields } = b;
      await tx.investor.update({
        where: { id },
        data: {
          ...fields,
          ...(fields.consentScope ? { consentDate: new Date() } : {}),
          updatedById: user.id,
        },
      });
      if (demat) await tx.dematAccount.update({ where: { investorId: id }, data: demat });
      if (bank) {
        const { id: bankId, ...bankData } = bank;
        const r = await tx.bankAccount.updateMany({
          where: { id: bankId, investorId: id },
          // Saving the holder's own UPI ID replaces any shared default placeholder.
          data: bankData,
        });
        if (r.count === 0) throw new BadRequestException('Bank account does not belong to this investor');
      }
    });
    const after = await this.get(user, id);
    await this.audit.log(user, 'investor.updated', 'Investor', id, { before, after });
    return after;
  }

  @Post(':id/banks')
  async addBank(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    await this.access.assertInvestor(user, id);
    const b = parse(
      z.object({
        bankName: z.string().trim().min(2),
        accountNumber: z.string().trim().regex(/^\d{9,18}$/),
        ifsc: z.string().trim().toUpperCase().regex(IFSC_REGEX),
        upiId: z.string().trim().regex(UPI_REGEX).optional(),
        isPrimary: z.boolean().default(false),
      }),
      body,
    );
    const bank = await this.prisma.$transaction(async (tx) => {
      if (b.isPrimary) await tx.bankAccount.updateMany({ where: { investorId: id }, data: { isPrimary: false } });
      const created = await tx.bankAccount.create({
        data: {
          investorId: id,
          bankName: b.bankName,
          accountMasked: maskAccountNumber(b.accountNumber),
          ifsc: b.ifsc,
          upiId: b.upiId,
          isPrimary: b.isPrimary,
        },
      });
      await this.audit.log(user, 'bank.created', 'BankAccount', created.id, { after: created }, tx);
      return created;
    });
    return bank;
  }

  @Get(':id/applications')
  async applications(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.access.assertInvestor(user, id);
    return this.prisma.ipoApplication.findMany({
      where: { investorId: id },
      orderBy: { createdAt: 'desc' },
      include: { ipo: { select: { name: true, status: true } }, allotment: true, fundBlock: true },
    });
  }

  @Get(':id/holdings')
  async holdings(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.access.assertInvestor(user, id);
    return this.prisma.holding.findMany({ where: { investorId: id }, orderBy: { updatedAt: 'desc' } });
  }

  @Get(':id/notes')
  async notes(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.access.assertInvestor(user, id);
    return this.prisma.accountNote.findMany({
      where: { investorId: id, ...(isAdmin(user) ? {} : { isAdminOnly: false }) },
      orderBy: { createdAt: 'desc' },
      include: { author: { select: { name: true } } },
    });
  }

  @Post(':id/notes')
  async addNote(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    await this.access.assertInvestor(user, id);
    const b = parse(z.object({ body: z.string().trim().min(1).max(5000), isAdminOnly: z.boolean().default(false) }), body);
    const note = await this.prisma.accountNote.create({
      data: { investorId: id, authorId: user.id, body: b.body, isAdminOnly: isAdmin(user) && b.isAdminOnly },
    });
    await this.audit.log(user, 'note.created', 'Investor', id, { after: { noteId: note.id } });
    return note;
  }

  @Get(':id/activity')
  async activity(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.access.assertInvestor(user, id);
    return this.prisma.auditEvent.findMany({
      where: { entityType: 'Investor', entityId: id },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { actor: { select: { name: true } } },
    });
  }

  // ───────────── helpers ─────────────

  private async insertAccount(tx: Prisma.TransactionClient, input: AccountInput, user: AuthUser) {
    const code = await this.prisma.nextCode(tx, 'INV', 5);
    return tx.investor.create({
      data: {
        code,
        fullName: input.fullName,
        panHash: panHash(input.pan),
        panMasked: maskPan(input.pan),
        mobile: input.mobile,
        email: input.email,
        dateOfBirth: input.dateOfBirth,
        address: input.address,
        consentScope: input.consentScope,
        consentDate: input.consentScope ? new Date() : undefined,
        assignedManagerId: input.assignedManagerId,
        createdById: user.id,
        demat: { create: { broker: input.broker, clientId: input.clientId, boIdMasked: input.boId ? maskAccountNumber(input.boId) : undefined } },
        bankAccounts: {
          create: {
            bankName: input.bankName,
            accountMasked: maskAccountNumber(input.accountNumber),
            ifsc: input.ifsc,
            upiId: input.upiId,
            isPrimary: true,
          },
        },
      },
      include: { demat: true, bankAccounts: true },
    });
  }

  /** Per-row duplicate checks against the database and within the batch itself. */
  private async validateUniqueness(inputs: AccountInput[]): Promise<string[][]> {
    const hashes = inputs.map((i) => panHash(i.pan));
    const [panHits, clientHits] = await Promise.all([
      this.prisma.investor.findMany({ where: { panHash: { in: hashes } }, select: { panHash: true, code: true } }),
      this.prisma.dematAccount.findMany({
        where: { OR: inputs.map((i) => ({ broker: i.broker, clientId: i.clientId })) },
        select: { broker: true, clientId: true },
      }),
    ]);
    const panSet = new Map(panHits.map((p) => [p.panHash, p.code]));
    const clientSet = new Set(clientHits.map((c) => `${c.broker}|${c.clientId}`));
    const seenPan = new Map<string, number>();
    const seenClient = new Map<string, number>();
    return inputs.map((inp, idx) => {
      const errs: string[] = [];
      const h = hashes[idx];
      const ck = `${inp.broker}|${inp.clientId}`;
      if (panSet.has(h)) errs.push(`PAN already exists (account ${panSet.get(h)})`);
      if (clientSet.has(ck)) errs.push('Broker client ID already exists');
      if (seenPan.has(h)) errs.push(`Duplicate PAN of row ${seenPan.get(h)! + 2} in this file`);
      if (seenClient.has(ck)) errs.push(`Duplicate client ID of row ${seenClient.get(ck)! + 2} in this file`);
      seenPan.set(h, seenPan.get(h) ?? idx);
      seenClient.set(ck, seenClient.get(ck) ?? idx);
      return errs;
    });
  }

  private async validateImport(csv: string, user: AuthUser) {
    const { headers, rows } = parseCsv(csv);
    const missing = ['fullName', 'pan', 'mobile', 'clientId', 'bankName', 'accountNumber', 'ifsc'].filter((c) => !headers.includes(c));
    if (missing.length) throw new BadRequestException(`Missing required columns: ${missing.join(', ')}`);
    if (rows.length > 5000) throw new BadRequestException('A single import can contain at most 5,000 rows');

    const managers = await this.prisma.user.findMany({ where: { status: 'ACTIVE' }, select: { id: true, email: true } });
    const mgrByEmail = new Map(managers.map((m) => [m.email.toLowerCase(), m.id]));

    const parsed = rows.map((r, idx) => {
      const errors: string[] = [];
      const mgrEmail = r.assignedManagerEmail?.toLowerCase();
      if (mgrEmail && !mgrByEmail.has(mgrEmail)) errors.push(`Unknown employee "${r.assignedManagerEmail}"`);
      const res = zAccountInput.safeParse({
        ...r,
        broker: r.broker || 'Angel One',
        assignedManagerId: isAdmin(user) ? (mgrEmail ? mgrByEmail.get(mgrEmail) : undefined) : user.id,
      });
      if (!res.success) errors.push(...res.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
      return { row: idx + 2, errors, input: res.success ? res.data : undefined, name: r.fullName };
    });

    const valid = parsed.filter((p) => p.input);
    const dupErrors = valid.length ? await this.validateUniqueness(valid.map((p) => p.input!)) : [];
    valid.forEach((p, i) => p.errors.push(...dupErrors[i]));

    return {
      rows: parsed,
      summary: {
        total: parsed.length,
        valid: parsed.filter((p) => p.errors.length === 0).length,
        invalid: parsed.filter((p) => p.errors.length > 0).length,
      },
    };
  }
}

@Module({ controllers: [AccountsController] })
export class AccountsModule {}
