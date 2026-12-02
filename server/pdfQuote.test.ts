// The builder is called as the route calls it — a quote payload in, a document out — and the
// document is what gets asserted on: it is a PDF, a one-Line quote stays on one page, a many-
// Line quote spans pages with its totals bar whole on the page it ends on, and the metadata
// the quote carries (a Down Payment, a Senior Discount, a customer's name) reaches the page.

import { describe, expect, it } from 'vitest';
import { buildSingleQuotePdf, type ExportQuotePayload } from './pdfQuote.ts';
import { pageCount, printedText } from './testPdfText.ts';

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
