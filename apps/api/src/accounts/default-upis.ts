import { BadRequestException, Body, Controller, Get, Module, Param, Patch, Post } from '@nestjs/common';
import { UPI_REGEX } from '@ipo/shared';
import { z } from 'zod';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser, CurrentUser, Roles } from '../common/auth-user';
import { parse } from '../common/validation';

const MAX_DEFAULTS = 5;

@Controller('default-upis')
export class DefaultUpisController {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
  ) {}

  @Get()
  async list(@CurrentUser() user: AuthUser) {
    const rows = await this.prisma.defaultUpi.findMany({
      where: user.role === 'SUPER_ADMIN' ? {} : { financialBankAccount: { financialManager: { loginId: user.id } } },
      include: { creator: { select: { name: true } }, financialBankAccount: { include: { financialManager: { select: { id: true, name: true } } } } },
      orderBy: { createdAt: 'asc' },
    });
    const counts = await this.prisma.bankAccount.groupBy({ by: ['sharedUpiId'], where: { sharedUpiId: { not: null }, ...(user.role === 'SUPER_ADMIN' ? {} : { investor: { assignedManagerId: user.id } }) }, _count: true });
    const byId = new Map(counts.map((c) => [c.sharedUpiId, c._count]));
    return { items: rows.map((r) => ({ ...r, assignedCount: byId.get(r.id) ?? 0 })), max: MAX_DEFAULTS };
  }

  @Post()
  async create(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const b = parse(z.object({ upiId: z.string().trim().toLowerCase().regex(UPI_REGEX), label: z.string().trim().max(40).optional(), financialBankAccountId: z.string().min(1) }), body);
    const row = await this.prisma.serializable(async tx => {
      const bank = await tx.financialBankAccount.findFirst({ where: { id: b.financialBankAccountId, isActive: true, financialManager: { isActive: true, ...(user.role === 'SUPER_ADMIN' ? {} : { loginId: user.id }) } } });
      if (!bank) throw new BadRequestException('Choose an active bank account belonging to your financial manager');
      const count = await tx.defaultUpi.count({ where: { financialBankAccount: { financialManagerId: bank.financialManagerId }, isActive: true } });
      if (count >= MAX_DEFAULTS) throw new BadRequestException('Five active or pending UPI IDs are already registered for this manager');
      if (await tx.defaultUpi.findUnique({ where: { upiId: b.upiId } })) throw new BadRequestException('This UPI ID already exists');
      return tx.defaultUpi.create({ data: { ...b, creatorId: user.id, approvalStatus: user.role === 'SUPER_ADMIN' ? 'APPROVED' : 'PENDING' } });
    });
    await this.audit.log(user, 'default_upi.created', 'DefaultUpi', row.id, { after: row });
    return row;
  }

  @Patch(':id')
  @Roles('SUPER_ADMIN')
  async update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ label: z.string().trim().max(40).nullable().optional(), isActive: z.boolean().optional(), approvalStatus: z.enum(['APPROVED', 'REJECTED']).optional(), financialBankAccountId: z.string().optional() }), body);
    const before = await this.prisma.defaultUpi.findUniqueOrThrow({ where: { id } });
    const bankId = b.financialBankAccountId ?? before.financialBankAccountId;
    const bank = bankId ? await this.prisma.financialBankAccount.findUnique({ where: { id: bankId }, include: { financialManager: true } }) : null;
    if (!bank || !bank.isActive || !bank.financialManager.isActive) throw new BadRequestException('Link an active manager bank account before approval');
    if (before.financialBankAccountId && b.financialBankAccountId && b.financialBankAccountId !== before.financialBankAccountId && await this.prisma.ipoApplication.count({ where: { sharedPoolId: id } })) throw new BadRequestException('An ID already used for bidding keeps its funding bank');
    const after = await this.prisma.defaultUpi.update({ where: { id }, data: { ...b, ...(b.approvalStatus === 'REJECTED' ? { isActive: false } : {}) } });
    await this.audit.log(user, 'default_upi.updated', 'DefaultUpi', id, { before, after });
    return after;
  }

  @Get('access')
  async poolAccess(@CurrentUser() user: AuthUser) {
    return { enabled: user.role === 'SUPER_ADMIN' || !!await this.prisma.financialManager.findFirst({ where: { loginId: user.id, isActive: true } }) };
  }

  /** Assign a shared default to selected individuals. Anyone who already has their own UPI ID is skipped. */
  @Post(':id/assign')
  @Roles('SUPER_ADMIN')
  async assign(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ investorIds: z.array(z.string()).min(1).max(1000), confirmOwnership: z.boolean().optional() }), body);
    const def = await this.prisma.defaultUpi.findUniqueOrThrow({ where: { id } });
    if (!def.isActive || def.approvalStatus !== 'APPROVED' || !def.financialBankAccountId) throw new BadRequestException('This default UPI ID is inactive');
    const manager = await this.prisma.financialBankAccount.findUniqueOrThrow({ where: { id: def.financialBankAccountId! }, include: { financialManager: true } });
    if (!manager.financialManager.loginId) throw new BadRequestException('Link the manager login before assigning accounts');
    const count = await this.prisma.investor.count({ where: { id: { in: b.investorIds }, assignedManagerId: manager.financialManager.loginId } });
    if (count !== new Set(b.investorIds).size) throw new BadRequestException('All selected accounts must belong to this financial manager');
    const r = await this.prisma.bankAccount.updateMany({
      where: { investorId: { in: b.investorIds }, isPrimary: true },
      data: { sharedUpiId: id },
    });
    await this.audit.log(user, 'default_upi.assigned', 'DefaultUpi', id, { after: { investorIds: b.investorIds, assigned: r.count } });
    return { assigned: r.count, skippedWithOwnUpi: 0 };
  }

  @Post('unassign')
  @Roles('SUPER_ADMIN')
  async unassign(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const b = parse(z.object({ investorIds: z.array(z.string()).min(1).max(1000) }), body);
    const r = await this.prisma.bankAccount.updateMany({ where: { investorId: { in: b.investorIds }, sharedUpiId: { not: null } }, data: { sharedUpiId: null } });
    await this.audit.log(user, 'default_upi.unassigned', 'BankAccount', null, { after: { investorIds: b.investorIds, count: r.count } });
    return { unassigned: r.count };
  }
}

@Module({ controllers: [DefaultUpisController] })
export class DefaultUpisModule {}
