// The one place that answers which quantities a quote's totals bar counts: every Product Line
// together with the Components supplied beneath it, each read in its own Unit, since a part is
// supplied like any other (ADR-0006) — six pieces of drip edge count beside twelve feet of
// fascia, and never as eighteen of anything. A Line that bills nothing yet adds no Unit at all,
// so a half-filled draft never trails a "0 pcs", and a Fixed Price Line has no measure to be
// filed under (ADR-0011).

import type { QuoteLineUnit } from './unit.ts';

/** A Line as the footer reads it: how much of it there is, and the measure that is in. */
export interface FooterLineQuantity {
  quantity: number | null;
  /** A Product's measure, or the Each a Service bills in; null for a Fixed Price Line. */
  unit: QuoteLineUnit;
}

/** A Product Line with the Components supplied beneath it, in the order the table draws them. */
export interface FooterQuoteRow extends FooterLineQuantity {
  components?: readonly FooterLineQuantity[];
}

/**
 * The quantities the bar reads, Products and parts alike — a bare Line is a Line with no
 * Components, so the archive and the table standing behind it feed this the same way.
 */
export function footerQuantityLines(rows: readonly FooterQuoteRow[]): FooterLineQuantity[] {
  return rows
    .flatMap((row) => [row, ...(row.components ?? [])])
    .filter((line) => line.unit !== null && line.quantity !== null && line.quantity > 0)
    .map((line) => ({ quantity: line.quantity, unit: line.unit }));
}
