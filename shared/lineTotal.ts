// The one place that answers a Line's total: its quantity at its Price, or — when the Line has
// no quantity at all — its Price once. Shared by the quote view (src/) and the server's quote
// validation (server/), so the figure a seller watches and the figure issued cannot disagree.

/** What a Line bills on: how much of it is bought, and at what Price. */
export interface LineTotal {
  /** How much of the Line is bought, in its Product's Unit; null when the Product is Fixed Price. */
  quantity: number | null;
  /** The Price per Unit the Line bills at, in cents; null while it has nothing to price from. */
  pricePerUnitCents: number | null;
}

/**
 * The Line's total in cents: `round(quantity × Price)`, or the Price itself for a Line that has
 * no quantity to multiply — a Fixed Price Line, charged once. A Line with no valid quantity, or
 * no Price to bill at, contributes nothing.
 *
 * The product passes through `toFixed(2)` before the final rounding: a bare `Math.round` on the
 * float product mis-rounds when the multiplication lands a hair below a half-cent boundary
 * (`1.005 × 100` is `100.49999…` in floating point and rounds to 100 instead of 101). `toFixed`
 * rounds the decimal representation correctly, so the cent the seller computes by hand is the
 * cent the quote stores.
 */
export function lineTotalCents(line: LineTotal): number {
  const { quantity, pricePerUnitCents } = line;
  if (pricePerUnitCents === null) return 0;
  if (quantity === null) return Math.round(pricePerUnitCents);
  if (!Number.isFinite(quantity) || quantity <= 0) return 0;
  return Math.round(Number((quantity * pricePerUnitCents).toFixed(2)));
}
