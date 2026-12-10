import { BadRequestException, Body, Controller, Get, Module, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { z } from 'zod';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications';
import { AuthUser, CurrentUser, Roles } from '../common/auth-user';
import { parse } from '../common/validation';
import { PASSWORD_RULE } from '../auth/auth';

const userSelect = {
  id: true,
  email: true,
  name: true,
  role: true,
  status: true,
  mfaEnabled: true,
  canViewFinance: true,
  canEnterFinance: true,
  lastLoginAt: true,
  createdAt: true,
} as const;

@Controller('users')
@Roles('SUPER_ADMIN')
export class UsersController {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private notify: NotificationsService,
  ) {}

  @Get()
  async list() {
    const users = await this.prisma.user.findMany({ select: userSelect, orderBy: { createdAt: 'asc' } });
    const counts = await this.prisma.investor.groupBy({ by: ['assignedManagerId'], _count: true });
    const byUser = new Map(counts.map((c) => [c.assignedManagerId, c._count]));
    return users.map((u) => ({ ...u, assignedAccounts: byUser.get(u.id) ?? 0 }));
  }

  @Post()
  async create(@CurrentUser() actor: AuthUser, @Body() body: unknown) {
    const b = parse(
      z.object({
        email: z.string().email().transform((s) => s.toLowerCase()),
        name: z.string().trim().min(2),
        role: z.enum(['SUPER_ADMIN', 'ACCOUNT_MANAGER']).default('ACCOUNT_MANAGER'),
        temporaryPassword: PASSWORD_RULE,
        canViewFinance: z.boolean().default(false),
        canEnterFinance: z.boolean().default(false),
      }),
      body,
    );
    if (await this.prisma.user.findUnique({ where: { email: b.email } })) {
      throw new BadRequestException('An employee with this email already exists');
    }
    const user = await this.prisma.user.create({
      data: {
        email: b.email,
        name: b.name,
        role: b.role,
        canViewFinance: b.canViewFinance,
        canEnterFinance: b.canEnterFinance,
        passwordHash: await bcrypt.hash(b.temporaryPassword, 12),
      },
      select: userSelect,
    });
    await this.audit.log(actor, 'user.created', 'User', user.id, { after: user });
    return user;
  }

  @Patch(':id')
  async update(@CurrentUser() actor: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(
      z.object({
        name: z.string().trim().min(2).optional(),
        role: z.enum(['SUPER_ADMIN', 'ACCOUNT_MANAGER']).optional(),
        status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
        canViewFinance: z.boolean().optional(),
        canEnterFinance: z.boolean().optional(),
        resetPassword: PASSWORD_RULE.optional(),
        resetMfa: z.boolean().optional(),
      }),
      body,
    );
    const before = await this.prisma.user.findUnique({ where: { id }, select: userSelect });
    if (!before) throw new NotFoundException('Employee not found');
    if (id === actor.id && (b.status === 'INACTIVE' || b.role === 'ACCOUNT_MANAGER')) {
      throw new BadRequestException('You cannot deactivate or demote yourself');
    }
    // Any security-relevant change ends existing sessions immediately.
    const revoke = b.status === 'INACTIVE' || !!b.role || !!b.resetPassword || !!b.resetMfa;
    const after = await this.prisma.user.update({
      where: { id },
      data: {
        name: b.name,
        role: b.role,
        status: b.status,
        canViewFinance: b.canViewFinance,
        canEnterFinance: b.canEnterFinance,
        ...(b.resetPassword ? { passwordHash: await bcrypt.hash(b.resetPassword, 12), failedLogins: 0, lockedUntil: null } : {}),
        ...(b.resetMfa ? { mfaEnabled: false, mfaSecret: null } : {}),
        ...(revoke ? { tokenVersion: { increment: 1 } } : {}),
      },
      select: userSelect,
    });
    await this.audit.log(actor, 'user.updated', 'User', id, { before, after });
    return after;
  }

  /** Assign (or reassign) investor accounts to an Account Manager. */
  @Post(':id/account-assignments')
  async assign(@CurrentUser() actor: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ investorIds: z.array(z.string()).min(1).max(1000) }), body);
    const manager = await this.prisma.user.findUnique({ where: { id } });
    if (!manager || manager.status !== 'ACTIVE') throw new BadRequestException('Employee is not active');
    const result = await this.prisma.$transaction(async (tx) => {
      const r = await tx.investor.updateMany({ where: { id: { in: b.investorIds } }, data: { assignedManagerId: id } });
      await this.audit.log(actor, 'investor.assigned', 'User', id, { after: { investorIds: b.investorIds } }, tx);
      await this.notify.toUsers(
        [id],
        { type: 'ACCOUNT_ASSIGNED', title: `${r.count} investor account(s) assigned to you`, link: '/accounts' },
        tx,
      );
      return r.count;
    });
    return { assigned: result };
  }
}

@Module({ controllers: [UsersController] })
export class UsersModule {}
