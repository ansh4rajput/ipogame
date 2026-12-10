// All money in the system is integer paise. These helpers are the only place
// rupee <-> paise conversion and Indian formatting happens.

export type Paise = number;

/** Convert a rupee amount (number or string like "1,00,000.50") to integer paise. */
export function rupeesToPaise(input: number | string): Paise {
  const s = String(input).replace(/[₹,\s]/g, '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) {
    throw new Error(`Invalid rupee amount: ${input}`);
  }
  const negative = s.startsWith('-');
  const [whole, frac = ''] = s.replace('-', '').split('.');
  const paise = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  if (!Number.isSafeInteger(paise)) throw new Error('Amount too large');
  return negative ? -paise : paise;
}

/** Group digits Indian style: 1234567 -> 12,34,567 */
function groupIndian(n: string): string {
  if (n.length <= 3) return n;
  const last3 = n.slice(-3);
  const rest = n.slice(0, -3);
  return rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + last3;
}

/** Format paise as ₹1,00,000 (or ₹1,00,000.50 when there are paise). */
export function formatINR(paise: Paise | bigint, opts: { decimals?: boolean } = {}): string {
  const p = typeof paise === 'bigint' ? Number(paise) : paise;
  const negative = p < 0;
  const abs = Math.abs(p);
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  let out = '₹' + groupIndian(String(rupees));
  if (opts.decimals || rem !== 0) out += '.' + String(rem).padStart(2, '0');
  return (negative ? '-' : '') + out;
}

/** Compact format for KPI cards: ₹10.00 Cr, ₹75.00 L, ₹9,500 */
export function formatINRCompact(paise: Paise | bigint): string {
  const p = typeof paise === 'bigint' ? Number(paise) : paise;
  const rupees = p / 100;
  const abs = Math.abs(rupees);
  const sign = rupees < 0 ? '-' : '';
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)} L`;
  return formatINR(p);
}
