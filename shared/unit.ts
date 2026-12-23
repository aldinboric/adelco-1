// The one place that answers what a Product sells in, and so what every Line that quotes it
// bills in (ADR-0011). A Price in the catalog is a single figure, read per the Unit of the
// Product it belongs to, so this module carries the measure and the words it is written in —
// never an amount. A Product that declares no Unit is Fixed Price, which the absence itself
// says: no measure is named "fixed", and no flag stands beside it.

/** The measure a Product is sold in: linear feet, square feet, pieces, or pounds. */
export type LineUnit = 'lf' | 'sf' | 'qty' | 'lbs';

/**
 * What a Product declares it sells in: a measure, or nothing at all — and nothing at all is
 * Fixed Price, charged once rather than per unit (ADR-0011).
 */
export type ProductUnit = LineUnit | null;

/**
 * The measures only a Service may declare (ADR-0019). A Product still sells by the foot, the
 * square foot, the piece or the pound, and the two below are never offered to one: a job is
 * counted in Each, and a worker's time in the Worker-hour.
 */
export type ServiceUnit = 'lf' | 'sf' | 'ea' | 'wh';

/**
 * The measure a Line of a Customer Quote bills in: a Product's own, or one a Service declares.
 * A Line never chooses one — its offering does (ADR-0011, ADR-0019) — so this names what a
 * reader of the archive may meet in one column, and never offers a choice.
 */
export type QuoteLineUnit = ProductUnit | ServiceUnit;

/**
 * The measures a Service declares and a Product does not, in the order the Service panel
 * offers them once the Service Type allows: the count of work, then the hour of it.
 */
export const SERVICE_ONLY_UNITS: readonly Exclude<ServiceUnit, LineUnit>[] = ['ea', 'wh'];

/** The Unit a Product is sold in unless it declares otherwise. */
export const DEFAULT_LINE_UNIT: LineUnit = 'lf';

/**
 * Every Unit a Product may be sold in, in the order the quote shows their totals: the two
 * measures of a surface side by side, then the count, then the weight.
 */
export const LINE_UNITS: readonly LineUnit[] = [DEFAULT_LINE_UNIT, 'sf', 'qty', 'lbs'];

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
  /**
   * How the measure is named when it is spelled out: the catalog form's Unit control, and the
   * catalog table's Unit column, which states the measure in these same words.
   */
  choice: string;
  /**
   * One of it written as a symbol: the `lf` of `$5.00/lf`, of `Price per lf`, and of the label
   * beside a quantity. A control spells the measure out, and so does the catalog table's Unit
   * column; everything that reads a figure in the measure uses the symbol.
   */
  symbol: string;
  /** How it follows a quantity: one of them in `1 lb`, the rest in `12 lbs`. */
  quantitySuffixes: { one: string; other: string };
  /**
   * How the measure stands beside a quantity the seller has not typed yet, where the row has no
   * number to agree with: the symbol with its plural in brackets, as in `pc(s)` and `lb(s)`.
   * Footage keeps one form, `lf`, and so does an area, `sf`: linear and square feet are plural
   * in the name itself.
   */
  quantityEntryLabel: string;
  /** How it reads inside a sentence about a number. */
  quantityLabel: string;
  /** Whether it counts whole things, so a quantity has to be a whole number. */
  whole: boolean;
}

/**
 * How every measure the app sells in is written — a Product's four and the two only a Service
 * declares. One entry per measure, so a Unit cannot be added without the words it reads in.
 */
