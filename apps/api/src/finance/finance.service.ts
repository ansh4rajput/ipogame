import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { LedgerTxnType, Prisma } from '@ipo/database';
import { bankPosition, BankPosition, checkSufficientFunds, formatINR, sumPositions, type FundBlockState } from '@ipo/shared';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications';
import { AuthUser } from '../common/auth-user';

type Db = PrismaService | Prisma.TransactionClient;

export interface PostEntry {
  bankAccountId: string;
  amountPaise: number; // signed
}

export interface PostTxnInput {
  type: LedgerTxnType;
  entries: PostEntry[];
  txnDate: Date;
  idempotencyKey: string;
  category?: string;
  note?: string;
  recipient?: string;
  reference?: string;
  applicationId?: string;
  reversesId?: string;
  /** Debits are checked against available (unblocked) funds unless explicitly skipped. */
  skipFundsCheck?: boolean;
}

@Injectable()
export class FinanceService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private notify: NotificationsService,
  ) {}

  /** Positions for a set of bank accounts (or all), computed from ledger entries and fund blocks. */
  async positions(where: Prisma.BankAccountWhereInput = {}, db: Db = this.prisma): Promise<Map<string, BankPosition>> {
    const banks = await db.bankAccount.findMany({ where, select: { id: true } });
    const ids = banks.map((b) => b.id);
    if (ids.length === 0) return new Map();
    const [sums, blocks] = await Promise.all([
      db.ledgerEntry.groupBy({ by: ['bankAccountId'], where: { bankAccountId: { in: ids } }, _sum: { amountPaise: true } }),
      db.fundBlock.groupBy({
        by: ['bankAccountId', 'status'],
        where: { application: { fundingBankId: null }, bankAccountId: { in: ids }, status: { in: ['PENDING', 'CONFIRMED', 'RELEASE_EXPECTED'] } },
        _sum: { amountPaise: true },
      }),
    ]);
    const ledger = new Map(sums.map((s) => [s.bankAccountId, Number(s._sum.amountPaise ?? 0)]));
    const blockMap = new Map<string, { amountPaise: number; status: FundBlockState }[]>();
    for (const b of blocks) {
      const arr = blockMap.get(b.bankAccountId) ?? [];
      arr.push({ amountPaise: Number(b._sum.amountPaise ?? 0), status: b.status });
      blockMap.set(b.bankAccountId, arr);
    }
    return new Map(ids.map((id) => [id, bankPosition(ledger.get(id) ?? 0, blockMap.get(id) ?? [])]));
  }

  async totals(where: Prisma.BankAccountWhereInput = {}, db: Db = this.prisma): Promise<BankPosition> {
    return sumPositions([...(await this.positions(where, db)).values()]);
  }

  /**
   * Post a ledger transaction atomically. Idempotent: replaying the same key returns the
   * original transaction instead of creating a duplicate. Must run inside a serializable tx.
   */
  async post(tx: Prisma.TransactionClient, user: AuthUser, input: PostTxnInput) {
    const existing = await tx.ledgerTransaction.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      include: { entries: true },
    });
    if (existing) return { txn: existing, duplicate: true };

    if (input.entries.length === 0) throw new BadRequestException('Transaction has no entries');
    for (const e of input.entries) {
      if (!Number.isSafeInteger(e.amountPaise) || e.amountPaise === 0) throw new BadRequestException('Invalid amount');
    }

    if (!input.skipFundsCheck) {
      const debits = new Map<string, number>();
      for (const e of input.entries) if (e.amountPaise < 0) debits.set(e.bankAccountId, (debits.get(e.bankAccountId) ?? 0) - e.amountPaise);
      if (debits.size) {
        const pos = await this.positions({ id: { in: [...debits.keys()] } }, tx);
        for (const [bankId, amt] of debits) {
          const p = pos.get(bankId)!;
          const check = checkSufficientFunds(p, amt);
          if (!check.ok) {
            throw new ConflictException({
              message: `Insufficient recorded available balance. Short by ${formatINR(check.shortfall)}. Reconcile the bank balance before posting this debit.`,
              shortfallPaise: check.shortfall,
            });
          }
        }
      }
    }

    const code = await this.prisma.nextCode(tx, 'TXN', 6);
    const txn = await tx.ledgerTransaction.create({
      data: {
        code,
        type: input.type,
        txnDate: input.txnDate,
        category: input.category,
        note: input.note,
        recipient: input.recipient,
        reference: input.reference,
        idempotencyKey: input.idempotencyKey,
        applicationId: input.applicationId,
        reversesId: input.reversesId,
        createdById: user.id,
        entries: { create: input.entries.map((e) => ({ bankAccountId: e.bankAccountId, amountPaise: BigInt(e.amountPaise) })) },
      },
      include: { entries: true },
    });
    await this.audit.log(user, `ledger.${input.type.toLowerCase()}`, 'LedgerTransaction', txn.id, { after: txn }, tx);
    return { txn, duplicate: false };
  }

  /** Reverse a transaction with equal and opposite entries (history is never edited). */
  async reverse(tx: Prisma.TransactionClient, user: AuthUser, transactionId: string, reason: string) {
    const original = await tx.ledgerTransaction.findUnique({ where: { id: transactionId }, include: { entries: true, reversedBy: true } });
    if (!original) throw new BadRequestException('Transaction not found');
    if (original.reversedBy) throw new ConflictException('Transaction has already been reversed');
    if (original.reversesId) throw new BadRequestException('A reversal cannot itself be reversed');
    return this.post(tx, user, {
      type: 'ADJUSTMENT',
      category: 'Reversal',
      entries: original.entries.map((e) => ({ bankAccountId: e.bankAccountId, amountPaise: -Number(e.amountPaise) })),
      txnDate: new Date(),
      idempotencyKey: `reversal:${original.id}`,
      note: `Reversal of ${original.code}: ${reason}`,
      reversesId: original.id,
      skipFundsCheck: true,
    });
  }

  async alertDiscrepancy(bankLabel: string, differencePaise: number, db?: Db) {
    await this.notify.toAdmins(
      {
        type: 'FINANCIAL_DISCREPANCY',
        title: `Reconciliation difference on ${bankLabel}`,
        body: `Statement differs from ledger by ${formatINR(differencePaise)}`,
        link: '/finance/reconciliation',
      },
      db,
    );
  }
}
