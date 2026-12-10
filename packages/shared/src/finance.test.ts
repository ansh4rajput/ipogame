import { describe, expect, it } from 'vitest';
import {
  bankPosition,
  canTransitionBlock,
  checkSufficientFunds,
  ledgerBalance,
  reconciliationDifference,
  sumPositions,
  type BlockLike,
} from './finance';
import { allotmentResult, applicationAmount, maxRetailLots, RETAIL_LIMIT_PAISE } from './ipo';
import { formatINR, formatINRCompact, rupeesToPaise } from './money';
import { computeScore, DEFAULT_CRITERIA, validateCriteria } from './scoring';
import { isValidPan, maskAccountNumber, maskPan } from './identity';

const L = (rupees: number) => rupees * 100; // rupees → paise

describe('money', () => {
  it('converts rupees to paise without float errors', () => {
    expect(rupeesToPaise('1,00,000')).toBe(10_000_000);
    expect(rupeesToPaise('0.1')).toBe(10);
    expect(rupeesToPaise(0.29)).toBe(29);
    expect(rupeesToPaise('-25000.5')).toBe(-2_500_050);
    expect(() => rupeesToPaise('12.345')).toThrow();
    expect(() => rupeesToPaise('abc')).toThrow();
  });
  it('formats Indian currency', () => {
    expect(formatINR(L(100000))).toBe('₹1,00,000');
    expect(formatINR(L(10000000))).toBe('₹1,00,00,000');
    expect(formatINR(150)).toBe('₹1.50');
    expect(formatINR(-L(25000))).toBe('-₹25,000');
    expect(formatINRCompact(L(10_00_00_000))).toBe('₹10.00 Cr');
    expect(formatINRCompact(L(75_00_000))).toBe('₹75.00 L');
  });
});

describe('ledger (roadmap §6.10 mandatory cases)', () => {
  it('₹1 lakh added increases the ledger by ₹1 lakh', () => {
    expect(ledgerBalance([{ amountPaise: L(500000) }, { amountPaise: L(100000) }])).toBe(L(600000));
  });
  it('₹20,000 debited decreases the ledger by ₹20,000', () => {
    expect(ledgerBalance([{ amountPaise: L(100000) }, { amountPaise: -L(20000) }])).toBe(L(80000));
  });
  it('internal transfer leaves the consolidated balance unchanged', () => {
    const sbi = bankPosition(ledgerBalance([{ amountPaise: L(600000) }, { amountPaise: -L(50000) }]), []);
    const iob = bankPosition(ledgerBalance([{ amountPaise: L(300000) }, { amountPaise: L(50000) }]), []);
    expect(sumPositions([sbi, iob]).ledgerBalance).toBe(L(900000));
  });
});

