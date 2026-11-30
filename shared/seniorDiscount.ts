// The Senior Discount is one of two fixed percentages off the Grand Total, or unset — never 0.
// One owner of the offered values, the arithmetic and the lines the green grand-total block
// prints, shared by the quote form's select, the server's validation, the PDF builder and the
// on-screen print sheet — so the documents cannot disagree about what the customer pays.

/** The Senior Discount percentages a Customer Quote may carry. */
export const SENIOR_DISCOUNT_PCTS = [10, 20] as const;

/** One line of the green grand-total block: a label and the amount printed beside it. */
export interface GrandTotalLine {
  label: string;
  amountCents: number;
}

/** The bare percentage the quote form's select offers: `10%`. */
export function formatSeniorDiscountPct(pct: number): string {
  return `${pct}%`;
}

/**
 * The discount off a Grand Total, in cents: `round(total × pct / 100)`. Rounding to the
 * cent is what keeps the discount and the reduced amount adding back up to the total.
 */
export function seniorDiscountCents(totalCents: number, pct: number): number {
  return Math.round((totalCents * pct) / 100);
}

/** The Grand Total once the Senior Discount is taken off: `total − discount`. */
export function seniorDiscountedTotalCents(totalCents: number, pct: number): number {
  return totalCents - seniorDiscountCents(totalCents, pct);
}

/**
 * The lines the block prints, top to bottom: the Grand Total alone, or the Grand Total
 * followed by the percentage and the reduced amount. The minus and the parentheses belong
 * to the block's label, not to the percentage the form offers, so they are added here
 * where the second line is composed: `(-20%)`.
 */
export function seniorDiscountLines(
  totalCents: number,
  pct: number | null
): GrandTotalLine[] {
  const lines: GrandTotalLine[] = [{ label: 'Grand Total', amountCents: totalCents }];
  if (pct !== null) {
    lines.push({
      label: `(-${formatSeniorDiscountPct(pct)})`,
      amountCents: seniorDiscountedTotalCents(totalCents, pct),
    });
  }
  return lines;
}
