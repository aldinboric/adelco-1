import { describe, expect, it } from 'vitest';
import {
  isQuoteKind,
  lineKindRefusal,
  parseQuoteKind,
  QUOTE_KINDS,
  SUPPORTED_QUOTE_KINDS,
} from './quoteKind.ts';

describe('the kind of a Customer Quote', () => {
  it('is one of two, and this build makes the product one alone', () => {
    // The two kinds are the two buttons in the empty state; only the product table exists yet,
    // so only the product kind can be issued.
    expect(QUOTE_KINDS).toEqual(['product', 'service']);
    expect(SUPPORTED_QUOTE_KINDS).toEqual(['product']);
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

  it('refuses the service kind, saying which kind the build makes', () => {
    const refused = parseQuoteKind('service');

    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    // A seller is told what the build can do, not merely that it said no.
    expect(refused.error).toBe(
      'This build makes Product Quotes only, so a quote cannot be a Service Quote.'
    );
    expect(refused.error).toContain('Product Quote');
    expect(refused.error).toContain('only');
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
