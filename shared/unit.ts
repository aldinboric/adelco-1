// The one place that answers what a Product sells in, and so what every Line that quotes it
// bills in (ADR-0011). A Price in the catalog is a single figure, read per the Unit of the
// Product it belongs to, so this module carries the measure and the words it is written in —
// never an amount. A Product that declares no Unit is Fixed Price, which the absence itself
// says: there is no fourth measure, and no flag beside it.

/** The measure a Product is sold in: linear feet, pieces, or pounds. */
export type LineUnit = 'lf' | 'qty' | 'lbs';

/**
 * What a Product declares it sells in: a measure, or nothing at all — and nothing at all is
 * Fixed Price, charged once rather than per unit (ADR-0011).
 */
export type ProductUnit = LineUnit | null;

/** The Unit a Product is sold in unless it declares otherwise. */
export const DEFAULT_LINE_UNIT: LineUnit = 'lf';

/** Every Unit a Product may be sold in, in the order the quote shows their totals. */
export const LINE_UNITS: readonly LineUnit[] = [DEFAULT_LINE_UNIT, 'qty', 'lbs'];

/**
 * What the catalog's Unit control sends for the choice that is no measure at all. A form
 * carries every choice as a string, so Fixed Price needs a name on the wire; the catalog
 * records it as null, and echoes it back as null.
 */
export const NO_UNIT_CHOICE = 'none';

/** Every choice the Unit control offers, in the order it lists them: the measures, then none. */
export const PRODUCT_UNIT_CHOICES: readonly ProductUnit[] = [...LINE_UNITS, null];

/** How one Unit is written, wherever a Product or a Line speaks of it. */
export interface UnitWords {
  /** How it is named in a choice, such as the catalog form's Unit control. */
  choice: string;
  /** How it follows a quantity. */
  quantitySuffix: string;
  /** What one of it is called in a Price: the `lf` of `$5.00/lf` and of `Price per lf`. */
  perUnit: string;
  /** How it reads inside a sentence about a number. */
  quantityLabel: string;
  /** Whether it counts whole things, so a quantity has to be a whole number. */
  whole: boolean;
}

export const UNIT_WORDS: Record<LineUnit, UnitWords> = {
  lf: {
    choice: 'Linear ft',
    quantitySuffix: 'lf',
    perUnit: 'lf',
    quantityLabel: 'linear feet',
    whole: false,
  },
  qty: {
    choice: 'Pieces',
    quantitySuffix: 'pcs',
    perUnit: 'pc',
    quantityLabel: 'a piece count',
    whole: true,
  },
  lbs: {
    choice: 'LBS',
    quantitySuffix: 'lbs',
    perUnit: 'lb',
    quantityLabel: 'a weight in pounds',
    // A pound is weighed, not counted: half a pound of something is an honest sale.
    whole: false,
  },
};

/**
 * The refusal for a Unit the app does not sell in, its measures named from the vocabulary
 * above and left beside it, so a measure cannot be added without the sentence saying so.
 */
export const PRODUCT_UNIT_REFUSAL = `The product unit must be ${LINE_UNITS.map(
  (unit) => UNIT_WORDS[unit].choice
).join(', ')}, or none at all.`;

/** How a Price is written for a Product sold in that Unit: as a label, and after a figure. */
export interface PriceWords {
  /** What the price field is called: "Price per lf", or simply "Price" when Fixed Price. */
  label: string;
  /** What follows a figure: `/lf`, or nothing at all — a flat amount is not per anything. */
  suffix: string;
}

export function priceWords(unit: ProductUnit): PriceWords {
  if (unit === null) return { label: 'Price', suffix: '' };
  const { perUnit } = UNIT_WORDS[unit];
  return { label: `Price per ${perUnit}`, suffix: `/${perUnit}` };
}

function isLineUnit(raw: string): raw is LineUnit {
  return (LINE_UNITS as readonly string[]).includes(raw);
}

/** How a choice reads in the Unit control, including the one that declares no Unit at all. */
export function unitChoiceLabel(unit: ProductUnit): string {
  return unit === null ? 'No unit — fixed price' : UNIT_WORDS[unit].choice;
}

