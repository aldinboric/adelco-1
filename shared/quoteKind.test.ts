import { describe, expect, it } from 'vitest';
import {
  COPIED_QUOTE_KINDS,
  copiedKindRefusal,
  isQuoteKind,
  lineKindRefusal,
  parseQuoteKind,
  QUOTE_KINDS,
  SUPPORTED_QUOTE_KINDS,
} from './quoteKind.ts';

describe('the kind of a Customer Quote', () => {
  it('is one of two, both of which this build makes and prints while it copies one', () => {
    // The two kinds are the two buttons in the empty state, both tables exist, and each has a
    // document of its own. A copy re-resolves a Charge, so that door is still closed to one.
    expect(QUOTE_KINDS).toEqual(['product', 'service']);
    expect(SUPPORTED_QUOTE_KINDS).toEqual(['product', 'service']);
    expect(COPIED_QUOTE_KINDS).toEqual(['product']);
    expect(isQuoteKind('product')).toBe(true);
    expect(isQuoteKind('service')).toBe(true);
    expect(isQuoteKind('both')).toBe(false);
    expect(isQuoteKind(undefined)).toBe(false);
  });

  it('reads a payload that names none as a Product Quote, which every quote so far is', () => {
    for (const absent of [undefined, null, '', '   ']) {
      expect(parseQuoteKind(absent), `kind ${JSON.stringify(absent)}`).toEqual({
        ok: true,
        kind: 'product',
      });
    }
    expect(parseQuoteKind('product')).toEqual({ ok: true, kind: 'product' });
  });

  it('reads the service kind, which the Service table now makes and issues', () => {
    expect(parseQuoteKind('service')).toEqual({ ok: true, kind: 'service' });
    expect(parseQuoteKind(' service ')).toEqual({ ok: true, kind: 'service' });
  });

  it('refuses to copy a Service Quote, saying which kind the build copies', () => {
    // Copying re-resolves a Service's Charge, which is the ticket after this one.
    expect(copiedKindRefusal('service')).toBe(
      'This build copies Product Quotes only, so a Service Quote cannot be copied yet.'
    );
  });

  it('refuses a kind that is neither, naming both that exist', () => {
    const refused = parseQuoteKind('goods');

    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.error).toBe(
      'A quote is a Product Quote or a Service Quote, and "goods" is neither.'
    );
  });

  it("accepts a line that names its quote's kind, and a line that names none", () => {
    // The kind lives on the quote; a line that repeats it says nothing new, and one that
    // leaves it out belongs to the quote it travels in.
    expect(lineKindRefusal('product', 1, 'product')).toBeNull();
    expect(lineKindRefusal(undefined, 2, 'product')).toBeNull();
    expect(lineKindRefusal(null, 3, 'product')).toBeNull();
  });

  it('refuses a line of another kind, naming the line and both kinds', () => {
    // One quote holds one kind of line: a Service Line in a Product Quote would need fourteen
    // columns and a document of two shapes (ADR-0021).
    expect(lineKindRefusal('service', 2, 'product')).toBe(
      'Line #2 states a Service Line, and this is a Product Quote: a quote holds one kind of line only.'
    );
    expect(lineKindRefusal('product', 1, 'service')).toBe(
      'Line #1 states a Product Line, and this is a Service Quote: a quote holds one kind of line only.'
    );
  });

  it('refuses a line stating something that is not a kind at all', () => {
    expect(lineKindRefusal('goods', 1, 'product')).toBe(
      'Line #1 states "goods", which is not a kind of quote line.'
    );
  });
});
