// Application and allotment calculations (roadmap §8.2, §9.2).

import type { Paise } from './money';

/** SEBI retail individual investor limit per application: ₹2,00,000. */
export const RETAIL_LIMIT_PAISE: Paise = 2_00_000 * 100;

export interface ApplicationAmount {
  quantity: number;
  amountPaise: Paise;
  withinRetailLimit: boolean;
}

export function applicationAmount(lots: number, lotSize: number, bidPricePaise: Paise): ApplicationAmount {
  if (!Number.isInteger(lots) || lots < 1) throw new Error('Lots must be a positive whole number');
  const quantity = lots * lotSize;
  const amountPaise = quantity * bidPricePaise;
  return { quantity, amountPaise, withinRetailLimit: amountPaise <= RETAIL_LIMIT_PAISE };
}

/** Largest number of lots that stays within the retail limit at the given price. */
export function maxRetailLots(lotSize: number, bidPricePaise: Paise): number {
  return Math.floor(RETAIL_LIMIT_PAISE / (lotSize * bidPricePaise));
}

export type AllotmentOutcome = 'ALLOTTED' | 'PARTIALLY_ALLOTTED' | 'NOT_ALLOTTED';

export interface AllotmentResult {
  outcome: AllotmentOutcome;
  costPaise: Paise;
  /** Blocked amount the bank should release (application amount − allotment cost). */
  releasablePaise: Paise;
}

export function allotmentResult(
  appliedQty: number,
  allottedQty: number,
  issuePricePaise: Paise,
  blockedPaise: Paise,
): AllotmentResult {
  if (allottedQty < 0 || allottedQty > appliedQty) {
    throw new Error('Allotted quantity must be between 0 and the applied quantity');
  }
  const costPaise = allottedQty * issuePricePaise;
  if (costPaise > blockedPaise) throw new Error('Allotment cost exceeds blocked amount');
  const outcome: AllotmentOutcome =
    allottedQty === 0 ? 'NOT_ALLOTTED' : allottedQty === appliedQty ? 'ALLOTTED' : 'PARTIALLY_ALLOTTED';
  return { outcome, costPaise, releasablePaise: blockedPaise - costPaise };
}

export function indicativeGain(quantity: number, marketPricePaise: Paise, costPaise: Paise): Paise {
  return quantity * marketPricePaise - costPaise;
}
