// The one place that answers what a Line counts in. A Price in the catalog is a single
// figure, read per linear foot or per piece according to the Unit of the Line billing it
// (ADR-0008), so this module carries the choice and nothing about money.

/** The measure a Line counts in: linear feet, or pieces. */
export type LineUnit = 'lf' | 'qty';

/** The Unit a Line bills in unless it says otherwise. */
export const DEFAULT_LINE_UNIT: LineUnit = 'lf';

/** Every Unit a Line may bill in, in the order the quote shows their totals. */
export const LINE_UNITS: readonly LineUnit[] = [DEFAULT_LINE_UNIT, 'qty'];

/** How one Unit is written, wherever a Line speaks of it. */
export interface UnitWords {
  /** How it is named in a choice, such as the quote row's Unit control. */
  choice: string;
  /** How it follows a quantity. */
  quantitySuffix: string;
  /** How it follows a per-Unit Price. */
  priceSuffix: string;
  /** How it reads inside a sentence about a number. */
  quantityLabel: string;
  /** Whether it counts whole things, so a quantity has to be a whole number. */
  whole: boolean;
}

export const UNIT_WORDS: Record<LineUnit, UnitWords> = {
  lf: {
    choice: 'Linear ft',
    quantitySuffix: 'lf',
    priceSuffix: '/lf',
    quantityLabel: 'linear feet',
    whole: false,
  },
  qty: {
    choice: 'Pieces',
    quantitySuffix: 'pcs',
    priceSuffix: '/pc',
    quantityLabel: 'a piece count',
    whole: true,
  },
};

function isLineUnit(raw: string): raw is LineUnit {
  return (LINE_UNITS as readonly string[]).includes(raw);
}

/**
 * The Unit a payload names, or null when it names one the app does not bill in. Absent —
 * `undefined`, `null` or blanks — is linear feet, so every payload written before a Line
 * could choose keeps quoting exactly as it did.
 */
export function parseLineUnit(raw: unknown): LineUnit | null {
  if (raw === undefined || raw === null) return DEFAULT_LINE_UNIT;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return DEFAULT_LINE_UNIT;
  return isLineUnit(trimmed) ? trimmed : null;
}

/** `14.5` — a quantity at the two decimals a quote prints, and no more. */
function formatQuantity(quantity: number): string {
  return quantity.toLocaleString('en-CA', { maximumFractionDigits: 2 });
}

/** A quantity read in its Unit: `12.5 lf` or `3 pcs`. */
export function formatLineQuantity(quantity: number, unit: LineUnit): string {
  return `${formatQuantity(quantity)} ${UNIT_WORDS[unit].quantitySuffix}`;
}

/** A quantity a Line bills in, whatever its Unit. */
export interface UnitQuantity {
  quantity: number;
  unit: LineUnit;
}

/**
 * The total of each Unit across a set of Lines, in the Units that apply and never across
 * them: 12 lf plus 3 pieces is 12 lf and 3 pcs, not 15 of anything. A quantity that is not
 * a positive number counts as nothing, so a half-typed Line never breaks the footer.
 */
export function unitTotals(lines: readonly UnitQuantity[]): UnitQuantity[] {
  return LINE_UNITS.flatMap((unit) => {
    const billed = lines.filter((line) => line.unit === unit);
    if (billed.length === 0) return [];
    const quantity = billed.reduce(
      (total, line) =>
        total + (Number.isFinite(line.quantity) && line.quantity > 0 ? line.quantity : 0),
      0
    );
    return [{ unit, quantity }];
  });
}

/** The footer's totals, side by side: `14.5 lf · 3 pcs`, or just the Units that apply. */
export function formatQuantityTotals(lines: readonly UnitQuantity[]): string {
  return unitTotals(lines)
    .map((total) => formatLineQuantity(total.quantity, total.unit))
    .join(' · ');
}
