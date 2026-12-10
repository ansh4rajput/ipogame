import { BadRequestException, Body, Controller, Get, Module, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { Prisma, TicketStatus } from '@ipo/database';
import { z } from 'zod';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../common/access.service';
import { NotificationsService } from '../notifications/notifications';
import { AuthUser, CurrentUser, isAdmin, Roles } from '../common/auth-user';
import { paginate, parse, zPage } from '../common/validation';

const CATEGORIES = ['BANK_ISSUE', 'DEMAT_LOGIN', 'PAN_KYC', 'UPI_MANDATE', 'IPO_APPLICATION', 'ALLOTMENT', 'SHARE_TRANSFER', 'FINANCIAL_MISMATCH', 'OTHER'] as const;
const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
const STATUSES = ['OPEN', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'RESOLVED', 'CLOSED'] as const;
const ACTIVE: TicketStatus[] = ['OPEN', 'IN_PROGRESS', 'AWAITING_INFORMATION'];

@Controller('tickets')
export class TicketsController {
  constructor(
    private prisma: PrismaService,
    private access: AccessService,
    private audit: AuditService,
    private notify: NotificationsService,
  ) {}

  @Get()
  async list(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    const q = parse(
      zPage.extend({
        status: z.enum(STATUSES).optional(),
        active: z.coerce.boolean().optional(),
        category: z.enum(CATEGORIES).optional(),
        priority: z.enum(PRIORITIES).optional(),
        investorId: z.string().optional(),
      }),
      query,
    );
    const where: Prisma.TicketWhereInput = {
      AND: [
        this.access.ticketWhere(user),
        { status: q.status ?? (q.active ? { in: ACTIVE } : undefined), category: q.category, priority: q.priority, investorId: q.investorId },
        q.q ? { OR: [{ code: { contains: q.q, mode: 'insensitive' } }, { title: { contains: q.q, mode: 'insensitive' } }, { investor: { fullName: { contains: q.q, mode: 'insensitive' } } }] } : {},
      ],
    };
    const [items, total, counts] = await Promise.all([
      this.prisma.ticket.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }],
        include: {
          investor: { select: { id: true, code: true, fullName: true } },
          assignedTo: { select: { id: true, name: true } },
          createdBy: { select: { name: true } },
          _count: { select: { comments: true } },
        },
        ...paginate(q.page, q.pageSize),
      }),
      this.prisma.ticket.count({ where }),
      this.prisma.ticket.groupBy({ by: ['status'], where: this.access.ticketWhere(user), _count: true }),
    ]);
    return { items, total, page: q.page, pageSize: q.pageSize, counts: Object.fromEntries(counts.map((c) => [c.status, c._count])) };
  }

  @Post()
  async create(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const b = parse(
      z.object({
        title: z.string().trim().min(3),
        description: z.string().trim().min(3),
        category: z.enum(CATEGORIES),
        priority: z.enum(PRIORITIES).default('MEDIUM'),
        investorId: z.string().optional(),
        assignedToId: z.string().optional(),
      }),
      body,
    );
    let assignedToId = b.assignedToId;
    if (b.investorId) {
      const inv = await this.access.assertInvestor(user, b.investorId);
      assignedToId = assignedToId ?? inv.assignedManagerId ?? undefined;
    }
    if (!isAdmin(user)) assignedToId = user.id;
    const ticket = await this.prisma.$transaction(async (tx) => {
      const code = await this.prisma.nextCode(tx, 'TKT', 4);
      const t = await tx.ticket.create({ data: { ...b, assignedToId, code, createdById: user.id } });
      await tx.ticketStatusHistory.create({ data: { ticketId: t.id, toStatus: 'OPEN', changedById: user.id, note: 'Created' } });
      await this.audit.log(user, 'ticket.created', 'Ticket', t.id, { after: t }, tx);
      if (b.investorId) await this.audit.log(user, 'ticket.created', 'Investor', b.investorId, { after: { ticket: t.code, title: t.title } }, tx);
      await this.notify.toAdmins({ type: 'TICKET_CREATED', title: `New ticket ${t.code}: ${t.title}`, body: `${t.priority} · ${t.category}`, link: `/tickets/${t.id}` }, tx);
      if (assignedToId && assignedToId !== user.id) {
        await this.notify.toUsers([assignedToId], { type: 'TICKET_ASSIGNED', title: `Ticket ${t.code} assigned to you`, link: `/tickets/${t.id}` }, tx);
      }
      return t;
    });
    return ticket;
  }

  @Get(':id')
  async get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const t = await this.prisma.ticket.findFirst({
      where: { id, ...this.access.ticketWhere(user) },
      include: {
        investor: { select: { id: true, code: true, fullName: true } },
        assignedTo: { select: { id: true, name: true } },
        createdBy: { select: { id: true, name: true } },
        comments: { orderBy: { createdAt: 'asc' }, include: { author: { select: { name: true, role: true } } } },
        history: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!t) throw new NotFoundException('Ticket not found');
    return t;
  }

  /** Status moves an Account Manager may make; resolve/close/reopen are Super Admin only. */
  @Patch(':id')
  async update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(
      z.object({
        status: z.enum(['OPEN', 'IN_PROGRESS', 'AWAITING_INFORMATION']).optional(),
        priority: z.enum(PRIORITIES).optional(),
        assignedToId: z.string().nullable().optional(),
        title: z.string().trim().min(3).optional(),
      }),
      body,
    );
    const t = await this.get(user, id);
    if (!isAdmin(user) && (b.assignedToId !== undefined || b.priority !== undefined)) {
      throw new BadRequestException('Only the Super Admin can reassign tickets or change priority');
    }
    if (!ACTIVE.includes(t.status)) throw new BadRequestException('Ticket is resolved or closed');
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.ticket.update({ where: { id }, data: b });
      if (b.status && b.status !== t.status) {
        await tx.ticketStatusHistory.create({ data: { ticketId: id, fromStatus: t.status, toStatus: b.status, changedById: user.id } });
      }
      if (b.assignedToId && b.assignedToId !== t.assignedTo?.id) {
        await this.notify.toUsers([b.assignedToId], { type: 'TICKET_ASSIGNED', title: `Ticket ${t.code} assigned to you`, link: `/tickets/${id}` }, tx);
      }
      await this.audit.log(user, 'ticket.updated', 'Ticket', id, { before: { status: t.status, priority: t.priority }, after: b }, tx);
      return updated;
    });
  }

  @Post(':id/comments')
  async comment(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ body: z.string().trim().min(1).max(5000) }), body);
    const t = await this.get(user, id);
    const c = await this.prisma.ticketComment.create({ data: { ticketId: id, authorId: user.id, body: b.body } });
    await this.prisma.ticket.update({ where: { id }, data: { updatedAt: new Date() } });
    const others = [t.createdBy.id, t.assignedTo?.id].filter((x) => x && x !== user.id);
    await this.notify.toUsers(others, { type: 'TICKET_COMMENT', title: `New comment on ${t.code}`, body: b.body.slice(0, 140), link: `/tickets/${id}` });
    return c;
  }

  @Post(':id/resolve')
  @Roles('SUPER_ADMIN')
  resolve(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ resolution: z.string().trim().min(3) }), body);
    return this.transition(user, id, ACTIVE, 'RESOLVED', { resolution: b.resolution, resolvedAt: new Date() }, b.resolution);
  }

  @Post(':id/close')
  @Roles('SUPER_ADMIN')
  close(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.transition(user, id, ['RESOLVED', ...ACTIVE], 'CLOSED', { closedAt: new Date() });
  }

  @Post(':id/reopen')
  @Roles('SUPER_ADMIN')
  reopen(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ reason: z.string().trim().min(3) }), body);
    return this.transition(user, id, ['RESOLVED', 'CLOSED'], 'OPEN', { closedAt: null, resolvedAt: null }, b.reason);
  }

  private async transition(user: AuthUser, id: string, from: TicketStatus[], to: TicketStatus, data: Prisma.TicketUpdateInput, note?: string) {
    const t = await this.get(user, id);
    if (!from.includes(t.status)) throw new BadRequestException(`Ticket cannot move from ${t.status} to ${to}`);
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.ticket.update({ where: { id }, data: { ...data, status: to } });
      await tx.ticketStatusHistory.create({ data: { ticketId: id, fromStatus: t.status, toStatus: to, changedById: user.id, note } });
      await this.audit.log(user, `ticket.${to.toLowerCase()}`, 'Ticket', id, { before: { status: t.status }, after: { status: to, note } }, tx);
      if (to === 'RESOLVED') {
        await this.notify.toUsers([t.assignedTo?.id, t.createdBy.id].filter((x) => x !== user.id), { type: 'TICKET_RESOLVED', title: `Ticket ${t.code} resolved`, body: note, link: `/tickets/${id}` }, tx);
      }
      return updated;
    });
  }
}

@Module({ controllers: [TicketsController] })
export class TicketsModule {}
