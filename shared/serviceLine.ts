// The one place that answers what a Service Line bills (ADR-0022): the arithmetic the quote
// screen shows while the seller types, and the figure the server stores when the quote is
// issued, read from the same expression so the two cannot disagree. It is the Service side of
// shared/lineTotal.ts, and it holds the Service rules that module cannot: a Service is never
// Fixed Price (ADR-0019), a Service charged by a measure bills the Charge the seller picks
// rather than a quantity times a rate (ADR-0020), and a Labor Line bills that Charge once per
// worker who takes the job.

import { chargeAtCeiling } from './charge.ts';
import type { ChargeInput } from './charge.ts';
import {
  formatLineQuantity,
  NO_QUANTITY,
  type QuoteLineUnit,
  type ServiceUnit,
} from './unit.ts';

/** What a Service Line bills on: the measure it is counted in, the amount, and how much. */
export interface ServiceLineAmount {
  /** The measure the Service charges by, which its Type decides (ADR-0019). */
  unit: ServiceUnit;
  /**
   * The amount an Each Service bills per unit — its own Price — or null, which is every Service
   * charged by a measure and an Each Service with nothing to bill with.
   */
  pricePerUnitCents: number | null;
  /** The Charges the Service bills by, in schedule order; none at all for an Each Service. */
  charges: readonly ChargeInput[];
  /**
   * The ceiling of the Charge the seller picked, which is what names it (ADR-0022): a ceiling is
   * unique within a Service already, and a ceiling is what survives a copy when row ids do not.
   * Null while no Charge is picked yet, and always for an Each Service.
   */
  ceilingQty: number | null;
  /**
   * The count the row states, in the measure its Service charges by: how many times the work is
   * done in Each, the number of workers in the Worker-hour, and nothing at all by the foot or the
   * square foot, where the picked Charge is the whole of what the row bills.
   */
  quantity: number | null;
}

/**
 * What a Service Line's quantity is, by the measure its Service charges by: a count of whole
 * things in Each, the number of workers who take the job in the Worker-hour, and nothing at all
 * by the foot or the square foot, where the picked Charge is the whole of what the row bills.
 */
export type ServiceLineCountKind = 'count' | 'crew' | 'none';

/** The mark a crew is drawn with, because it multiplies the amount rather than measuring work. */
export const CREW_MARK = '×';

/**
 * Which of the three a measure asks for. A Service never bills in none of them (ADR-0019); a
 * Fixed Price good beneath one — no measure at all — asks for nothing, as it does anywhere.
 */
export function serviceLineCountKind(unit: QuoteLineUnit): ServiceLineCountKind {
  if (unit === 'ea') return 'count';
  if (unit === 'wh') return 'crew';
  return 'none';
}

/**
 * What the Line bills in cents, or null while it holds nothing to bill with.
 *
 * The amount is whatever prices the row: an Each Service's own Price, or the Charge the seller
 * picked, read by its ceiling. Only a row that counts multiplies it — a Service in **Each** bills
 * its count of work, and one in the **Worker-hour** bills the chosen amount once per worker, since
 * that amount is per worker (ADR-0022). A Service by the foot or the square foot bills the picked
 * amount once, because the Charge covers a range of work and no figure on the row indexes into it.
 */
export function serviceLineTotalCents(line: ServiceLineAmount): number | null {
  const amount =
    line.unit === 'ea'
      ? line.pricePerUnitCents
      : // A ceiling the Service does not hold names no Charge, so the row prices nothing rather
        // than billing another's schedule.
        chargeAtCeiling(line.charges, line.ceilingQty)?.price_cents ?? null;
  if (amount === null) return null;

  // A job priced whole bills its amount once; nothing on the row is a multiplier for it.
  if (serviceLineCountKind(line.unit) === 'none') return amount;

  const { quantity } = line;
  // A half-typed count is no count yet, and the footer must not break over it.
  if (quantity === null || !Number.isFinite(quantity) || quantity <= 0) return 0;
  return Math.round(quantity * amount);
}

/**
 * A Service Line's quantity as the screen and the document both write it: `2 ea` for a count of
 * work, `×2` for a crew — a number of workers, never a number of hours the seller never worked
 * out — and the dash where the row asks for none at all (ADR-0022).
 */
export function serviceLineCountText(quantity: number | null, unit: QuoteLineUnit): string {
  const kind = serviceLineCountKind(unit);
  if (kind === 'crew') return quantity === null ? NO_QUANTITY : `${CREW_MARK}${quantity}`;
  if (kind === 'none') return NO_QUANTITY;
  return formatLineQuantity(quantity, unit);
}
