// Shared formatting helpers used by BOTH the frontend (src/) and the backend (server/).

/**
 * The largest amount the catalog holds, in cents: $1,000,000.00. A Price, a Charge and every
 * figure a quote prints are money, so the ceiling is stated once, beside the money it bounds.
 */
export const MAX_AMOUNT_CENTS = 100_000_000;

export function formatCAD(cents: number): string {
  const value = cents / 100;
  return `$${value.toLocaleString('en-CA', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Splits a formatted amount into its currency symbol and its digits. The quote documents
 * give the symbol its own position so that, across two printed lines, the symbols and the
 * leading digits of the amounts line up even when the amounts have different widths.
 */
export function splitCAD(money: string): { symbol: string; digits: string } {
  return { symbol: money[0], digits: money.slice(1) };
}

/**
 * A plain non-negative decimal number, nothing else: digits with an optional fractional part.
 * Rejects scientific notation (`1e3`), hex (`0x10`), `Infinity` and anything `Number()` would
 * otherwise silently accept — a price field must hold a price, not a JavaScript expression.
 */
const DECIMAL_INPUT_REGEX = /^\d+(\.\d+)?$/;

/**
 * Dollars typed into a price field, read as cents. Thousands separators are stripped (the app
 * formats in `en-CA`, where the comma separates thousands), and the result must be a plain
 * decimal number — `1e3` or `0x10` are refused rather than read as $1000 or $16.
 */
export function dollarsInputToCents(raw: string): number | null {
  const cleaned = raw.trim().replace(/,/g, '');
  if (!cleaned || !DECIMAL_INPUT_REGEX.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

export function centsToDollarsInput(cents: number): string {
  return (cents / 100).toFixed(2);
}

export function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Compact `36" x 10'` dimensions label. */
export function formatMeasureDimensions(
  widthIn: number | null | undefined,
  lengthFt: number | null | undefined
): string | null {
  const fmt = (n: number) => n.toLocaleString('en-CA', { maximumFractionDigits: 2 });
  const w = widthIn && widthIn > 0 ? `${fmt(widthIn)}"` : null;
  const l = lengthFt && lengthFt > 0 ? `${fmt(lengthFt)}'` : null;
  if (w && l) return `${w} x ${l}`;
  return w || l;
}
