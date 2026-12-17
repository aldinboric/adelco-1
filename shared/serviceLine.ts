// The one place that answers what a Service Line bills (ADR-0022): the arithmetic the quote
// screen shows while the seller types, and the figure the server stores when the quote is
// issued, read from the same expression so the two cannot disagree. It is the Service side of
// shared/lineTotal.ts, and it holds the Service rules that module cannot: a Service is never
// Fixed Price (ADR-0019), and a Service charged by a measure bills the Charge the seller picks
// rather than a quantity times a rate (ADR-0020).

import type { ServiceUnit } from './unit.ts';

/** What a Service Line bills on: the measure it is counted in, the amount, and how much. */
export interface ServiceLineAmount {
  /** The measure the Service charges by, which its Type decides (ADR-0019). */
  unit: ServiceUnit;
  /**
   * The amount the Line bills per unit — an Each Service's own Price — or null while the row
   * has nothing to price from.
   */
  pricePerUnitCents: number | null;
  /**
   * The count of work the row states, in the Service's own measure, or null while none has been
   * typed. Only an Each Service asks for one in this build: a measure-charged Service's amount
   * is the Charge the seller picks, and nothing multiplies it (ADR-0020, ADR-0022).
   */
  quantity: number | null;
}

/**
 * What the Line bills in cents, or null while it holds nothing to bill with.
 *
 * A Service in **Each** bills its count of work at its Price, so one cleaning is one amount and
 * two are two. A Service charged by the foot, the square foot or the Worker-hour holds no Price
 * at all — its amount is the Charge the seller picks, which arrives with the ticket that quotes
 * one — so a Line of that kind answers nothing here rather than inventing a rate.
 */
export function serviceLineTotalCents(line: ServiceLineAmount): number | null {
  const { unit, pricePerUnitCents, quantity } = line;
  // No Each Price, or a Service this build's table cannot price: nothing to bill.
  if (unit !== 'ea' || pricePerUnitCents === null) return null;
  if (quantity === null || !Number.isFinite(quantity) || quantity <= 0) return 0;
  return Math.round(quantity * pricePerUnitCents);
}
