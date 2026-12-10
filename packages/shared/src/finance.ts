// Central financial calculation engine (roadmap §6.6–6.7).
// Pure functions: the API feeds them database aggregates; the UI only displays results.

import type { Paise } from './money';

export type FundBlockState =
  | 'PENDING'
  | 'CONFIRMED'
  | 'RELEASE_EXPECTED'
  | 'RELEASED'
  | 'CONVERTED'
  | 'FAILED';

export interface BlockLike {
  amountPaise: Paise;
  status: FundBlockState;
}

export interface BankPosition {
  /** Opening balance + posted credits − posted debits */
  ledgerBalance: Paise;
  /** Mandates requested but not yet confirmed by the bank */
  pendingBlock: Paise;
  /** Blocks confirmed by the bank (includes blocks awaiting release confirmation) */
  confirmedBlock: Paise;
  /** Part of confirmedBlock expected to be released after a no/partial allotment */
  releaseExpected: Paise;
  /** ledgerBalance − confirmedBlock */
  available: Paise;
  /** available − pendingBlock */
  projectedAvailable: Paise;
}

/** Sum signed ledger entries (credit +, debit −). */
export function ledgerBalance(entries: { amountPaise: Paise }[]): Paise {
  return entries.reduce((sum, e) => sum + e.amountPaise, 0);
}

/**
 * Bank-level position. Blocks never touch the cash ledger: a confirmed block
 * reduces *available* funds only; an allotment debit is posted to the ledger and
 * the matching block becomes CONVERTED (no longer restricting funds).
 */
export function bankPosition(ledger: Paise, blocks: BlockLike[]): BankPosition {
  let pendingBlock = 0;
  let confirmedBlock = 0;
  let releaseExpected = 0;
  for (const b of blocks) {
    if (b.status === 'PENDING') pendingBlock += b.amountPaise;
    else if (b.status === 'CONFIRMED') confirmedBlock += b.amountPaise;
    else if (b.status === 'RELEASE_EXPECTED') {
      // Still held by the bank until it confirms the release.
      confirmedBlock += b.amountPaise;
      releaseExpected += b.amountPaise;
    }
  }
  const available = ledger - confirmedBlock;
  return {
    ledgerBalance: ledger,
    pendingBlock,
    confirmedBlock,
    releaseExpected,
    available,
    projectedAvailable: available - pendingBlock,
  };
}

/** Roll bank positions up to a Financial Manager or the whole organisation. */
export function sumPositions(positions: BankPosition[]): BankPosition {
  return positions.reduce<BankPosition>(
    (acc, p) => ({
      ledgerBalance: acc.ledgerBalance + p.ledgerBalance,
      pendingBlock: acc.pendingBlock + p.pendingBlock,
      confirmedBlock: acc.confirmedBlock + p.confirmedBlock,
      releaseExpected: acc.releaseExpected + p.releaseExpected,
      available: acc.available + p.available,
      projectedAvailable: acc.projectedAvailable + p.projectedAvailable,
    }),
    {
      ledgerBalance: 0,
      pendingBlock: 0,
      confirmedBlock: 0,
      releaseExpected: 0,
      available: 0,
      projectedAvailable: 0,
    },
  );
}

/** Allowed fund-block transitions. Anything else is rejected (prevents double counting). */
const BLOCK_TRANSITIONS: Record<FundBlockState, FundBlockState[]> = {
  PENDING: ['CONFIRMED', 'FAILED'],
  CONFIRMED: ['CONVERTED', 'RELEASE_EXPECTED'],
  RELEASE_EXPECTED: ['RELEASED'],
  RELEASED: [],
  CONVERTED: [],
  FAILED: [],
};

export function canTransitionBlock(from: FundBlockState, to: FundBlockState): boolean {
  return BLOCK_TRANSITIONS[from].includes(to);
}

/** A debit is allowed only if the recorded available balance covers it. */
export function checkSufficientFunds(position: BankPosition, debit: Paise): { ok: boolean; shortfall: Paise } {
  const shortfall = debit - position.available;
  return { ok: shortfall <= 0, shortfall: Math.max(0, shortfall) };
}

/** Reconciliation: positive difference means the bank statement shows more than the ledger. */
export function reconciliationDifference(statement: Paise, ledger: Paise): Paise {
  return statement - ledger;
}
