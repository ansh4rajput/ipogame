import { Controller, Get, Global, Injectable, Module, Query } from '@nestjs/common';
import { Prisma } from '@ipo/database';
import { z } from 'zod';
import { PrismaService } from '../common/prisma.service';
import { AuthUser, Roles } from '../common/auth-user';
import { paginate, parse, zPage } from '../common/validation';

const REDACT = new Set(['passwordHash', 'password', 'mfaSecret', 'otp', 'token', 'pan', 'panHash', 'accountNumber', 'pin']);

function redact(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'bigint') return Number(value);
  if (Array.isArray(value)) return value.map(redact);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = REDACT.has(k) ? '[REDACTED]' : redact(v);
    }
    return out;
  }
  return value;
}

type Db = PrismaService | Prisma.TransactionClient;

@Injectable()
export class AuditService {
  constructor(private prisma: PrismaService) {}

  /** Append an audit event. Pass `tx` to record it atomically with the change. */
  async log(
    actor: Pick<AuthUser, 'id' | 'ip' | 'userAgent' | 'requestId'> | null,
    action: string,
    entityType: string,
    entityId: string | null,
    change: { before?: unknown; after?: unknown } = {},
    tx?: Db,
  ) {
    const db = tx ?? this.prisma;
    await db.auditEvent.create({
      data: {
        actorId: actor?.id ?? null,
        action,
        entityType,
        entityId,
        before: change.before === undefined ? undefined : (redact(change.before) as Prisma.InputJsonValue),
        after: change.after === undefined ? undefined : (redact(change.after) as Prisma.InputJsonValue),
        ip: actor?.ip,
        userAgent: actor?.userAgent?.slice(0, 300),
        requestId: actor?.requestId,
      },
    });
  }
}

@Controller('audit-events')
@Roles('SUPER_ADMIN')
export class AuditController {
  constructor(private prisma: PrismaService) {}

  @Get()
  async list(@Query() query: unknown) {
    const q = parse(
      zPage.extend({
        entityType: z.string().optional(),
        entityId: z.string().optional(),
        actorId: z.string().optional(),
        action: z.string().optional(),
      }),
      query,
    );
    const where: Prisma.AuditEventWhereInput = {
      entityType: q.entityType,
      entityId: q.entityId,
      actorId: q.actorId,
      action: q.action ? { contains: q.action, mode: 'insensitive' } : undefined,
    };
    const [items, total] = await Promise.all([
      this.prisma.auditEvent.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        include: { actor: { select: { name: true, email: true } } },
        ...paginate(q.page, q.pageSize),
      }),
      this.prisma.auditEvent.count({ where }),
    ]);
    return { items, total, page: q.page, pageSize: q.pageSize };
  }
}

@Global()
@Module({ providers: [AuditService], controllers: [AuditController], exports: [AuditService] })
export class AuditModule {}
