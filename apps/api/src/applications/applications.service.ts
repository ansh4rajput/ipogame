import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AllotmentStatus, BidStatus, FundBlockStatus, MandateStatus, Prisma, StatusKind } from '@ipo/database';
import { allotmentResult, applicationAmount, canTransitionBlock, formatINR, type FundBlockState } from '@ipo/shared';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications';
import { FinanceService } from '../finance/finance.service';
import { AuthUser } from '../common/auth-user';

type Tx = Prisma.TransactionClient;

const BID_FLOW: Record<BidStatus, BidStatus[]> = {
  DRAFT: ['PREPARED', 'CANCELLED'],
  PREPARED: ['SUBMITTED', 'DRAFT', 'CANCELLED'],
  SUBMITTED: ['ACCEPTED', 'REJECTED', 'EXTERNAL_UNKNOWN', 'CANCELLED'],
  EXTERNAL_UNKNOWN: ['ACCEPTED', 'REJECTED', 'CANCELLED'],
  ACCEPTED: ['REJECTED', 'CANCELLED'],
  REJECTED: [],
  CANCELLED: [],
};

const MANDATE_FLOW: Record<MandateStatus, MandateStatus[]> = {
  NOT_REQUESTED: ['PENDING_APPROVAL'],
  PENDING_APPROVAL: ['APPROVED', 'BLOCK_CONFIRMED', 'FAILED'],
  APPROVED: ['BLOCK_CONFIRMED', 'FAILED'],
  BLOCK_CONFIRMED: ['RELEASE_EXPECTED', 'DEBITED'],
  RELEASE_EXPECTED: ['RELEASED'],
  FAILED: ['PENDING_APPROVAL'],
  RELEASED: [],
  DEBITED: [],
};

export interface StatusEventInput {
  kind: StatusKind;
  toStatus: string;
  source?: 'MANUAL' | 'IMPORT' | 'INTEGRATION';
  externalRef?: string;
  note?: string;
  idempotencyKey?: string;
}

