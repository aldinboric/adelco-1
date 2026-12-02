// The builder is called as the route calls it — a quote payload in, a document out — and the
// document is what gets asserted on: it is a PDF, a one-Line quote stays on one page, a many-
// Line quote spans pages with its totals bar whole on the page it ends on, and the metadata
// the quote carries (a Down Payment, a Senior Discount, a customer's name) reaches the page.

import zlib from 'zlib';
import { describe, expect, it } from 'vitest';
import { buildSingleQuotePdf, type ExportQuotePayload } from './pdfQuote.ts';

function item(index: number, over: Partial<ExportQuotePayload['items'][number]> = {}): ExportQuotePayload['items'][number] {
  return {
    product_name: `Product ${index + 1}`,
    product_image_path: null,
    material_type: 'Aluminum',
    width_in: 2,
    gauge: '24',
    length_ft: 10,
    color_name: 'Charcoal',
    color_hex: '#333333',
    product_price_per_lf_cents: 500,
    color_price_per_lf_cents: 100,
    combined_price_per_lf_cents: 600,
    linear_feet: 12.5,
    additional_costs_cents: 0,
    additional_costs_description: null,
    note: null,
    line_total_cents: 7500,
    ...over,
  };
}

function quote(over: Partial<ExportQuotePayload> = {}): ExportQuotePayload {
  return {
    quote_number: '2026-0001',
    quote_date: '2026-12-02',
    customer_name: 'Albina Borić',
    seller_name: 'Aldin Basic',
    total_cents: 7500,
    items: [item(0)],
    ...over,
  };
}

/** Page count read from the produced document, not from how it was drawn. */
function pageCount(pdf: Buffer): number {
  return (pdf.toString('latin1').match(/\/Type \/Page[^s]/g) ?? []).length;
}

// --- Reading the words the document actually drew --------------------------------------------
//
// PDFKit draws embedded text as subset glyph ids inside `TJ` arrays, with a `ToUnicode`
// CMap per font mapping each id back to what it says. Walking pages, fonts and content
// streams therefore recovers the printed words from the bytes alone.

function objectBody(pdf: Buffer, id: number): string {
  const match = pdf
    .toString('latin1')
    .match(new RegExp(`\\b${id} 0 obj([\\s\\S]*?)endobj`));
  return match?.[1] ?? '';
}

function inflatedStream(pdf: Buffer, id: number): string | null {
  const raw = pdf.toString('latin1');
  const header = raw.match(new RegExp(`\\b${id} 0 obj`));
  const streamAt = raw.indexOf('stream', header?.index ?? -1);
  if (!header || streamAt < 0) return null;
  const start = streamAt + 'stream'.length + (raw[streamAt + 6] === '\r' ? 2 : 1);
  const end = raw.indexOf('endstream', start);
  try {
    return zlib.inflateSync(pdf.subarray(start, end)).toString('latin1');
  } catch {
    return null;
  }
}

/** A font's `ToUnicode` CMap: glyph id → the text it prints. */
function toUnicode(pdf: Buffer, fontObjectId: number): Map<number, string> {
  const body = objectBody(pdf, fontObjectId);
  const toUnicodeRef = body.match(/\/ToUnicode (\d+) 0 R/);
  const map = new Map<number, string>();
  if (!toUnicodeRef) return map;
  const cmap = inflatedStream(pdf, Number(toUnicodeRef[1]));
  if (!cmap) return map;

  const glyph = (hex: string): string => {
    // UTF-16BE code units, possibly a surrogate pair.
    const units: number[] = [];
    for (let i = 0; i + 3 < hex.length + 1 && hex.length >= 4; i += 4) {
      units.push(parseInt(hex.slice(i, i + 4), 16));
    }
    return String.fromCharCode(...units);
  };

  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      map.set(parseInt(pair[1], 16), glyph(pair[2]));
    }
  }
  for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const range of block[1].matchAll(
      /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]*)\])/g
    )) {
      const lo = parseInt(range[1], 16);
      const hi = parseInt(range[2], 16);
      if (range[4] !== undefined) {
        const codes = [...range[4].matchAll(/<([0-9a-fA-F]+)>/g)];
        for (let g = lo; g <= hi && g - lo < codes.length; g++) {
          map.set(g, glyph(codes[g - lo][1]));
        }
      } else if (range[3] !== undefined) {
        const base = parseInt(range[3], 16);
        for (let g = lo; g <= hi; g++) map.set(g, String.fromCharCode(base + (g - lo)));
      }
    }
  }
  return map;
}

/** Every word the document drew, page by page, read back through its own CMaps. */
function printedText(pdf: Buffer): string[] {
  const raw = pdf.toString('latin1');
  const pages: string[] = [];

  for (const page of raw.matchAll(/\d+ 0 obj\s*<<[^]*?\/Type \/Page\b[^]*?>>/g)) {
    const body = page[0];
    const contentsRef = body.match(/\/Contents (\d+) 0 R/);
    const content = contentsRef ? inflatedStream(pdf, Number(contentsRef[1])) : null;
    if (!content) continue;

    // The page's fonts by name, each resolved to its glyph map.
    const resourcesRef = body.match(/\/Resources (\d+) 0 R/);
    const resources = resourcesRef ? objectBody(pdf, Number(resourcesRef[1])) : body;
    const fontDict = resources.match(/\/Font <<([\s\S]*?)>>/)?.[1] ?? '';
    const fonts = new Map<string, Map<number, string>>();
    for (const font of fontDict.matchAll(/\/(F\d+) (\d+) 0 R/g)) {
      fonts.set(font[1], toUnicode(pdf, Number(font[2])));
    }

    let current: Map<number, string> | undefined;
    let text = '';
    for (const op of content.matchAll(
      /\/(F\d+)\s+[\d.]+\s+Tf|\[([\s\S]*?)\]\s*TJ/g
    )) {
      if (op[1]) {
        current = fonts.get(op[1]);
      } else if (op[2] !== undefined && current) {
        for (const hex of op[2].matchAll(/<([0-9a-fA-F\s]+)>/g)) {
          const ids = hex[1].replace(/\s/g, '');
          for (let i = 0; i + 4 <= ids.length; i += 4) {
            const glyph = current.get(parseInt(ids.slice(i, i + 4), 16));
            if (glyph) text += glyph;
          }
        }
      }
    }
    pages.push(text);
  }
  return pages;
}

