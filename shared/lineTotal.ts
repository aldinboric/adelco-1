// The one place that answers a Line's total: its quantity at its Price, plus any
// Additional Costs charged outside it. Shared by the quote view (src/) and the server's
// quote validation (server/), so the figure a seller watches and the figure issued cannot
// disagree.

/** What a Line bills on: how much of it is bought, and at what Price. */
export interface LineTotal {
  /** How much of the Line is bought: linear feet today, pieces once a Unit can be counted. */
  quantity: number;
  /** The Price per Unit the Line bills at, in cents; null while it has nothing to price from. */
  pricePerUnitCents: number | null;
  /** Additional Costs charged outside the Unit Price; absent or 0 when there are none. */
  additionalCostsCents?: number | null;
}

/**
 * The Line's total in cents: `round(quantity × Price + Additional Costs)`, so the whole Line
 * rounds once. Additional Costs are whole cents wherever a Line stores them, so counting
 * them in before the rounding gives the same answer as rounding the product first.
 * A Line with no valid quantity, or no Price to bill at, contributes nothing.
 */
export function lineTotalCents(line: LineTotal): number {
  const { quantity, pricePerUnitCents } = line;
  if (pricePerUnitCents === null) return 0;
  if (!Number.isFinite(quantity) || quantity <= 0) return 0;
  return Math.round(quantity * pricePerUnitCents + (line.additionalCostsCents ?? 0));
}
