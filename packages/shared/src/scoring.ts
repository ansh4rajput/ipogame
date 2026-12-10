// Configurable IPO research scoring (roadmap §7.4).
// The score is an internal research aid — not a listing-gain, allotment or investment prediction.

export interface Criterion {
  key: string;
  label: string;
  weight: number; // percentage, all weights add to 100
}

export const DEFAULT_CRITERIA: Criterion[] = [
  { key: 'financials', label: 'Financial performance', weight: 25 },
  { key: 'valuation', label: 'Valuation and peer comparison', weight: 20 },
  { key: 'fundamentals', label: 'Business fundamentals', weight: 15 },
  { key: 'subscription', label: 'Subscription trends', weight: 15 },
  { key: 'issueRisk', label: 'Issue structure and financial risks', weight: 15 },
  { key: 'sentiment', label: 'Unofficial market sentiment', weight: 5 },
  { key: 'disclosure', label: 'Data quality and disclosures', weight: 5 },
];

export function validateCriteria(criteria: Criterion[]): string | null {
  if (criteria.length === 0) return 'At least one criterion is required';
  const keys = new Set<string>();
  for (const c of criteria) {
    if (keys.has(c.key)) return `Duplicate criterion key: ${c.key}`;
    keys.add(c.key);
    if (c.weight < 0) return `Negative weight for ${c.key}`;
  }
  const total = criteria.reduce((s, c) => s + c.weight, 0);
  if (Math.abs(total - 100) > 0.001) return `Weights must add to 100 (currently ${total})`;
  return null;
}

export interface ScoreResult {
  score: number; // 0–100, rescaled over available inputs
  breakdown: { key: string; label: string; weight: number; input: number | null; contribution: number }[];
  missing: string[];
  coveragePct: number; // share of total weight that had data
}

/** Inputs are 0–100 per criterion; null/undefined marks missing data. */
export function computeScore(criteria: Criterion[], inputs: Record<string, number | null | undefined>): ScoreResult {
  const err = validateCriteria(criteria);
  if (err) throw new Error(err);
  let weighted = 0;
  let coveredWeight = 0;
  const missing: string[] = [];
  const breakdown = criteria.map((c) => {
    const raw = inputs[c.key];
    if (raw === null || raw === undefined || Number.isNaN(raw)) {
      missing.push(c.key);
      return { key: c.key, label: c.label, weight: c.weight, input: null, contribution: 0 };
    }
    const input = Math.min(100, Math.max(0, raw));
    const contribution = (input * c.weight) / 100;
    weighted += contribution;
    coveredWeight += c.weight;
    return { key: c.key, label: c.label, weight: c.weight, input, contribution: round2(contribution) };
  });
  const score = coveredWeight === 0 ? 0 : (weighted / coveredWeight) * 100;
  return { score: round2(score), breakdown, missing, coveragePct: round2(coveredWeight) };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
