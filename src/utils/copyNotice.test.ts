import { describe, expect, it } from 'vitest';
import { describeCopiedQuote } from './copyNotice.ts';

describe('what a Copied Quote says when it lands', () => {
  it('says only that it arrived when the catalog could give it everything', () => {
    expect(describeCopiedQuote('2026-0009', [])).toBe(
      'Copied 2026-0009 into a new draft quote.'
    );
  });

  it('names the Component it left out, so nothing shrinks out of the quote in silence', () => {
    expect(describeCopiedQuote('2026-0009', ['Flagged Clips'])).toBe(
      'Copied 2026-0009 into a new draft quote. Left out 1 component the catalog no longer declares: Flagged Clips.'
    );
  });

  it('counts several in the plural and names them all', () => {
    expect(describeCopiedQuote('2026-0009', ['Clips', 'Straps'])).toBe(
      'Copied 2026-0009 into a new draft quote. Left out 2 components the catalog no longer declares: Clips, Straps.'
    );
  });
});
