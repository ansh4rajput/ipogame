export { formatINR, formatINRCompact } from '@ipo/shared';

export function fmtDate(d?: string | Date | null, withTime = false) {
  if (!d) return '—';
  const dt = typeof d === 'string' ? new Date(d) : d;
  return dt.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
    timeZone: 'Asia/Kolkata',
  });
}

export function label(s?: string | null) {
  if (!s) return '—';
  return s
    .toLowerCase()
    .split('_')
    .map((w, i) => (i === 0 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
}

export function num(n?: number | null) {
  return n === null || n === undefined ? '—' : n.toLocaleString('en-IN');
}
