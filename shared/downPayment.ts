// The Down Payment is one of two fixed shares of the Grand Total, or unset — never 0.
// One owner of the offered values, shared by the quote form's select, the server's
// validation and both quote documents, so the three cannot disagree.

/** The Down Payment percentages a Customer Quote may carry. */
export const DOWN_PAYMENT_PCTS = [40, 50] as const;

/** The bare percentage the PDF header and the print sheet both print: `40%`. */
export function formatDownPaymentPct(pct: number): string {
  return `${pct}%`;
}
