import { describe, expect, it } from 'vitest';
import {
  DEFAULT_QUOTE_STATUS,
  parseQuoteStatus,
  QUOTE_STATUSES,
  quoteStatusLabel,
} from './quoteStatus.ts';

describe("an Issued Quote's Status", () => {
  it('is one of four, listed in the order the picker shows them', () => {
    expect(QUOTE_STATUSES).toEqual(['accepted', 'pending', 'declined', 'finished']);
  });

  it('opens on Pending: issued, and awaiting the customer’s answer', () => {
    expect(DEFAULT_QUOTE_STATUS).toBe('pending');
  });

  it('prints each state as the word the Status column shows', () => {
    expect(quoteStatusLabel('accepted')).toBe('Accepted');
    expect(quoteStatusLabel('pending')).toBe('Pending');
    expect(quoteStatusLabel('declined')).toBe('Declined');
    expect(quoteStatusLabel('finished')).toBe('Finished');
  });

  it('reads back exactly the four states, and refuses anything else', () => {
    for (const status of QUOTE_STATUSES) {
      expect(parseQuoteStatus(status)).toBe(status);
    }
    // A field that was sent is never read as an absent one, and a near-miss is refused rather
    // than coerced: a typo must not silently write a status the table cannot show.
    for (const refused of [
      undefined,
      null,
      '',
      'Accepted',
      'PENDING',
      'done',
      'rejected',
      'Finished ',
      1,
      true,
      ['pending'],
    ]) {
      expect(parseQuoteStatus(refused), `status ${JSON.stringify(refused)}`).toBeNull();
    }
  });
});
