import { Controller, Get, Global, Injectable, Module, Param, Patch, Post, Query } from '@nestjs/common';
import { Prisma } from '@ipo/database';
import { z } from 'zod';
import { PrismaService } from '../common/prisma.service';
import { AuthUser, CurrentUser } from '../common/auth-user';
import { paginate, parse, zPage } from '../common/validation';

type Db = PrismaService | Prisma.TransactionClient;

export interface NotifyInput {
  type: string;
  title: string;
  body?: string;
  link?: string;
}

/** In-app notifications only (per questionnaire: no email/WhatsApp). */
@Injectable()
export class NotificationsService {
  constructor(private prisma: PrismaService) {}

  async toUsers(userIds: (string | null | undefined)[], n: NotifyInput, tx?: Db) {
    const ids = [...new Set(userIds.filter((x): x is string => !!x))];
    if (ids.length === 0) return;
    await (tx ?? this.prisma).notification.createMany({ data: ids.map((userId) => ({ userId, ...n })) });
  }

  async toAdmins(n: NotifyInput, tx?: Db) {
    const admins = await (tx ?? this.prisma).user.findMany({
      where: { role: 'SUPER_ADMIN', status: 'ACTIVE' },
      select: { id: true },
    });
    await this.toUsers(admins.map((a) => a.id), n, tx);
  }

  async toActiveEmployees(n: NotifyInput, tx?: Db) {
    const users = await (tx ?? this.prisma).user.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    await this.toUsers(users.map((a) => a.id), n, tx);
  }
}

@Controller('notifications')
export class NotificationsController {
  constructor(private prisma: PrismaService) {}

  @Get()
  async list(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    const q = parse(zPage.extend({ unread: z.coerce.boolean().optional() }), query);
    const where: Prisma.NotificationWhereInput = { userId: user.id, ...(q.unread ? { readAt: null } : {}) };
    const [items, total, unread] = await Promise.all([
      this.prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, ...paginate(q.page, q.pageSize) }),
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({ where: { userId: user.id, readAt: null } }),
    ]);
    return { items, total, unread, page: q.page, pageSize: q.pageSize };
  }

  @Get('unread-count')
  async unreadCount(@CurrentUser() user: AuthUser) {
    return { unread: await this.prisma.notification.count({ where: { userId: user.id, readAt: null } }) };
  }

  @Patch(':id/read')
  async read(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.prisma.notification.updateMany({ where: { id, userId: user.id, readAt: null }, data: { readAt: new Date() } });
    return { ok: true };
  }

  @Post('read-all')
  async readAll(@CurrentUser() user: AuthUser) {
    const r = await this.prisma.notification.updateMany({ where: { userId: user.id, readAt: null }, data: { readAt: new Date() } });
    return { updated: r.count };
  }
}

@Global()
@Module({ providers: [NotificationsService], controllers: [NotificationsController], exports: [NotificationsService] })
export class NotificationsModule {}
