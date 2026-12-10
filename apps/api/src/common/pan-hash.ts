import { createHmac } from 'node:crypto';
import { normalisePan } from '@ipo/shared';

/**
 * Keyed hash of a PAN for duplicate detection without storing the PAN itself.
 * Uses PAN_HASH_KEY (falls back to JWT_SECRET). Changing the key breaks duplicate detection.
 */
export function panHash(pan: string): string {
  const key = process.env.PAN_HASH_KEY || process.env.JWT_SECRET;
  if (!key) throw new Error('PAN_HASH_KEY or JWT_SECRET must be set');
  return createHmac('sha256', key).update(normalisePan(pan)).digest('hex');
}
