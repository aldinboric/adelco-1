// What the seller is told after a Copied Quote lands: that it arrived, and what the catalog
// could no longer give it. A Component is a part because its Product declares it (ADR-0005),
// so a copy leaves out one the catalog has stopped declaring — and names it here, because a
// quote that shrinks in silence changes the customer's order without saying so.

/** `Copied 2026-0009 into a new draft quote.`, plus the parts the copy left out. */
export function describeCopiedQuote(
  sourceQuoteNumber: string,
  droppedComponents: readonly string[]
): string {
  const copied = `Copied ${sourceQuoteNumber} into a new draft quote.`;
  if (droppedComponents.length === 0) return copied;
  const count = droppedComponents.length;
  return `${copied} Left out ${count} component${
    count === 1 ? '' : 's'
  } the catalog no longer declares: ${droppedComponents.join(', ')}.`;
}