describe('the Customer Quote / Invoice', () => {
  it('is a PDF', async () => {
    const pdf = await buildSingleQuotePdf(quote());
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('keeps a one-Line quote on one page', async () => {
    const pdf = await buildSingleQuotePdf(quote());
    expect(pageCount(pdf)).toBe(1);
  });

  it('still renders a quote with no Lines', async () => {
    const pdf = await buildSingleQuotePdf(quote({ items: [] }));
    expect(pageCount(pdf)).toBe(1);
  });

  it('carries the header lockup, the metadata and the footer on its one page', async () => {
    const pdf = await buildSingleQuotePdf(quote());
    const page = printedText(pdf).join('\n');
    // The lockup: the name, the two contact lines in the shortened form.
    expect(page).toContain('AdelCo Inc.');
    expect(page).toContain('Office: (604) 676 2155');
    expect(page).toContain('WhatSapp: (604) 369 9634');
    // The title as an eyebrow above the Quote Number, which the header prints instead of a
    // generated date.
    expect(page).toContain('CUSTOMER QUOTE / INVOICE');
    expect(page).toContain('2026-0001');
    expect(page).not.toContain('Generated');
    expect(page).not.toContain('Currency');
    // The metadata card's eyebrows and values.
    expect(page).toContain('CUSTOMER');
    expect(page).toContain('Albina Borić');
    // The page footer.
    expect(page).toMatch(/Page 1 of 1/);
  });

  it('prints a customer name with Croatian diacritics exactly as it is spelled', async () => {
    const pdf = await buildSingleQuotePdf(
      quote({ customer_name: 'Albina Borić-Đakić, Šibenik' })
    );
    expect(printedText(pdf).join('\n')).toContain('Albina Borić-Đakić, Šibenik');
  });

  it('still renders a Line whose Product carries no Material Types', async () => {
    const pdf = await buildSingleQuotePdf(
      quote({
        items: [
          item(0, { material_type: null, width_in: null, gauge: null, length_ft: null }),
        ],
      })
    );
    expect(pageCount(pdf)).toBe(1);
  });

  it('spans more than one page for many Lines, with the bar whole on the page it ends on', async () => {
    const pdf = await buildSingleQuotePdf(
      quote({
        items: Array.from({ length: 16 }, (_, i) =>
          item(i, { note: 'Install below the existing soffit, overlapping the old flashing by two inches.' })
        ),
      })
    );
    const pages = printedText(pdf);
    expect(pageCount(pdf)).toBe(pages.length);
    expect(pages.length).toBeGreaterThan(1);
    // The bar is present on the page the quote ends on.
    expect(pages[pages.length - 1]).toContain('GRAND TOTAL');
    expect(pages[pages.length - 1]).toContain('lf total');
    // Continuation pages repeat the table's head and carry the footer.
    expect(pages[1]).toContain('LINEAR');
    expect(pages[1]).toMatch(/Page 2 of \d+/);
    // Every page carries the footer.
    for (const page of pages) {
      expect(page).toMatch(new RegExp(`Page \\d+ of ${pages.length}`));
    }
  });

  it('prints the Down Payment as a fifth metadata column', async () => {
    const pdf = await buildSingleQuotePdf(quote({ down_payment_pct: 20 }));
    const page = printedText(pdf).join('\n');
    expect(page).toContain('DOWN PAYMENT');
    expect(page).toContain('20%');
  });

  it('prints one total line when no Senior Discount was agreed', async () => {
    // $75.00, from the fixture's one Line of $75.00 — a worked example, not the builder's own sum.
    // The single line is the line the bar has always printed: label and amount, no colon — the
    // colon belongs to the Senior Discount pair beneath the Grand Total.
    const pdf = await buildSingleQuotePdf(quote());
    const page = printedText(pdf).join('\n');
    expect(page).toContain('GRAND TOTAL$75.00');
    expect(page).not.toContain('(-');
    expect(page).not.toContain('GRAND TOTAL:');
  });

  it('prints the Senior Discount beneath the Grand Total, both amounts intact', async () => {
    // $60.00 total, 20% off: $12.00 off, $48.00 reduced — the two printed amounts add back to
    // the total. A worked example, independent of how the builder computes them.
    const pdf = await buildSingleQuotePdf(
      quote({
        total_cents: 6000,
        senior_discount_pct: 20,
        down_payment_pct: 10,
      })
    );
    const page = printedText(pdf).join('\n');
    expect(page).toContain('GRAND TOTAL:$60.00');
    expect(page).toContain('(-20%):$48.00');
  });
});
