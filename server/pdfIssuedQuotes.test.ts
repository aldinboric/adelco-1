// The builder is called as the route calls it — the register's rows in, a document out — and
// the document is what gets asserted on: it is a PDF, a short register stays on one page and
// closes on the same totals bar a quote closes on, a register long enough to overflow spans
// pages with its bar whole on the last one whatever its length, and every figure the register
// reports is the one it reported before. Nothing here asserts a coordinate or a drawing call.

import { describe, expect, it } from 'vitest';
import {
  documentColours,
  documentFonts,
  documentInsets,
  documentPage,
  documentSizes,
  pageFooterLabel,
} from '../shared/documentStyle.ts';
import { formatCAD } from '../shared/format.ts';
import type { IssuedQuoteRow } from './db.ts';
import { createDocument } from './pdfDocument.ts';
import { buildIssuedQuotesPdf } from './pdfIssuedQuotes.ts';
import { pageCount, printedText, rectFills, textRuns } from './testPdfText.ts';

function row(index: number, over: Partial<IssuedQuoteRow> = {}): IssuedQuoteRow {
  return {
    id: index + 1,
    quote_number: `2026-${String(index + 1).padStart(4, '0')}`,
    quote_date: '2026-12-02',
    customer_name: `Customer ${index + 1}`,
    seller_name: 'Aldin Basic',
    down_payment_pct: null,
    senior_discount_pct: null,
    total_cents: 100_00 + index * 25_00,
    created_by: 'aldin',
    created_at: '2026-12-02',
    ...over,
  };
}

/** The table's right edge: the page margin plus the width between the margins. */
const right = documentPage.width - documentPage.margin;

