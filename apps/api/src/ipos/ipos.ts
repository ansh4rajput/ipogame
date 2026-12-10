import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  Logger,
  Module,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { IpoStatus, Prisma } from '@ipo/database';
import { computeScore, Criterion, DEFAULT_CRITERIA, rupeesToPaise, validateCriteria } from '@ipo/shared';
import { z } from 'zod';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications';
import { AuthUser, CurrentUser, Roles } from '../common/auth-user';
import { paginate, parse, zPage } from '../common/validation';

const zPrice = z.union([z.number(), z.string()]).transform((v) => rupeesToPaise(v));

const zIpoInput = z.object({
  name: z.string().trim().min(2),
  sector: z.string().trim().optional(),
  description: z.string().trim().optional(),
  board: z.enum(['MAINBOARD', 'SME']).default('MAINBOARD'),
  priceBandLow: zPrice,
  priceBandHigh: zPrice,
  lotSize: z.coerce.number().int().positive(),
  issueSizeCrore: z.coerce.number().nonnegative().optional(),
  freshIssueCrore: z.coerce.number().nonnegative().optional(),
  ofsCrore: z.coerce.number().nonnegative().optional(),
  retailReservationPct: z.coerce.number().min(0).max(100).optional(),
  openDate: z.coerce.date().optional(),
  closeDate: z.coerce.date().optional(),
  allotmentDate: z.coerce.date().optional(),
  listingDate: z.coerce.date().optional(),
  listingPrice: zPrice.optional(),
  isin: z.string().trim().optional(),
  registrar: z.string().trim().optional(),
  leadManagers: z.string().trim().optional(),
  financials: z
    .array(z.object({ year: z.string(), revenueCr: z.number(), patCr: z.number(), netWorthCr: z.number().optional(), debtCr: z.number().optional() }))
    .optional(),
  peers: z.array(z.object({ name: z.string(), pe: z.number().nullable().optional(), roe: z.number().nullable().optional() })).optional(),
  sourceName: z.string().trim().optional(),
});

function slugify(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
}

/** Status derived from dates; manual status is kept only if no dates are known. */
export function deriveStatus(ipo: { status: IpoStatus; openDate: Date | null; closeDate: Date | null; listingDate: Date | null }, now = new Date()): IpoStatus {
  const endOfDay = (d: Date) => new Date(d.getTime() + 24 * 3600_000 - 1);
  if (ipo.listingDate && ipo.listingDate <= now) return 'LISTED';
  if (ipo.closeDate && endOfDay(ipo.closeDate) < now) return 'CLOSED';
  if (ipo.openDate && ipo.openDate <= now) return 'OPEN';
  if (ipo.openDate) return 'UPCOMING';
  return ipo.status;
}

@Injectable()
export class IpoSyncService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private log = new Logger('IpoSync');
  constructor(
    private prisma: PrismaService,
    private notify: NotificationsService,
  ) {}

  onApplicationBootstrap() {
    // Lightweight in-process scheduler for V1. Move to BullMQ workers when provider sync is added.
    this.timer = setInterval(() => this.syncStatuses().catch((e) => this.log.error(e)), 15 * 60_000);
    this.syncStatuses().catch((e) => this.log.error(e));
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Detect opening/closing events from dates and notify employees once per transition. */
  async syncStatuses() {
    const ipos = await this.prisma.ipoIssue.findMany({ where: { status: { not: 'LISTED' } } });
    let changed = 0;
    for (const ipo of ipos) {
      const next = deriveStatus(ipo);
      if (next === ipo.status) continue;
      await this.prisma.ipoIssue.update({ where: { id: ipo.id }, data: { status: next } });
      changed++;
      if (next === 'OPEN') {
        await this.notify.toActiveEmployees({ type: 'IPO_OPENING', title: `${ipo.name} IPO is now open`, link: `/ipos/${ipo.id}` });
      } else if (next === 'CLOSED') {
        await this.notify.toActiveEmployees({ type: 'IPO_CLOSED', title: `${ipo.name} IPO has closed`, link: `/ipos/${ipo.id}` });
      }
    }
    // Closing-deadline reminder: IPOs closing today.
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const closingToday = await this.prisma.ipoIssue.findMany({ where: { status: 'OPEN', closeDate: { gte: today, lt: new Date(today.getTime() + 86400_000) } } });
    for (const ipo of closingToday) {
      const already = await this.prisma.notification.findFirst({ where: { type: 'IPO_CLOSING_TODAY', link: `/ipos/${ipo.id}`, createdAt: { gte: today } } });
      if (!already) {
        await this.notify.toActiveEmployees({ type: 'IPO_CLOSING_TODAY', title: `${ipo.name} IPO closes today`, link: `/ipos/${ipo.id}` });
      }
    }
    return { checked: ipos.length, changed };
  }
}