describe('blocks', () => {
  const ledger = L(1050000);
  it('pending mandate increases pending amount but not confirmed block', () => {
    const p = bankPosition(ledger, [{ amountPaise: L(100000), status: 'PENDING' }]);
    expect(p.pendingBlock).toBe(L(100000));
    expect(p.confirmedBlock).toBe(0);
    expect(p.available).toBe(ledger);
    expect(p.projectedAvailable).toBe(ledger - L(100000));
  });
  it('confirmed block reduces available, gross balance unchanged', () => {
    const p = bankPosition(ledger, [{ amountPaise: L(300000), status: 'CONFIRMED' }]);
    expect(p.ledgerBalance).toBe(ledger);
    expect(p.available).toBe(L(750000));
  });
  it('matches the roadmap simulator example', () => {
    const p = bankPosition(L(1050000), [
      { amountPaise: L(300000), status: 'CONFIRMED' },
      { amountPaise: L(100000), status: 'PENDING' },
    ]);
    expect(p.available).toBe(L(750000));
    expect(p.projectedAvailable).toBe(L(650000));
  });
  it('release-expected funds stay restricted until the bank confirms', () => {
    const p = bankPosition(ledger, [{ amountPaise: L(200000), status: 'RELEASE_EXPECTED' }]);
    expect(p.available).toBe(ledger - L(200000));
    expect(p.releaseExpected).toBe(L(200000));
    const after = bankPosition(ledger, [{ amountPaise: L(200000), status: 'RELEASED' }]);
    expect(after.available).toBe(ledger);
  });
  it('converted block (allotment debited) no longer restricts funds — no double count', () => {
    const blocks: BlockLike[] = [{ amountPaise: L(14000), status: 'CONVERTED' }];
    const p = bankPosition(ledger - L(14000), blocks);
    expect(p.available).toBe(ledger - L(14000));
  });
  it('rejects invalid or duplicate block transitions', () => {
    expect(canTransitionBlock('PENDING', 'CONFIRMED')).toBe(true);
    expect(canTransitionBlock('CONFIRMED', 'CONFIRMED')).toBe(false);
    expect(canTransitionBlock('RELEASED', 'CONFIRMED')).toBe(false);
    expect(canTransitionBlock('CONVERTED', 'RELEASE_EXPECTED')).toBe(false);
  });
  it('flags insufficient funds instead of going negative', () => {
    const p = bankPosition(L(10000), [{ amountPaise: L(5000), status: 'CONFIRMED' }]);
    expect(checkSufficientFunds(p, L(6000))).toEqual({ ok: false, shortfall: L(1000) });
    expect(checkSufficientFunds(p, L(5000)).ok).toBe(true);
  });
  it('reconciliation difference', () => {
    expect(reconciliationDifference(L(100), L(90))).toBe(L(10));
  });
});

describe('applications and allotments', () => {
  it('computes application amount and retail limit', () => {
    const a = applicationAmount(1, 14, L(1000));
    expect(a).toEqual({ quantity: 14, amountPaise: L(14000), withinRetailLimit: true });
    expect(applicationAmount(15, 14, L(1000)).withinRetailLimit).toBe(false);
    expect(maxRetailLots(14, L(1000))).toBe(14);
    expect(14 * 14 * L(1000)).toBeLessThanOrEqual(RETAIL_LIMIT_PAISE);
  });
  it('partial allotment posts only the actual cost and releases the rest', () => {
    const r = allotmentResult(28, 14, L(1000), L(28000));
    expect(r).toEqual({ outcome: 'PARTIALLY_ALLOTTED', costPaise: L(14000), releasablePaise: L(14000) });
  });
  it('no allotment releases the full block', () => {
    expect(allotmentResult(14, 0, L(1000), L(14000))).toEqual({
      outcome: 'NOT_ALLOTTED',
      costPaise: 0,
      releasablePaise: L(14000),
    });
  });
  it('rejects impossible allotments', () => {
    expect(() => allotmentResult(14, 15, L(1000), L(14000))).toThrow();
  });
});

describe('scoring', () => {
  it('default weights add to 100', () => {
    expect(validateCriteria(DEFAULT_CRITERIA)).toBeNull();
  });
  it('is reproducible and rescales for missing data', () => {
    const inputs = { financials: 80, valuation: 60, fundamentals: 70, subscription: 90, issueRisk: 50, sentiment: 40, disclosure: 100 };
    const a = computeScore(DEFAULT_CRITERIA, inputs);
    const b = computeScore(DEFAULT_CRITERIA, inputs);
    expect(a.score).toBe(b.score);
    expect(a.score).toBe(70.5);
    const m = computeScore(DEFAULT_CRITERIA, { ...inputs, sentiment: null });
    expect(m.missing).toEqual(['sentiment']);
    expect(m.coveragePct).toBe(95);
  });
});

describe('identity', () => {
  it('validates and masks PAN and account numbers', () => {
    expect(isValidPan('abcde1234f')).toBe(true);
    expect(isValidPan('ABCD1234F')).toBe(false);
    expect(maskPan('ABCDE1234F')).toBe('XXXXX1234F');
    expect(maskAccountNumber('123456789012')).toBe('XXXXXXXX9012');
  });
});
