// The one place that answers what a copy makes of an archived Service Line (ADR-0022). A copy
// exists to requote a customer at today's prices (ADR-0003), so it never trusts the amount the
// quote carries — it re-reads the Service by its own identity and the Charge it was sold at by
// its ceiling. Two things it cannot re-read it keeps rather than loses: the amount of a Charge
// the catalog has dropped stays on the row, flagged, because a row that vanishes from a copy
// changes the customer's order without saying so; and the count the row stated travels, read in
// whatever measure the Service charges in now, as a Product Line's quantity does (ADR-0011).

import { chargeAtCeiling } from './charge.ts';
import type { ChargeInput } from './charge.ts';
import { serviceStatus } from './service.ts';
import type { ServiceAmounts } from './service.ts';
import type { QuoteLineUnit } from './unit.ts';

/**
 * An archived Service Line, as far as a copy re-reads it: the Service it was sold from, the
 * Charge named by its ceiling, the amount and words it was issued with, and the count it stated.
 * The fields are the archive's own, so the door that copies hands the row over untouched.
 */
export interface ArchivedServiceLine {
  /** The Service the row was sold from, or null for a row the archive could not link. */
  source_service_id: number | null;
  /** The name the row was sold under, which is what a draft names when the catalog has lost it. */
  product_name: string;
  /** The measure the row was billed in at issue: what a changed measure is measured against. */
  unit: QuoteLineUnit;
  /** The ceiling of the Charge it was sold at; null in Each, whose Price is not a range. */
  service_ceiling_qty: number | null;
  /** The amount that Charge stated at issue; null in Each, whose money is the Service's Price. */
  service_price_cents: number | null;
  /** The range that Charge covered, written out at issue — `3 – 4 wh`. */
  service_range: string | null;
  /** The count the row stated: pieces in Each, workers in the Worker-hour, none by a measure. */
  quantity: number | null;
}

/** A Service as the catalog holds it today: what it charges by, and whether it is for sale. */
export interface CopiedServiceCatalog extends ServiceAmounts {
  is_available: boolean;
}

/**
 * Why a copied row cannot be quoted as it stands, in the two halves a row can fail in: the
 * Service itself is gone or withdrawn, or the Charge it picked no longer exists on it.
 */
export type CopiedServiceIssue = 'deleted' | 'unavailable' | null;

/**
 * The two words a Service's own state is read in. A Service is unavailable here whether it is
 * withheld from sale or left with nothing to bill with — a Preview — since both are read from the
 * same catalog row the screen already holds: `serviceStatus` tells the row which of the three it
 * is, exactly as a Product's row asks `productStatus` for its own (ADR-0018).
 */
export type CopiedChargeIssue = 'dropped' | 'unit-changed' | null;

/** What a copy makes of one archived Service Line: the row, and everything it must be told. */
export interface CopiedServiceLine {
  /** The Service the draft names, or null once the catalog no longer holds it at all. */
  service_id: number | null;
  /** The ceiling that names the Charge the draft picks, or null where there is none to pick. */
  ceiling_qty: number | null;
  /** The count the row carries, read in the measure the Service charges in today. */
  quantity: number | null;
  /** Why the Service cannot be quoted: gone, or withdrawn and left with nothing to bill with. */
  serviceIssue: CopiedServiceIssue;
  /**
   * Why the Charge could not be re-read: the catalog has dropped it, or it was stated in a
   * measure the Service no longer charges by, which leaves the range meaning nothing.
   */
  chargeIssue: CopiedChargeIssue;
  /**
   * The amount the quote carries, kept while the catalog no longer holds the ceiling — the one
   * figure a copy takes from the archive instead of the catalog, because the alternative is a
   * row that silently costs something else. Null whenever today's catalog prices the row.
   */
  carriedAmountCents: number | null;
  /** The range that amount covered, as the quote wrote it; the words an old invoice printed. */
  carriedRange: string | null;
}

/**
 * Re-reads one archived Service Line against the catalog as it stands now.
 *
 * - A Service the catalog has lost is unlinked and flagged, naming nothing it cannot name; the
 *   count travels so the seller can put it back on the work that replaced it.
 * - A Service withdrawn from sale, or left with nothing to bill with, keeps its link and is
 *   flagged: the row still names the work the customer bought, and what must be fixed.
 * - A Service charging in another measure than it did has no Charge the row can pick, since a
 *   ceiling is stated in the measure and 4 hours is not 4 square feet: the range is dropped and
 *   the row is flagged to pick one.
 * - Otherwise the Charge is read by its ceiling: one the catalog still holds lends today's
 *   amount, and one it has dropped keeps the amount the quote carries and is flagged (ADR-0022).
 */
export function resolveCopiedServiceLine(
  archived: ArchivedServiceLine,
  service: CopiedServiceCatalog | null
): CopiedServiceLine {
  const quantity = archived.quantity;
  const ceilingQty = archived.service_ceiling_qty;

  if (service === null) {
    return {
      service_id: null,
      ceiling_qty: null,
      quantity,
      serviceIssue: 'deleted',
      chargeIssue: null,
      carriedAmountCents: null,
      carriedRange: null,
    };
  }

  const row = {
    service_id: archived.source_service_id ?? null,
    quantity,
    serviceIssue:
      serviceStatus(service, service.is_available) === 'available' ? null : ('unavailable' as const),
  };

  // A ceiling means nothing in a measure other than the one it was stated in, so a Service that
  // changed how it charges cannot keep the range it was sold at.
  if (archived.unit !== service.unit) {
    return {
      ...row,
      ceiling_qty: null,
      chargeIssue: 'unit-changed',
      carriedAmountCents: null,
      carriedRange: null,
    };
  }

  // Each states one Price and no Charges, so there is no ceiling to re-read and no range to lose.
  if (ceilingQty === null) {
    return { ...row, ceiling_qty: null, chargeIssue: null, carriedAmountCents: null, carriedRange: null };
  }

  // The ceiling the catalog still holds lends today's amount: nothing of the archive's travels.
  if (chargeAtCeiling(service.charges, ceilingQty) !== null) {
    return { ...row, ceiling_qty: ceilingQty, chargeIssue: null, carriedAmountCents: null, carriedRange: null };
  }

  return {
    ...row,
    ceiling_qty: ceilingQty,
    chargeIssue: 'dropped',
    carriedAmountCents: archived.service_price_cents,
    carriedRange: archived.service_range,
  };
}