@Injectable()
export class ApplicationsService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private notify: NotificationsService,
    private finance: FinanceService,
  ) {}

  /**
   * Pre-submission checks (roadmap §8.2). Failing applications are held as DRAFT with
   * the reasons recorded — never pushed through.
   */
  async validate(db: Tx | PrismaService, investorId: string, ipoId: string, bankAccountId: string | undefined, amountPaise: number, sharedPoolId?: string | null) {
    const issues: string[] = [];
    const [inv, ipo] = await Promise.all([
      db.investor.findUnique({ where: { id: investorId }, include: { demat: true, bankAccounts: { include: { sharedUpi: { include: { financialBankAccount: { include: { financialManager: true } } } } } } } }),
      db.ipoIssue.findUnique({ where: { id: ipoId } }),
    ]);
    if (!inv) throw new NotFoundException('Investor not found');
    if (!ipo) throw new NotFoundException('IPO not found');
    const bank = bankAccountId ? inv.bankAccounts.find((b) => b.id === bankAccountId) : inv.bankAccounts.find((b) => b.isPrimary && b.isActive);

    const pool = bank?.sharedUpi;
    const upiId = sharedPoolId ? (pool?.id === sharedPoolId && pool.isActive && pool.approvalStatus === 'APPROVED' && pool.financialBankAccount?.isActive && pool.financialBankAccount.financialManager.isActive && pool.financialBankAccount.financialManager.loginId === inv.assignedManagerId ? pool.upiId : null) : bank?.upiId ?? null;
    if (ipo.status !== 'OPEN' && ipo.status !== 'UPCOMING') issues.push(`IPO is ${ipo.status.toLowerCase()}`);
    if (inv.status !== 'ACTIVE') issues.push(`Account is ${inv.status.toLowerCase()}`);
    if (inv.verificationStatus !== 'VERIFIED') issues.push('KYC details are not verified');
    if (!inv.consentScope) issues.push('No documented authorisation from the account holder');
    if (!inv.demat || inv.demat.status !== 'ACTIVE') issues.push('Demat account is not active');
    if (!bank) issues.push(bankAccountId ? 'Bank account does not belong to this applicant' : 'No active primary bank account');
    else {
      if (!bank.isActive) issues.push('Bank account is inactive');
      if (sharedPoolId && !upiId) issues.push('Selected pool is inactive or no longer assigned to this bank');
      else if (!upiId) {
        issues.push(
          bank.sharedUpiId
            ? "Uses a shared default UPI ID. Save the account holder's own UPI ID before applying"
            : "Applicant's own UPI ID is missing",
        );
      }
    }
    if (amountPaise > 2_00_000 * 100) issues.push(`Amount ${formatINR(amountPaise)} exceeds the ₹2,00,000 retail limit`);
    return { issues, inv, ipo, bank, upiId };
  }

  async createApplication(
    tx: Tx,
    user: AuthUser,
    p: { investorId: string; ipoId: string; lots: number; bidPricePaise?: number; bankAccountId?: string; batchId?: string; sharedPoolId?: string },
  ) {
    const ipo = await tx.ipoIssue.findUniqueOrThrow({ where: { id: p.ipoId } });
    const price = p.bidPricePaise ?? Number(ipo.priceBandHighPaise);
    if (price < Number(ipo.priceBandLowPaise) || price > Number(ipo.priceBandHighPaise)) {
      throw new BadRequestException('Bid price must be within the price band');
    }
    const amt = applicationAmount(p.lots, ipo.lotSize, price);
    const existing = await tx.ipoApplication.findUnique({ where: { ipoId_investorId: { ipoId: p.ipoId, investorId: p.investorId } } });
    if (existing) {
      return { application: existing, created: false, issues: ['An application already exists for this investor in this IPO'] };
    }
    const { issues, bank, upiId } = await this.validate(tx, p.investorId, p.ipoId, p.bankAccountId, amt.amountPaise, p.sharedPoolId);
    const code = await this.prisma.nextCode(tx, 'APP', 6);
    const application = await tx.ipoApplication.create({
      data: {
        code,
        investorId: p.investorId,
        ipoId: p.ipoId,
        bankAccountId: bank?.id ?? (await tx.bankAccount.findFirstOrThrow({ where: { investorId: p.investorId } })).id,
        batchId: p.batchId,
        fundingBankId: p.sharedPoolId ? bank?.sharedUpi?.financialBankAccountId : null,
        sharedPoolId: p.sharedPoolId ?? (!bank?.upiId && upiId ? bank?.sharedUpiId : null),
        lots: p.lots,
        quantity: amt.quantity,
        bidPricePaise: BigInt(price),
        amountPaise: BigInt(amt.amountPaise),
        upiId,
        bidStatus: issues.length ? 'DRAFT' : 'PREPARED',
        validationNotes: issues,
        preparedById: user.id,
      },
    });
    await tx.applicationStatusEvent.create({
      data: {
        applicationId: application.id,
        kind: 'BID',
        fromStatus: '—',
        toStatus: application.bidStatus,
        source: 'MANUAL',
        note: issues.length ? `Held for review: ${issues.join('; ')}` : 'Prepared',
        idempotencyKey: `${application.id}:create`,
        createdById: user.id,
      },
    });
    await this.audit.log(user, 'application.created', 'IpoApplication', application.id, { after: application }, tx);
    return { application, created: true, issues };
  }

  /** Re-run checks for a held application and promote it to PREPARED if it now passes. */
  async revalidate(tx: Tx, user: AuthUser, applicationId: string) {
    const app = await tx.ipoApplication.findUniqueOrThrow({ where: { id: applicationId } });
    if (app.bidStatus !== 'DRAFT' && app.bidStatus !== 'PREPARED') return app;
    const { issues, upiId } = await this.validate(tx, app.investorId, app.ipoId, app.bankAccountId, Number(app.amountPaise), app.sharedPoolId);
    const next: BidStatus = issues.length ? 'DRAFT' : 'PREPARED';
    const updated = await tx.ipoApplication.update({ where: { id: app.id }, data: { upiId, validationNotes: issues, bidStatus: next } });
    if (next !== app.bidStatus) {
      await tx.applicationStatusEvent.create({
        data: {
          applicationId: app.id,
          kind: 'BID',
          fromStatus: app.bidStatus,
          toStatus: next,
          source: 'MANUAL',
          note: 'Revalidated',
          idempotencyKey: `${app.id}:revalidate:${Date.now()}`,
          createdById: user.id,
        },
      });
    }
    return updated;
  }

  /**
   * Apply one status change. Idempotent on idempotencyKey: a repeated update returns the
   * original event and has no further financial effect.
   */
  async applyStatusEvent(user: AuthUser, applicationId: string, input: StatusEventInput) {
    const key = input.idempotencyKey ?? `${applicationId}:${input.kind}:${input.toStatus}`;
    return this.prisma.serializable(async (tx) => {
      const dup = await tx.applicationStatusEvent.findUnique({ where: { idempotencyKey: key } });
      if (dup) return { event: dup, duplicate: true };

      const app = await tx.ipoApplication.findUnique({
        where: { id: applicationId },
        include: { fundBlock: true, investor: { select: { fullName: true, assignedManagerId: true } }, ipo: { select: { name: true } } },
      });
      if (!app) throw new NotFoundException('Application not found');

      let from: string;
      if (input.kind === 'BID') {
        const to = input.toStatus as BidStatus;
        from = app.bidStatus;
        if (!BID_FLOW[app.bidStatus]?.includes(to)) throw new ConflictException(`Bid cannot move from ${from} to ${to}`);
        // Re-check before preparing or submitting: e.g. a shared default UPI assigned later holds it.
        let paymentUpi = app.upiId;
        if (to === 'PREPARED' || to === 'SUBMITTED') {
          const { issues, upiId } = await this.validate(tx, app.investorId, app.ipoId, app.bankAccountId, Number(app.amountPaise), app.sharedPoolId);
          paymentUpi = upiId;
          if (issues.length) throw new BadRequestException({ message: `Held for review: ${issues.join('; ')}`, errors: issues });
        }
        await tx.ipoApplication.update({ where: { id: app.id }, data: { upiId: paymentUpi, bidStatus: to, externalRef: input.externalRef ?? app.externalRef } });
        if (to === 'REJECTED' || to === 'CANCELLED') await this.unwindBlock(tx, app.fundBlock?.id);
        if (to === 'REJECTED') {
          const msg = { type: 'APPLICATION_REJECTED', title: `${app.ipo.name}: application ${app.code} rejected`, body: app.investor.fullName, link: `/bids/${app.id}` };
          await this.notify.toUsers([app.investor.assignedManagerId], msg, tx);
          await this.notify.toAdmins(msg, tx);
        }
      } else if (input.kind === 'MANDATE') {
        const to = input.toStatus as MandateStatus;
        from = app.mandateStatus;
        if (!MANDATE_FLOW[app.mandateStatus]?.includes(to)) throw new ConflictException(`Mandate cannot move from ${from} to ${to}`);
        if (to === 'DEBITED') throw new BadRequestException('Use "confirm allotment debit" to record a debit');
        if (to === 'PENDING_APPROVAL') {
          if (app.bidStatus === 'DRAFT') throw new BadRequestException('Application has not passed checks');
          const { issues } = await this.validate(tx, app.investorId, app.ipoId, app.bankAccountId, Number(app.amountPaise), app.sharedPoolId);
          if (issues.length) throw new BadRequestException({ message: `Held for review: ${issues.join('; ')}`, errors: issues });
        }
        await this.applyMandateBlock(tx, app.id, app.bankAccountId, Number(app.amountPaise), app.fundBlock, to);
        await tx.ipoApplication.update({ where: { id: app.id }, data: { mandateStatus: to } });
        if (to === 'PENDING_APPROVAL') {
          await this.notify.toUsers(
            [app.investor.assignedManagerId],
            { type: 'MANDATE_PENDING', title: `UPI mandate pending: ${app.investor.fullName}`, body: `${app.ipo.name} · ${app.code}`, link: `/bids/${app.id}` },
            tx,
          );
        }
      } else {
        throw new BadRequestException('Allotment results are recorded through the allotment endpoints');
      }

      const event = await tx.applicationStatusEvent.create({
        data: {
          applicationId: app.id,
          kind: input.kind,
          fromStatus: from,
          toStatus: input.toStatus,
          source: input.source ?? 'MANUAL',
          externalRef: input.externalRef,
          note: input.note,
          idempotencyKey: key,
          createdById: user.id,
        },
      });
      await this.audit.log(user, `application.${input.kind.toLowerCase()}_status`, 'IpoApplication', app.id, { before: { status: from }, after: { status: input.toStatus } }, tx);
      return { event, duplicate: false };
    });
  }

  private async setBlock(tx: Tx, blockId: string, from: FundBlockState, to: FundBlockState, extra: Prisma.FundBlockUpdateInput = {}) {
    if (!canTransitionBlock(from, to)) throw new ConflictException(`Fund block cannot move from ${from} to ${to}`);
    await tx.fundBlock.update({
      where: { id: blockId },
      data: {
        status: to as FundBlockStatus,
        ...(to === 'CONFIRMED' ? { confirmedAt: new Date() } : {}),
        ...(to === 'RELEASED' ? { releasedAt: new Date() } : {}),
        ...extra,
      },
    });
  }

  private async applyMandateBlock(
    tx: Tx,
    applicationId: string,
    bankAccountId: string,
    amountPaise: number,
    block: { id: string; status: FundBlockStatus } | null,
    to: MandateStatus,
  ) {
    if (to === 'PENDING_APPROVAL') {
      if (!block) await tx.fundBlock.create({ data: { applicationId, bankAccountId, amountPaise: BigInt(amountPaise), status: 'PENDING' } });
      else if (block.status === 'FAILED') await tx.fundBlock.update({ where: { id: block.id }, data: { status: 'PENDING' } });
      return;
    }
    if (!block) throw new ConflictException('No mandate request recorded for this application');
    if (to === 'APPROVED') return; // approval alone is not yet a confirmed bank block
    if (to === 'BLOCK_CONFIRMED') return this.setBlock(tx, block.id, block.status, 'CONFIRMED');
    if (to === 'FAILED') return this.setBlock(tx, block.id, block.status, 'FAILED');
    if (to === 'RELEASE_EXPECTED') return this.setBlock(tx, block.id, block.status, 'RELEASE_EXPECTED');
    if (to === 'RELEASED') {
      if (block.status === 'CONFIRMED') await this.setBlock(tx, block.id, 'CONFIRMED', 'RELEASE_EXPECTED');
      const fresh = await tx.fundBlock.findUniqueOrThrow({ where: { id: block.id } });
      return this.setBlock(tx, block.id, fresh.status, 'RELEASED');
    }
  }

  /** On rejection/cancellation: pending blocks fail; confirmed blocks await bank release. */
  private async unwindBlock(tx: Tx, blockId?: string) {
    if (!blockId) return;
    const b = await tx.fundBlock.findUniqueOrThrow({ where: { id: blockId } });
    if (b.status === 'PENDING') await this.setBlock(tx, b.id, 'PENDING', 'FAILED');
    else if (b.status === 'CONFIRMED') {
      await this.setBlock(tx, b.id, 'CONFIRMED', 'RELEASE_EXPECTED');
      await tx.ipoApplication.update({ where: { id: b.applicationId }, data: { mandateStatus: 'RELEASE_EXPECTED' } });
    }
  }

  // ─────────────────────────── Allotments ───────────────────────────

  /** Record the registrar's allotment result. No cash moves yet. */
  async recordAllotment(tx: Tx, user: AuthUser, applicationId: string, allottedQty: number, importRunId?: string) {
    const app = await tx.ipoApplication.findUnique({
      where: { id: applicationId },
      include: { fundBlock: true, allotment: true, ipo: true, investor: { select: { fullName: true, assignedManagerId: true } } },
    });
    if (!app) throw new NotFoundException('Application not found');
    if (app.allotment) {
      if (app.allotment.allottedQty === allottedQty) return { allotment: app.allotment, duplicate: true };
      throw new ConflictException('An allotment is already recorded. Use reconciliation to correct it.');
    }
    if (app.bidStatus !== 'ACCEPTED' && app.bidStatus !== 'SUBMITTED') throw new BadRequestException(`Bid is ${app.bidStatus}; only accepted bids can be allotted`);
    if (!app.fundBlock || app.fundBlock.status !== 'CONFIRMED') throw new BadRequestException('Fund block is not confirmed for this application');

    const issuePrice = Number(app.bidPricePaise);
    const r = allotmentResult(app.quantity, allottedQty, issuePrice, Number(app.fundBlock.amountPaise));
    const allotment = await tx.allotment.create({
      data: {
        applicationId: app.id,
        appliedQty: app.quantity,
        allottedQty,
        issuePricePaise: BigInt(issuePrice),
        costPaise: BigInt(r.costPaise),
        status: r.outcome,
        importRunId,
      },
    });
    await tx.ipoApplication.update({ where: { id: app.id }, data: { allotmentStatus: r.outcome as AllotmentStatus, bidStatus: 'ACCEPTED' } });
    if (r.outcome === 'NOT_ALLOTTED') {
      await this.setBlock(tx, app.fundBlock.id, 'CONFIRMED', 'RELEASE_EXPECTED');
      await tx.ipoApplication.update({ where: { id: app.id }, data: { mandateStatus: 'RELEASE_EXPECTED' } });
    }
    await tx.applicationStatusEvent.create({
      data: {
        applicationId: app.id,
        kind: 'ALLOTMENT',
        fromStatus: app.allotmentStatus,
        toStatus: r.outcome,
        source: importRunId ? 'IMPORT' : 'MANUAL',
        note: `${allottedQty} of ${app.quantity} shares · cost ${formatINR(r.costPaise)}`,
        idempotencyKey: `${app.id}:ALLOTMENT:${r.outcome}`,
        createdById: user.id,
      },
    });
    await this.audit.log(user, 'allotment.recorded', 'IpoApplication', app.id, { after: allotment }, tx);
    if (r.outcome !== 'NOT_ALLOTTED') {
      await this.notify.toUsers(
        [app.investor.assignedManagerId],
        { type: 'ALLOTMENT_RESULT', title: `Allotted: ${app.investor.fullName} — ${app.ipo.name}`, body: `${allottedQty} shares`, link: `/allotments` },
        tx,
      );
    }
    return { allotment, duplicate: false };
  }

  /**
   * Bank has debited the allotment cost: post the ledger debit, convert the block, and
   * mark any remainder as release-expected. Shares are added to holdings.
   */
  async confirmAllotmentDebit(user: AuthUser, applicationId: string, reference?: string) {
    return this.prisma.serializable(async (tx) => {
      const app = await tx.ipoApplication.findUnique({ where: { id: applicationId }, include: { fundBlock: true, allotment: true, ipo: true } });
      if (!app?.allotment) throw new BadRequestException('No allotment recorded');
      const al = app.allotment;
      if (al.allottedQty === 0) throw new BadRequestException('Nothing was allotted, so there is no debit');
      if (app.allotmentStatus === 'CONFIRMED') {
        if (app.fundingBankId) return { duplicate: true, transaction: { code: `IPO-${app.code}` } };
        const txn = await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: `allotment-debit:${app.id}` } });
        return { duplicate: true, transaction: txn };
      }
      const block = app.fundBlock;
      if (!block || block.status !== 'CONFIRMED') throw new ConflictException('Fund block is not in a confirmed state');
      const cost = Number(al.costPaise);
      const remainder = Number(block.amountPaise) - cost;

      // Release the block first so the debit is checked against freed funds, then post.
      if (remainder > 0) await this.setBlock(tx, block.id, 'CONFIRMED', 'RELEASE_EXPECTED', { amountPaise: BigInt(remainder) });
      else await this.setBlock(tx, block.id, 'CONFIRMED', 'CONVERTED');

      let txn: { code: string };
      if (app.fundingBankId) {
        txn = { code: `IPO-${app.code}` };
        await this.audit.log(user, 'fm.allotment_debit', 'IpoApplication', app.id, { after: { fundingBankId: app.fundingBankId, costPaise: cost, reference } }, tx);
      } else {
        ({ txn } = await this.finance.post(tx, user, {
        type: 'ALLOTMENT_DEBIT',
        category: 'IPO allotment',
        entries: [{ bankAccountId: app.bankAccountId, amountPaise: -cost }],
        txnDate: new Date(),
        note: `${app.ipo.name}: ${al.allottedQty} shares × ${formatINR(Number(al.issuePricePaise))}`,
        reference,
        idempotencyKey: `allotment-debit:${app.id}`,
        applicationId: app.id,
      }));

      }
      await tx.ipoApplication.update({
        where: { id: app.id },
        data: { allotmentStatus: 'CONFIRMED', mandateStatus: remainder > 0 ? 'RELEASE_EXPECTED' : 'DEBITED' },
      });
      await tx.allotment.update({ where: { id: al.id }, data: { status: 'CONFIRMED' } });
      await tx.applicationStatusEvent.create({
        data: {
          applicationId: app.id,
          kind: 'ALLOTMENT',
          fromStatus: app.allotmentStatus,
          toStatus: 'CONFIRMED',
          source: 'MANUAL',
          externalRef: reference,
          note: `Debit ${txn.code} posted`,
          idempotencyKey: `${app.id}:ALLOTMENT:CONFIRMED`,
          createdById: user.id,
        },
      });
      return { duplicate: false, transaction: txn };
    });
  }

  /** Shares verified as credited to the investor's own demat account. */
  async confirmCredit(user: AuthUser, applicationId: string, creditedQty: number) {
    return this.prisma.$transaction(async (tx) => {
      const app = await tx.ipoApplication.findUnique({ where: { id: applicationId }, include: { allotment: true, ipo: true } });
      if (!app?.allotment) throw new BadRequestException('No allotment recorded');
      if (creditedQty < 0 || creditedQty > app.allotment.allottedQty) throw new BadRequestException('Credited quantity must be between 0 and the allotted quantity');
      const delta = creditedQty - app.allotment.creditedQty;
      await tx.allotment.update({ where: { id: app.allotment.id }, data: { creditedQty } });
      if (delta !== 0) {
        const symbol = app.ipo.isin ?? app.ipo.slug.toUpperCase();
        await tx.holding.upsert({
          where: { investorId_symbol: { investorId: app.investorId, symbol } },
          create: {
            investorId: app.investorId,
            ipoId: app.ipoId,
            isin: app.ipo.isin,
            symbol,
            quantity: creditedQty,
            avgCostPaise: app.allotment.issuePricePaise,
            source: 'ALLOTMENT',
            verifiedAt: new Date(),
          },
          update: { quantity: { increment: delta }, verifiedAt: new Date() },
        });
      }
      await this.audit.log(user, 'allotment.credit_confirmed', 'IpoApplication', app.id, { after: { creditedQty } }, tx);
      return { creditedQty };
    });
  }
}