describe('the Issued Quotes register', () => {
  it('is a PDF', async () => {
    const pdf = await buildIssuedQuotesPdf([row(0)]);
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('keeps a short register on one page and closes it on a totals bar', async () => {
    // $100.00 + $125.00 + $150.00, added up by hand: a worked example, not the builder's sum.
    const pdf = await buildIssuedQuotesPdf([row(0), row(1), row(2)]);
    expect(pageCount(pdf)).toBe(1);

    const page = printedText(pdf).join('\n');
    expect(page).toContain('REGISTER TOTAL (CAD)');
    expect(page).toContain(formatCAD(100_00 + 125_00 + 150_00));
    expect(page).toContain(pageFooterLabel(1, 1));
  });

  it('carries the shared lockup, the title as an eyebrow and the generated date', async () => {
    const pdf = await buildIssuedQuotesPdf([row(0)]);
    const page = printedText(pdf).join('\n');
    // The lockup: the name and the two contact lines in the shortened form.
    expect(page).toContain('AdelCo Inc.');
    expect(page).toContain('Office: (604) 676 2155');
    expect(page).toContain('WhatsApp: (604) 369 9634');
    // The title as an eyebrow, above the generated date in the identifier slot.
    expect(page).toContain('ISSUED QUOTES REGISTER');
    expect(page).toMatch(/Generated: \d{4}-\d{2}-\d{2}/);
    // No currency is stated in the header.
    expect(page).not.toContain('Currency');
  });

  it('prints the generated date in the monospaced face, as the catalogs do', async () => {
    const pdf = await buildIssuedQuotesPdf([row(0)]);
    const identifier = textRuns(pdf)[0].find((run) => run.text.startsWith('Generated'));
    expect(identifier?.family).toBe(documentFonts.mono);
  });

  it('prints every row it is given, in the order it is given', async () => {
    const pdf = await buildIssuedQuotesPdf([
      row(2, { quote_number: '2026-0003', total_cents: 900_00 }),
      row(1, { quote_number: '2026-0002', total_cents: 12_34 }),
      row(0, { quote_number: '2026-0001', total_cents: 7_89 }),
    ]);
    const page = printedText(pdf).join('\n');
    expect(page.indexOf('2026-0003')).toBeLessThan(page.indexOf('2026-0002'));
    expect(page.indexOf('2026-0002')).toBeLessThan(page.indexOf('2026-0001'));
    // Every figure the register reported before, and no other.
    expect(page).toContain(formatCAD(900_00));
    expect(page).toContain(formatCAD(12_34));
    expect(page).toContain(formatCAD(7_89));
  });

  it('keeps the Total (CAD) column monospaced and centred in its column', async () => {
    const pdf = await buildIssuedQuotesPdf([
      row(0, { total_cents: 9_00 }),
      row(1, { total_cents: 123_456_78 }),
    ]);
    const runs = textRuns(pdf)[0];
    const amounts = runs.filter((run) => /^\$[\d,]+\.\d{2}$/.test(run.text));
    expect(amounts.length).toBeGreaterThanOrEqual(2);
    for (const amount of amounts) {
      expect(amount.family).toBe(documentFonts.mono);
    }
    // Centred in the last column: two amounts of different widths share one centre, and that
    // centre is inside the column rather than the amount hanging off the table's edge.
    const probe = createDocument();
    const centres = amounts.map((amount) => {
      const width = probe
        .font(documentFonts.mono)
        .fontSize(documentSizes.money)
        .widthOfString(amount.text);
      expect(amount.x).toBeGreaterThan(documentPage.margin + documentInsets.cell);
      expect(amount.x + width).toBeLessThan(right - documentInsets.cell);
      return amount.x + width / 2;
    });
    for (const centre of centres) {
      expect(centre).toBeCloseTo(centres[0], 1);
    }
    expect(printedText(pdf).join('\n')).toContain('TOTAL (CAD)');
  });

  it('prints a customer name with Croatian diacritics exactly as it is spelled', async () => {
    const pdf = await buildIssuedQuotesPdf([
      row(0, { customer_name: 'Albina Borić-Đakić, Šibenik' }),
    ]);
    expect(printedText(pdf).join('\n')).toContain('Albina Borić-Đakić, Šibenik');
  });

  it('states the total in the brand green, its amount in the TOTAL column\'s cut', async () => {
    const pdf = await buildIssuedQuotesPdf([row(0), row(1)]);
    const runs = textRuns(pdf).flat();

    // The first row's own total: the size every figure above the bar is set in.
    const cell = runs.find((run) => run.text === formatCAD(100_00));
    const label = runs.findIndex((run) => run.text === 'REGISTER TOTAL (CAD)');
    expect(cell).toBeDefined();
    expect(label).toBeGreaterThan(-1);

    // The label, the colon and the amount: one ink, one size, half a point up.
    const bar = runs.slice(label, label + 3);
    expect(bar.map((run) => run.text)).toEqual(['REGISTER TOTAL (CAD)', ':', '$']);
    for (const run of bar) {
      expect(run.ink).toBe(documentColours.brandGreen);
      expect(run.size).toBe(Number((cell!.size + 0.5).toFixed(2)));
    }

    // The label reads a step above the table; the amount, like the figures in the TOTAL column
    // it sums, is monospaced.
    expect(bar.slice(0, 2).map((run) => run.family)).toEqual(['Inter-Medium', 'Inter-Medium']);
    expect(bar[2].family).toBe(documentFonts.mono);
    expect(cell!.family).toBe(documentFonts.mono);

    // The bar is a neutral field: nothing on the page is painted with the green the ink uses.
    expect(rectFills(pdf).flat()).not.toContain(documentColours.brandGreen);
  });

  it('still renders an empty register, with its bar', async () => {
    const pdf = await buildIssuedQuotesPdf([]);
    expect(pageCount(pdf)).toBe(1);
    const page = printedText(pdf).join('\n');
    expect(page).toContain('REGISTER TOTAL (CAD)');
    expect(page).toContain(formatCAD(0));
  });

  it('spans pages for a long register, with the bar whole on the page it ends on', async () => {
    const quotes = Array.from({ length: 60 }, (_, i) => row(i, { total_cents: 100_00 }));
    const pdf = await buildIssuedQuotesPdf(quotes);
    const pages = printedText(pdf);
    expect(pageCount(pdf)).toBe(pages.length);
    expect(pages.length).toBeGreaterThan(1);

    // The bar lands whole: its label and its register total are on the last page together,
    // drawn after the break rather than split across it.
    const last = pages[pages.length - 1];
    expect(last).toContain('REGISTER TOTAL (CAD)');
    expect(last).toContain(formatCAD(60 * 100_00));

    // Continuation pages repeat the table's head and carry the footer.
    expect(pages[1]).toContain('QUOTE NUMBER');
    // Every page carries the footer.
    pages.forEach((page, i) => {
      expect(page).toContain(pageFooterLabel(i + 1, pages.length));
    });
  });
});
