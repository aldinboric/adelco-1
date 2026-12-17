// A Service charged by the foot, the square foot or the Worker-hour bills by a Charge Schedule
// (ADR-0020): Charges whose ranges touch and rise, each an amount and the work it covers. Only
// the ceiling of a Charge is held — the floor is the row before it, and zero for the first — so a
// schedule cannot carry a gap or an overlap, and no separate minimum has to be kept in step with
// it. What this module holds is what every surface reads: the range each Charge covers, the words
// a card, a sheet and — one day — a quote write it in, and the rules a save must keep.

import { formatCAD, MAX_AMOUNT_CENTS } from './format.ts';
import { UNIT_WORDS, type ServiceUnit } from './unit.ts';

/** One Charge as a Service holds it: a ceiling in the Service's measure and the amount up to it. */
export interface ChargeInput {
  ceiling_qty: number;
  price_cents: number;
}

/** One Charge with the floor read for it: the work this amount covers, stated as a range. */
export interface ChargeRange extends ChargeInput {
  /** Where this Charge begins: nothing for the first, the previous Charge's ceiling after it. */
  floor_qty: number;
}

/**
 * Every Charge read as the range it covers, in schedule order. The first runs from zero, which
 * is what makes it the Service's minimum; each following one picks up exactly where the last
 * ended, so the ranges touch and the last one closes.
 */
export function chargeRanges(charges: readonly ChargeInput[]): ChargeRange[] {
  let floor = 0;
  return charges.map((charge) => {
    const range = { floor_qty: floor, ceiling_qty: charge.ceiling_qty, price_cents: charge.price_cents };
    floor = charge.ceiling_qty;
    return range;
  });
}

/**
 * The Charge a Service Line picks, read by the ceiling that names it: a ceiling is unique within
 * a Service already (ADR-0020), and it is what survives a copy when the schedule's row ids do not
 * (ADR-0022). Nothing picked, or a ceiling this Service does not hold, is null — a Charge belongs
 * to the Service that states it, so a row naming another's prices nothing at all.
 */
export function chargeAtCeiling(
  charges: readonly ChargeInput[],
  ceilingQty: number | null
): ChargeRange | null {
  if (ceilingQty === null) return null;
  return chargeRanges(charges).find((range) => range.ceiling_qty === ceilingQty) ?? null;
}

/**
 * `1000` — a ceiling at the decimals it was typed with, and no more. Thousands are not separated,
 * unlike a quantity on a quote: a ceiling is a bound the seller typed, and the ranges read as the
 * business writes them, `1000 – 1500 sf`. A sentence that names a Charge reads its ceiling the
 * same way, so a refusal quotes the figure the schedule shows.
 */
export function formatCeiling(quantity: number): string {
  return quantity.toLocaleString('en-CA', { maximumFractionDigits: 2, useGrouping: false });
}

/**
 * One Charge read as the range it covers: `Up to 1000 sf` for the first, which runs from zero,
 * then `1000 – 1500 sf`. The last Charge reads the same way as the ones before it — it is a
 * ceiling, not an open top, since work past it has no amount at all (ADR-0020).
 */
export function chargeRangeLabel(
  range: Pick<ChargeRange, 'floor_qty' | 'ceiling_qty'>,
  unit: ServiceUnit
): string {
  const { symbol } = UNIT_WORDS[unit];
  if (range.floor_qty === 0) return `Up to ${formatCeiling(range.ceiling_qty)} ${symbol}`;
  return `${formatCeiling(range.floor_qty)} – ${formatCeiling(range.ceiling_qty)} ${symbol}`;
}

/**
 * The whole schedule in words, one line per Charge: the range it covers and the amount that
 * covers it, `1000 – 1500 sf · $280.00`. The card and the sheet both read it, so a range is
 * drawn as a range wherever an amount is stated.
 */
export function chargeScheduleLines(
  charges: readonly ChargeInput[],
  unit: ServiceUnit
): string[] {
  return chargeRanges(charges).map(
    (range) => `${chargeRangeLabel(range, unit)} · ${formatCAD(range.price_cents)}`
  );
}

