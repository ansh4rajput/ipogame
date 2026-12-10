// PAN handling. The clear PAN is used only transiently to validate, hash and mask.

export const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

export function normalisePan(pan: string): string {
  return pan.trim().toUpperCase();
}

export function isValidPan(pan: string): boolean {
  return PAN_REGEX.test(normalisePan(pan));
}

/** ABCDE1234F -> XXXXX1234F */
export function maskPan(pan: string): string {
  const p = normalisePan(pan);
  return 'XXXXX' + p.slice(5);
}

/** 123456789012 -> XXXXXXXX9012 */
export function maskAccountNumber(acct: string): string {
  const digits = acct.replace(/\s/g, '');
  return 'X'.repeat(Math.max(0, digits.length - 4)) + digits.slice(-4);
}

export const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const UPI_REGEX = /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}$/;
export const MOBILE_REGEX = /^[6-9]\d{9}$/;