export const UNIT_WORDS: Record<LineUnit | ServiceUnit, UnitWords> = {
  lf: {
    choice: 'Linear feet',
    symbol: 'lf',
    // Footage is already plural in its own name, so one foot and twelve read the same.
    quantitySuffixes: { one: 'lf', other: 'lf' },
    quantityEntryLabel: 'lf',
    quantityLabel: 'linear feet',
    whole: false,
  },
  sf: {
    choice: 'Square feet',
    symbol: 'sf',
    // An area is plural in its own name too, so one square foot and twelve read the same.
    quantitySuffixes: { one: 'sf', other: 'sf' },
    quantityEntryLabel: 'sf',
    quantityLabel: 'square feet',
    // An area is measured, not counted: 12.5 square feet of panel is an honest sale, as
    // 12.5 linear feet of it is.
    whole: false,
  },
  qty: {
    choice: 'Pieces',
    symbol: 'pc',
    quantitySuffixes: { one: 'pc', other: 'pcs' },
    quantityEntryLabel: 'pc(s)',
    quantityLabel: 'a piece count',
    whole: true,
  },
  lbs: {
    choice: 'Pounds',
    symbol: 'lb',
    quantitySuffixes: { one: 'lb', other: 'lbs' },
    quantityEntryLabel: 'lb(s)',
    quantityLabel: 'a weight in pounds',
    // A pound is weighed, not counted: half a pound of something is an honest sale.
    whole: false,
  },
  ea: {
    choice: 'Each',
    symbol: 'ea',
    // A piece of work is not done one and a half times, so one Each and twelve read the same.
    quantitySuffixes: { one: 'ea', other: 'ea' },
    quantityEntryLabel: 'ea',
    quantityLabel: 'a count of work',
    whole: true,
  },
  wh: {
    choice: 'Worker-hour',
    symbol: 'wh',
    // An hour of a worker is measured like footage, so one and twelve read the same.
    quantitySuffixes: { one: 'wh', other: 'wh' },
    quantityEntryLabel: 'wh',
    quantityLabel: 'worker-hours',
    // Half an hour is honest work, so the quantity carries decimals.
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

/**
 * How a Price is written for a Line sold in that measure: as a label, and after a figure. A
 * Service's Each and Worker-hour are read here too, since a Service Line's amount is written
 * the same way a Product's is.
 */
export function priceWords(unit: QuoteLineUnit): PriceWords {
  if (unit === null) return { label: 'Price', suffix: '' };
  const { symbol } = UNIT_WORDS[unit];
  return { label: `Price per ${symbol}`, suffix: `/${symbol}` };
}

/**
 * A Price named in prose the way its field is named above it — "price per lb", or "price" for a
 * Fixed Price Product, whose figure is charged once and is per nothing (ADR-0011). A refusal
 * that says "price per linear ft" to a seller reading "Price per lb" sends them looking for a
 * field the form does not have.
 */
export function priceWording(unit: ProductUnit): string {
  return priceWords(unit).label.toLowerCase();
}

function isLineUnit(raw: string): raw is LineUnit {
  return (LINE_UNITS as readonly string[]).includes(raw);
}

/**
 * How a choice reads in the Unit control, including the one that declares no Unit at all. A
 * Service's measure reads the same way in its own control, since the words live here once.
 */
export function unitChoiceLabel(unit: ProductUnit | ServiceUnit): string {
  return unit === null ? 'No unit - fixed price' : UNIT_WORDS[unit].choice;
}

/** The value a choice travels as, in a form and in a payload. */
export function unitChoiceValue(unit: ProductUnit): string {
  return unit ?? NO_UNIT_CHOICE;
}

/**
 * How a Unit reads where a row states it as a fact rather than offering it: the catalog table's
 * Unit column. The measure stands spelled out in full — the same words the Unit control
 * offers — since the column states the measure and a symbol means nothing to a reader who has
 * not opened the control; the figures beside it still read in the symbol (`$5.00/lf`), and the
 * cell keeps the whole name on one line. The Product that declares none is Fixed Price, which
 * is the whole of what it does (ADR-0011). A Service always declares one, and its column reads
 * it the same way.
 */
export function unitCellLabel(unit: ProductUnit | ServiceUnit): string {
  return unit === null ? 'Fixed Price' : UNIT_WORDS[unit].choice;
}

/**
 * The Unit a `unit` value names, as a choice. A value that names nothing — blank, `null` or
 * absent — is linear feet, which is what the form preselects and what every Product recorded
 * before the choice carries. The form's own value for no Unit at all declares it, and a measure
 * the app does not sell in is refused rather than guessed at.
 *
 * A value cannot say whether it was sent: the `null` a Fixed Price Product reads back and the
 * `null` of a field nobody typed are the same value here, so this answers the foot for both.
 * `parseProductUnitField` is what tells them apart, and is what a request body is read with.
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
 * The Unit a Product payload declares, reading the field as well as its value. A `null` the
 * payload actually carries is the catalog's own answer for a Fixed Price Product, so a client
 * that reads one and sends it back keeps it Fixed Price. A field the payload does not carry is
 * not a choice at all, and records the foot — what every Product recorded before a Unit could be
 * declared sells in, and what the form preselects. What every other value means is
 * `parseProductUnit`'s to say, so the two never disagree.
 *
 * Presence is asked of the body itself and not of a prototype method: a body built without a
 * prototype, as a multipart request's is, has no `hasOwnProperty` to be found on.
 */
export function parseProductUnitField(
  body: Record<string, unknown>
): { ok: true; unit: ProductUnit } | { ok: false; error: string } {
  if (Object.hasOwn(body, 'unit') && body.unit === null) return { ok: true, unit: null };
  return parseProductUnit(body.unit);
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
 * A quantity read in its Unit: `12.5 lf`, `3 pcs`, `1 pc` — or the dash, for a Fixed Price Line,
 * which has no quantity and no measure to read one in. One of a measure is written in the
 * singular, so a single pound never reads as `1 lbs`.
 */
export function formatLineQuantity(quantity: number | null, unit: QuoteLineUnit): string {
  if (unit === null || quantity === null) return NO_QUANTITY;
  const { one, other } = UNIT_WORDS[unit].quantitySuffixes;
  return `${formatQuantity(quantity)} ${quantity === 1 ? one : other}`;
}

/** A quantity a Line bills in, whatever its Unit — or none at all, for a Fixed Price Line. */
export interface UnitQuantity {
  quantity: number | null;
  unit: QuoteLineUnit;
}

/**
 * The measures the totals bar adds up: every measure a Product sells in, then the Each a
 * Service bills in (ADR-0021). The Worker-hour is missing on purpose — a Labor Line's quantity
 * is the number of workers who take the job, and a crew is a composition of the work rather
 * than an amount of it, so the bar never counts one.
 */
export type TotalledUnit = LineUnit | 'ea';

/** Those measures, in the order the bar states them: the products' own, then Each. */
export const QUOTE_TOTAL_UNITS: readonly TotalledUnit[] = [...LINE_UNITS, 'ea'];

/** One figure in the footer: a quantity amassed in the Unit it was billed in. */
interface UnitTotal {
  quantity: number;
  unit: TotalledUnit;
}

/**
 * The total of each Unit across a set of Lines, in the Units that apply and never across
 * them: 12 lf plus 3 pieces is 12 lf and 3 pcs, not 15 of anything. A Line with no Unit bills
 * in nothing, so it is left out of every figure rather than filed under one. A quantity that
 * is not a positive number counts as nothing, so a half-typed Line never breaks the footer.
 */
export function unitTotals(lines: readonly UnitQuantity[]): UnitTotal[] {
  return QUOTE_TOTAL_UNITS.flatMap((unit) => {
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