/** One Charge as a save reads it, or the sentence saying why it cannot be one. */
export type ParsedChargeSchedule =
  | { ok: true; charges: ChargeInput[] }
  | { ok: false; error: string };

/** The refusal for a field of the schedule that is not a list of charges at all. */
export const CHARGES_NOT_JSON = 'charges must be a valid JSON array.';
export const CHARGES_NOT_ARRAY = 'charges must be an array.';

/** The sentence a Charge with no ceiling, or no usable one, is refused with. */
function ceilingRefusal(index: number): string {
  return `Charge #${index} needs a ceiling, such as 1000.`;
}

/** The sentence a ceiling that covers no work at all is refused with. */
function ceilingAboveZeroRefusal(index: number): string {
  return `Charge #${index} needs a ceiling above zero, such as 1000.`;
}

/** The sentence a Charge with no amount is refused with. */
function chargeAmountRefusal(index: number): string {
  return `Charge #${index} needs an amount of zero or more, such as 150.00.`;
}

/**
 * A ceiling as the panel and the wire carry it: a number of the Service's own measure, or the
 * text a number field holds. Nothing is rounded away, since an area of 12.5 square feet is honest
 * work, and a blank or unreadable one is null rather than zero — a ceiling nobody typed is not a
 * ceiling of nothing.
 */
export function parseCeilingQuantity(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw.trim().replace(/,/g, ''));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * An amount in cents, as every amount in the app travels: a whole number of cents, or the text a
 * number field holds. It is the same money the catalog holds everywhere else, so the same ceiling
 * bounds it, and an amount that is not an amount is refused rather than read as zero.
 */
function parseChargeCents(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw >= 0 && raw <= MAX_AMOUNT_CENTS ? raw : null;
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw.trim());
    if (!Number.isFinite(parsed) || parsed < 0) return null;
    const rounded = Math.round(parsed);
    return rounded <= MAX_AMOUNT_CENTS ? rounded : null;
  }
  return null;
}

/**
 * The schedule a save carries, read once for every door (ADR-0020). The rules are enforced here
 * and in the table, never left to the panel: a ceiling above zero, strictly ascending, never
 * repeated, each Charge with an amount, the first running from zero. The panel may refuse a
 * figure it can already see is wrong — that spares a round trip, and nothing more — and a request
 * that never met the panel is held to the same rules. A schedule holding no Charge at all is not
 * refused here: whether an empty schedule may be saved is the Preview question, which only the
 * request can answer.
 */
export function parseChargeSchedule(raw: unknown): ParsedChargeSchedule {
  if (raw === undefined || raw === null || raw === '') return { ok: true, charges: [] };

  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { ok: false, error: CHARGES_NOT_JSON };
    }
  }
  if (!Array.isArray(parsed)) return { ok: false, error: CHARGES_NOT_ARRAY };

  const charges: ChargeInput[] = [];
  for (const [index, entry] of parsed.entries()) {
    const number = index + 1;
    const c = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};

    const ceiling = parseCeilingQuantity(c.ceiling_qty);
    if (ceiling === null) return { ok: false, error: ceilingRefusal(number) };
    if (ceiling <= 0) return { ok: false, error: ceilingAboveZeroRefusal(number) };

    const priceCents = parseChargeCents(c.price_cents);
    if (priceCents === null) return { ok: false, error: chargeAmountRefusal(number) };

    // The rows must rise, and the ranges touch: a repeated ceiling would be a zero-width range,
    // and a lower one would make the schedule read backwards.
    const previous = charges[charges.length - 1];
    if (previous && ceiling === previous.ceiling_qty) {
      return {
        ok: false,
        error: `Two charges cannot share a ceiling: charge #${number} repeats ${formatCeiling(ceiling)}.`,
      };
    }
    if (previous && ceiling < previous.ceiling_qty) {
      return {
        ok: false,
        error: `Each ceiling must rise above the one before it: charge #${number} states ${formatCeiling(
          ceiling
        )} after ${formatCeiling(previous.ceiling_qty)}.`,
      };
    }

    charges.push({ ceiling_qty: ceiling, price_cents: priceCents });
  }
  return { ok: true, charges };
}
