import { BadRequestException, Body, Controller, Get, Module, Param, Patch, Post } from '@nestjs/common';
import { UPI_REGEX } from '@ipo/shared';
import { z } from 'zod';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser, CurrentUser, Roles } from '../common/auth-user';
import { parse } from '../common/validation';

const MAX_DEFAULTS = 5;

/**
 * Shared default UPI IDs: placeholders the Super Admin can assign to individuals who
 * have not given their own UPI ID yet. Applications using one are held for review
 * until the holder's own UPI ID is saved (see ApplicationsService.validate).
 */
@Controller('default-upis')
export class DefaultUpisController {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
  ) {}

  @Get()
  async list() {
    const rows = await this.prisma.defaultUpi.findMany({ orderBy: { createdAt: 'asc' } });
    const counts = await this.prisma.bankAccount.groupBy({ by: ['sharedUpiId'], where: { sharedUpiId: { not: null }, upiId: null }, _count: true });
    const byId = new Map(counts.map((c) => [c.sharedUpiId, c._count]));
    return { items: rows.map((r) => ({ ...r, assignedCount: byId.get(r.id) ?? 0 })), max: MAX_DEFAULTS };
  }

  @Post()
  @Roles('SUPER_ADMIN')
  async create(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const b = parse(z.object({ upiId: z.string().trim().regex(UPI_REGEX, 'Enter a valid UPI ID'), label: z.string().trim().max(40).optional() }), body);
    const active = await this.prisma.defaultUpi.count({ where: { isActive: true } });
    if (active >= MAX_DEFAULTS) throw new BadRequestException(`You can keep at most ${MAX_DEFAULTS} active default UPI IDs`);
    if (await this.prisma.defaultUpi.findUnique({ where: { upiId: b.upiId } })) throw new BadRequestException('That UPI ID is already in the list');
    const row = await this.prisma.defaultUpi.create({ data: b });
    await this.audit.log(user, 'default_upi.created', 'DefaultUpi', row.id, { after: row });
    return row;
  }

  @Patch(':id')
  @Roles('SUPER_ADMIN')
  async update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ label: z.string().trim().max(40).nullable().optional(), isActive: z.boolean().optional() }), body);
    if (b.isActive === true) {
      const active = await this.prisma.defaultUpi.count({ where: { isActive: true, id: { not: id } } });
      if (active >= MAX_DEFAULTS) throw new BadRequestException(`You can keep at most ${MAX_DEFAULTS} active default UPI IDs`);
    }
    const before = await this.prisma.defaultUpi.findUniqueOrThrow({ where: { id } });
    const after = await this.prisma.defaultUpi.update({ where: { id }, data: b });
    await this.audit.log(user, 'default_upi.updated', 'DefaultUpi', id, { before, after });
    return after;
  }

  /** Assign a shared default to selected individuals. Anyone who already has their own UPI ID is skipped. */
  @Post(':id/assign')
  @Roles('SUPER_ADMIN')
  async assign(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ investorIds: z.array(z.string()).min(1).max(1000) }), body);
    const def = await this.prisma.defaultUpi.findUniqueOrThrow({ where: { id } });
    if (!def.isActive) throw new BadRequestException('This default UPI ID is inactive');
    const r = await this.prisma.bankAccount.updateMany({
      where: { investorId: { in: b.investorIds }, isPrimary: true, upiId: null },
      data: { sharedUpiId: id },
    });
    const withOwn = await this.prisma.bankAccount.count({ where: { investorId: { in: b.investorIds }, isPrimary: true, upiId: { not: null } } });
    await this.audit.log(user, 'default_upi.assigned', 'DefaultUpi', id, { after: { investorIds: b.investorIds, assigned: r.count, skippedWithOwnUpi: withOwn } });
    return { assigned: r.count, skippedWithOwnUpi: withOwn };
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
