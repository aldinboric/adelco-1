// The outcome an Issued Quote records as the customer answers it. Unlike a catalog offering's
// Status — derived from the row's own fields, never stored — a quote's Status is written by
// the seller: nothing in the quote's snapshot says whether the customer accepted it, so the
// answer is kept on the quote's own row and changed in place as the answer arrives.

/** Where an Issued Quote stands with the customer. */
export type QuoteStatus = 'accepted' | 'pending' | 'declined' | 'finished';

/** Every Status an Issued Quote may carry, in the order the table's picker lists them. */
export const QUOTE_STATUSES: readonly QuoteStatus[] = [
  'accepted',
  'pending',
  'declined',
  'finished',
];

/**
 * The Status a quote opens on: issued and awaiting the customer's answer. Every quote issued
 * before the Status existed reads as this too — the migration's default — since no answer was
 * ever recorded for it.
 */
export const DEFAULT_QUOTE_STATUS: QuoteStatus = 'pending';

/**
 * The Status that says the work itself is done, not merely answered. It carries a date of its
 * own — the Completed Date — which no other Status has.
 */
export const FINISHED_QUOTE_STATUS: QuoteStatus = 'finished';

/** The word the Issued Quotes table's Status column shows. */
export function quoteStatusLabel(status: QuoteStatus): string {
  switch (status) {
    case 'accepted':
      return 'Accepted';
    case 'pending':
      return 'Pending';
    case 'declined':
      return 'Declined';
    case 'finished':
      return 'Finished';
  }
}

/**
 * A stated Status read strictly: one of the four, or null when the value names none of them.
 * A body that was sent something a Status cannot carry — a string in another case, a number,
 * null itself — is refused rather than coerced, so a typo can never silently write a status
 * the table cannot show.
 */
export function parseQuoteStatus(value: unknown): QuoteStatus | null {
  return (QUOTE_STATUSES as readonly unknown[]).includes(value) ? (value as QuoteStatus) : null;
}
