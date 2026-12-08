// The one place that answers a Line's total: its quantity at its Price. Shared by the quote
// view (src/) and the server's quote validation (server/), so the figure a seller watches and
// the figure issued cannot disagree.

/** What a Line bills on: how much of it is bought, and at what Price. */
export interface LineTotal {
  /** How much of the Line is bought: linear feet today, pieces once a Unit can be counted. */
  quantity: number;
  /** The Price per Unit the Line bills at, in cents; null while it has nothing to price from. */
  pricePerUnitCents: number | null;
}

/**
 * The Line's total in cents: `round(quantity × Price)`. A Line with no valid quantity, or no
 * Price to bill at, contributes nothing.
 */
export function lineTotalCents(line: LineTotal): number {
  const { quantity, pricePerUnitCents } = line;
  if (pricePerUnitCents === null) return 0;
  if (!Number.isFinite(quantity) || quantity <= 0) return 0;
  return Math.round(quantity * pricePerUnitCents);
}