@Controller()
export class IposController {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private sync: IpoSyncService,
  ) {}

  @Get('ipos')
  async list(@Query() query: unknown) {
    const q = parse(zPage.extend({ status: z.enum(['UPCOMING', 'OPEN', 'CLOSED', 'LISTED']).optional(), board: z.enum(['MAINBOARD', 'SME']).default('MAINBOARD') }), query);
    const where: Prisma.IpoIssueWhereInput = {
      board: q.board,
      status: q.status,
      ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { sector: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.ipoIssue.findMany({
        where,
        orderBy: [{ openDate: 'desc' }, { createdAt: 'desc' }],
        ...paginate(q.page, q.pageSize),
        include: {
          _count: { select: { applications: true } },
          subscriptions: { orderBy: { capturedAt: 'desc' }, take: 1 },
          gmpHistory: { orderBy: { capturedAt: 'desc' }, take: 1 },
          scores: { orderBy: { calculatedAt: 'desc' }, take: 1, select: { score: true, calculatedAt: true } },
        },
      }),
      this.prisma.ipoIssue.count({ where }),
    ]);
    return { items, total, page: q.page, pageSize: q.pageSize };
  }

  @Get('ipos/:id')
  async get(@Param('id') id: string) {
    const ipo = await this.prisma.ipoIssue.findUnique({
      where: { id },
      include: {
        subscriptions: { orderBy: { capturedAt: 'asc' } },
        gmpHistory: { orderBy: { capturedAt: 'asc' } },
        scores: { orderBy: { calculatedAt: 'desc' }, take: 5, include: { model: { select: { version: true } } } },
      },
    });
    if (!ipo) throw new NotFoundException('IPO not found');
    const stats = await this.prisma.ipoApplication.groupBy({ by: ['bidStatus'], where: { ipoId: id }, _count: true, _sum: { amountPaise: true } });
    return { ...ipo, applicationStats: stats.map((s) => ({ bidStatus: s.bidStatus, count: s._count, amountPaise: Number(s._sum.amountPaise ?? 0) })) };
  }

  @Post('ipos')
  @Roles('SUPER_ADMIN')
  async create(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const b = parse(zIpoInput, body);
    if (b.priceBandLow > b.priceBandHigh) throw new BadRequestException('Price band low cannot exceed high');
    const { priceBandLow, priceBandHigh, listingPrice, ...rest } = b;
    let slug = slugify(b.name);
    if (await this.prisma.ipoIssue.findUnique({ where: { slug } })) slug = `${slug}-${Date.now().toString(36)}`;
    const ipo = await this.prisma.ipoIssue.create({
      data: {
        ...rest,
        slug,
        priceBandLowPaise: BigInt(priceBandLow),
        priceBandHighPaise: BigInt(priceBandHigh),
        listingPricePaise: listingPrice ? BigInt(listingPrice) : undefined,
        status: deriveStatus({ status: 'UPCOMING', openDate: b.openDate ?? null, closeDate: b.closeDate ?? null, listingDate: b.listingDate ?? null }),
        sourceName: b.sourceName ?? 'Manual entry',
        sourceUpdatedAt: new Date(),
      },
    });
    await this.audit.log(user, 'ipo.created', 'IpoIssue', ipo.id, { after: ipo });
    return ipo;
  }

  @Patch('ipos/:id')
  @Roles('SUPER_ADMIN')
  async update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(zIpoInput.partial().extend({ status: z.enum(['UPCOMING', 'OPEN', 'CLOSED', 'LISTED']).optional() }), body);
    const before = await this.prisma.ipoIssue.findUniqueOrThrow({ where: { id } });
    const { priceBandLow, priceBandHigh, listingPrice, ...rest } = b;
    const after = await this.prisma.ipoIssue.update({
      where: { id },
      data: {
        ...rest,
        ...(priceBandLow !== undefined ? { priceBandLowPaise: BigInt(priceBandLow) } : {}),
        ...(priceBandHigh !== undefined ? { priceBandHighPaise: BigInt(priceBandHigh) } : {}),
        ...(listingPrice !== undefined ? { listingPricePaise: BigInt(listingPrice) } : {}),
        sourceUpdatedAt: new Date(),
      },
    });
    await this.audit.log(user, 'ipo.updated', 'IpoIssue', id, { before, after });
    return after;
  }

  @Get('ipos/:id/subscriptions')
  subscriptions(@Param('id') id: string) {
    return this.prisma.ipoSubscriptionSnapshot.findMany({ where: { ipoId: id }, orderBy: { capturedAt: 'asc' } });
  }

  /** Store a timestamped subscription snapshot (never overwrites history). */
  @Post('ipos/:id/subscriptions')
  @Roles('SUPER_ADMIN')
  async addSubscription(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(
      z.object({
        day: z.coerce.number().int().min(1).max(10),
        retailX: z.coerce.number().min(0),
        niiX: z.coerce.number().min(0),
        qibX: z.coerce.number().min(0),
        totalX: z.coerce.number().min(0),
        source: z.string().trim().optional(),
      }),
      body,
    );
    const snap = await this.prisma.ipoSubscriptionSnapshot.create({ data: { ipoId: id, ...b, source: b.source ?? 'Manual entry' } });
    await this.audit.log(user, 'ipo.subscription_added', 'IpoIssue', id, { after: snap });
    return snap;
  }

  @Get('ipos/:id/gmp-history')
  gmp(@Param('id') id: string) {
    return this.prisma.gmpSnapshot.findMany({ where: { ipoId: id }, orderBy: { capturedAt: 'asc' } });
  }

  /** GMP is unofficial grey-market sentiment; stored and shown with that label. */
  @Post('ipos/:id/gmp-history')
  @Roles('SUPER_ADMIN')
  async addGmp(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ gmp: z.union([z.number(), z.string()]), source: z.string().trim().optional() }), body);
    const paise = rupeesToPaise(b.gmp);
    const snap = await this.prisma.gmpSnapshot.create({ data: { ipoId: id, gmpPaise: BigInt(paise), source: b.source ?? 'Manual entry' } });
    await this.audit.log(user, 'ipo.gmp_added', 'IpoIssue', id, { after: snap });
    return snap;
  }

  @Get('ipos/:id/research-score')
  async latestScore(@Param('id') id: string) {
    return this.prisma.ipoResearchScore.findFirst({ where: { ipoId: id }, orderBy: { calculatedAt: 'desc' }, include: { model: true } });
  }

  /** Calculate and store a score from analyst inputs (0–100 per criterion) using the active model. */
  @Post('ipos/:id/research-score')
  async score(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ inputs: z.record(z.number().min(0).max(100).nullable()) }), body);
    await this.prisma.ipoIssue.findUniqueOrThrow({ where: { id } });
    const model = await this.activeModel();
    const result = computeScore(model.criteria as unknown as Criterion[], b.inputs);
    const saved = await this.prisma.ipoResearchScore.create({
      data: {
        ipoId: id,
        modelId: model.id,
        inputs: b.inputs,
        breakdown: result.breakdown,
        missing: result.missing,
        score: result.score,
      },
    });
    await this.audit.log(user, 'ipo.scored', 'IpoIssue', id, { after: { score: result.score, model: model.version } });
    return { ...saved, coveragePct: result.coveragePct, modelVersion: model.version };
  }

  @Get('admin/scoring-models')
  async models() {
    await this.activeModel();
    return this.prisma.scoringModel.findMany({ orderBy: { version: 'desc' } });
  }

  /** New scoring model version; old scores keep a link to the version they used. */
  @Post('admin/scoring-models')
  @Roles('SUPER_ADMIN')
  async createModel(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const b = parse(z.object({ criteria: z.array(z.object({ key: z.string().regex(/^[a-zA-Z]\w*$/), label: z.string().min(2), weight: z.number().min(0) })) }), body);
    const err = validateCriteria(b.criteria);
    if (err) throw new BadRequestException(err);
    const last = await this.prisma.scoringModel.findFirst({ orderBy: { version: 'desc' } });
    const model = await this.prisma.$transaction(async (tx) => {
      await tx.scoringModel.updateMany({ data: { isActive: false } });
      return tx.scoringModel.create({ data: { version: (last?.version ?? 0) + 1, criteria: b.criteria, isActive: true } });
    });
    await this.audit.log(user, 'scoring_model.created', 'ScoringModel', model.id, { after: model });
    return model;
  }

  @Post('admin/ipo-sync')
  @Roles('SUPER_ADMIN')
  runSync() {
    return this.sync.syncStatuses();
  }

  private async activeModel() {
    const active = await this.prisma.scoringModel.findFirst({ where: { isActive: true } });
    if (active) return active;
    return this.prisma.scoringModel.upsert({
      where: { version: 1 },
      create: { version: 1, criteria: DEFAULT_CRITERIA as unknown as Prisma.InputJsonValue, isActive: true },
      update: { isActive: true },
    });
  }
}

@Module({ providers: [IpoSyncService], controllers: [IposController] })
export class IposModule {}
