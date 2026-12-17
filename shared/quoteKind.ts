// The kind of a Customer Quote (ADR-0021): one of two, chosen once, and carried by the draft
// and by every payload the quote sends. This module is the one place that says which kinds
// exist, which of them this build can make, which it can print, and why a payload's kind is
// refused. The screen and the server both read it, so a seller and a payload are told the same
// thing in the same words.

/** The kind a Customer Quote is: a Product Quote or a Service Quote, never both. */
export type QuoteKind = 'product' | 'service';

/** The kinds a quote may be: the closed vocabulary a payload's kind is read against. */
export const QUOTE_KINDS: readonly QuoteKind[] = ['product', 'service'];

/**
 * The kind a payload or a draft is when it names none: every quote this build has made is a
 * Product Quote, so a record written before kinds existed still reads as what it was.
 */
export const DEFAULT_QUOTE_KIND: QuoteKind = 'product';

/**
 * The kinds this build can make and issue. A refusal names these rather than saying no, so the
 * seller reads what the app can do.
 */
export const SUPPORTED_QUOTE_KINDS: readonly QuoteKind[] = ['product', 'service'];

/**
 * The kinds this build copies. A Product Quote re-resolves its Products from the catalog; a
 * Service Quote has to re-resolve a Service and the Charge it was sold at, which arrives with
 * its own ticket — so the door that copies refuses it until then.
 */
export const COPIED_QUOTE_KINDS: readonly QuoteKind[] = ['product'];

/** The kinds of these, named in a sentence: `Product Quotes only`, and so on. */
function kindsOnly(kinds: readonly QuoteKind[]): string {
  return `${kinds.map((kind) => `${QUOTE_KIND_WORDS[kind]}s`).join(', ')} only`;
}

/** Why a kind cannot be copied yet, in the words that name the kind this build does copy. */
export function copiedKindRefusal(kind: QuoteKind): string {
  return `This build copies ${kindsOnly(COPIED_QUOTE_KINDS)}, so a ${QUOTE_KIND_WORDS[kind]} cannot be copied yet.`;
}

/** What a kind is called: on the badge that names it, and in any sentence about it. */
export const QUOTE_KIND_WORDS: Record<QuoteKind, string> = {
  product: 'Product Quote',
  service: 'Service Quote',
};

/** What one of a quote's lines is called, read by the kind it belongs to. */
const LINE_KIND_WORDS: Record<QuoteKind, string> = {
  product: 'Product Line',
  service: 'Service Line',
};

export function isQuoteKind(raw: unknown): raw is QuoteKind {
  return typeof raw === 'string' && QUOTE_KINDS.includes(raw as QuoteKind);
}

/**
 * The kind a payload names, or the product kind when it names none — every quote this build
 * has made is one, so a payload written before kinds existed still reads as what it was.
 * Anything else is refused, with the reason a seller reads: the kinds that exist, or the kinds
 * this build makes.
 */
export function parseQuoteKind(
  raw: unknown
): { ok: true; kind: QuoteKind } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, kind: DEFAULT_QUOTE_KIND };
  const named = typeof raw === 'string' ? raw.trim() : raw;
  if (named === '') return { ok: true, kind: DEFAULT_QUOTE_KIND };

  if (!isQuoteKind(named)) {
    return {
      ok: false,
      error: `A quote is a ${QUOTE_KIND_WORDS.product} or a ${QUOTE_KIND_WORDS.service}, and "${String(raw)}" is neither.`,
    };
  }
  if (!SUPPORTED_QUOTE_KINDS.includes(named)) {
    return {
      ok: false,
      error: `This build makes ${SUPPORTED_QUOTE_KINDS.map((kind) => `${QUOTE_KIND_WORDS[kind]}s`).join(', ')} only, so a quote cannot be a ${QUOTE_KIND_WORDS[named]}.`,
    };
  }
  return { ok: true, kind: named };
}

/**
 * Why a payload line cannot travel in this quote, or null when it can. A line that names no
 * kind belongs to the quote that carries it, and one that names the quote's own kind says
 * nothing new; the two kinds are never mixed, because the document, the table and the totals
 * bar all read one shape of row.
 */
export function lineKindRefusal(
  rawKind: unknown,
  lineNumber: number,
  quoteKind: QuoteKind
): string | null {
  if (rawKind === undefined || rawKind === null) return null;
  if (isQuoteKind(rawKind) && rawKind === quoteKind) return null;
  if (!isQuoteKind(rawKind)) {
    return `Line #${lineNumber} states "${String(rawKind)}", which is not a kind of quote line.`;
  }
  return `Line #${lineNumber} states a ${LINE_KIND_WORDS[rawKind]}, and this is a ${QUOTE_KIND_WORDS[quoteKind]}: a quote holds one kind of line only.`;
}