/** The value a choice travels as, in a form and in a payload. */
export function unitChoiceValue(unit: ProductUnit): string {
  return unit ?? NO_UNIT_CHOICE;
}

/**
 * The Unit a Product payload declares, as a choice. A payload saying nothing — absent, `null`
 * or blanks — is linear feet, which is what the form preselects and what every Product recorded
 * before the choice carries: nothing becomes Fixed Price by a field being left out. The form's
 * own value for no Unit at all is what declares it, and a measure the app does not sell in is
 * refused rather than guessed at.
 */
export function parseProductUnit(
  raw: unknown
): { ok: true; unit: ProductUnit } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, unit: DEFAULT_LINE_UNIT };
  if (typeof raw !== 'string') return { ok: false, error: PRODUCT_UNIT_REFUSAL };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, unit: DEFAULT_LINE_UNIT };
  if (trimmed === NO_UNIT_CHOICE) return { ok: true, unit: null };
  return isLineUnit(trimmed)
    ? { ok: true, unit: trimmed }
    : { ok: false, error: PRODUCT_UNIT_REFUSAL };
}

/**
 * The Unit a Line bills in: its Product's, never one of its own (ADR-0011). Null is Fixed
 * Price — the Line has no quantity and its Price is charged once. A record carrying no Unit
 * field at all is one that predates a Product declaring one, and sells by the foot.
 */
export function productUnit(
  product: { unit?: ProductUnit } | null | undefined
): ProductUnit {
  if (product?.unit === undefined) return DEFAULT_LINE_UNIT;
  return product.unit;
}

/** `14.5` — a quantity at the two decimals a quote prints, and no more. */
function formatQuantity(quantity: number): string {
  return quantity.toLocaleString('en-CA', { maximumFractionDigits: 2 });
}

/**
 * The dash a Line prints where a quantity would be, because it has none to state: its Product
 * is Fixed Price (ADR-0011).
 */
export const NO_QUANTITY = '—';

/**
 * A quantity read in its Unit: `12.5 lf`, `3 pcs` — or the dash, for a Fixed Price Line, which
 * has no quantity and no measure to read one in.
 */
export function formatLineQuantity(quantity: number | null, unit: ProductUnit): string {
  if (unit === null || quantity === null) return NO_QUANTITY;
  return `${formatQuantity(quantity)} ${UNIT_WORDS[unit].quantitySuffix}`;
}

/** A quantity a Line bills in, whatever its Unit — or none at all, for a Fixed Price Line. */
export interface UnitQuantity {
  quantity: number | null;
  unit: ProductUnit;
}

/** One figure in the footer: a quantity amassed in the Unit it was billed in. */
export interface UnitTotal {
  quantity: number;
  unit: LineUnit;
}

/**
 * The total of each Unit across a set of Lines, in the Units that apply and never across
 * them: 12 lf plus 3 pieces is 12 lf and 3 pcs, not 15 of anything. A Line with no Unit bills
 * in nothing, so it is left out of every figure rather than filed under one. A quantity that
 * is not a positive number counts as nothing, so a half-typed Line never breaks the footer.
 */
export function unitTotals(lines: readonly UnitQuantity[]): UnitTotal[] {
  return LINE_UNITS.flatMap((unit) => {
    const billed = lines.filter((line) => line.unit === unit);
    if (billed.length === 0) return [];
    const quantity = billed.reduce((total, line) => {
      const counted = line.quantity;
      // A half-typed Line counts as nothing rather than breaking the footer.
      return typeof counted === 'number' && Number.isFinite(counted) && counted > 0
        ? total + counted
        : total;
    }, 0);
    return [{ unit, quantity }];
  });
}

/** The footer's totals, side by side: `14.5 lf · 3 pcs`, or just the Units that apply. */
export function formatQuantityTotals(lines: readonly UnitQuantity[]): string {
  return unitTotals(lines)
    .map((total) => formatLineQuantity(total.quantity, total.unit))
    .join(' · ');
}
