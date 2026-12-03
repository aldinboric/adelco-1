// The builder is called as the route calls it — a quote payload in, a document out — and the
// document is what gets asserted on: it is a PDF, a one-Line quote stays on one page, a many-
// Line quote spans pages with its totals bar whole on the page it ends on, and the metadata
// the quote carries (a Down Payment, a Senior Discount, a customer's name) reaches the page.

import { describe, expect, it } from 'vitest';
import {
  contentWidth,
  documentColours,
  documentFonts,
  documentPage,
  documentSizes,
} from '../shared/documentStyle.ts';
import { createDocument, footerNoteLayout } from './pdfDocument.ts';
import { buildSingleQuotePdf, type ExportQuotePayload } from './pdfQuote.ts';
import { pageCount, printedText, rectFills, runsBelow, textRuns } from './testPdfText.ts';

/** The warranty note the quote sets above the footer rule, as the customer reads it. */
const WARRANTY_NOTE = {
  text: 'Did you know that Adelco Inc. offers a 25-year warranty on most of its installations and work? Find out more by visiting us at ',
  link: { text: 'adelcohomeservices.ca', url: 'https://adelcohomeservices.ca' },
};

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
    expect(page).toContain('WhatsApp: (604) 369 9634');
    // The title as an eyebrow above the generated date, exactly as the catalogs and the
    // register set it, with the Quote Number in the metadata card's ID column instead.
    expect(page).toContain('CUSTOMER QUOTE / INVOICE');
    expect(page).toMatch(/Generated: \d{4}-\d{2}-\d{2}/);
    expect(page.match(/2026-0001/g)).toHaveLength(1);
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
    // Every page carries the page number; the warranty note closes the last page only.
    for (const page of pages) {
      expect(page).toMatch(new RegExp(`Page \\d+ of ${pages.length}`));
    }
    for (const page of pages.slice(0, -1)) {
      expect(page).not.toContain(WARRANTY_NOTE.link.text);
    }
    expect(pages[pages.length - 1]).toContain('Did you know that Adelco Inc.');
    expect(pages[pages.length - 1]).toContain(WARRANTY_NOTE.link.text);
  });

  it('closes the quote with the warranty note on its last page, the address linked and green', async () => {
    const pdf = await buildSingleQuotePdf(quote());
    const { link } = WARRANTY_NOTE;
    const layout = footerNoteLayout(createDocument(), WARRANTY_NOTE);

    // The sentence is set across the content width, so it takes as many lines as it needs,
    // and the address, its last word, closes the last one.
    expect(layout.lines.length).toBeGreaterThan(1);
    expect(layout.lines[layout.lines.length - 1].endsWith(link.text)).toBe(true);
    expect(layout.lines.join(' ')).toBe(`${WARRANTY_NOTE.text}${link.text}`.replace(/\s+/g, ' ').trim());

    // Every line is on the page, in the body face and the muted ink, from the left margin —
    // except the address, which closes the last line in the brand green.
    const page = textRuns(pdf)[0];
    const last = layout.lines.length - 1;
    const mutedLines = layout.lines.map((line, i) =>
      i === last ? line.slice(0, -link.text.length) : line
    );
    const findRun = (text: string) => {
      const run = page.find((candidate) => candidate.text === text);
      expect(run, text).toBeDefined();
      return run!;
    };
    const runs = mutedLines.filter(Boolean).map((text) => {
      const run = findRun(text);
      expect(run.size).toBe(documentSizes.footerNote);
      expect(run.ink).toBe(documentColours.textMuted.toUpperCase());
      expect(run.x).toBeCloseTo(documentPage.margin, 2);
      // Above the rule, so the page number stays the only thing beneath it.
      expect(documentPage.height - run.y).toBeLessThan(documentPage.footer.ruleY);
      return run;
    });

    const address = findRun(link.text);
    expect(address.ink).toBe(documentColours.brandGreen.toUpperCase());
    expect(page.indexOf(runs[runs.length - 1])).toBeLessThan(page.indexOf(address));
    expect(page.findIndex((run) => /^Page 1 of 1$/.test(run.text))).toBeGreaterThan(
      page.indexOf(address)
    );

    // No line runs past the right margin, and the block keeps its distance from the rule.
    const probe = createDocument();
    probe.font(documentFonts.body).fontSize(documentSizes.footerNote);
    for (const line of layout.lines) {
      expect(probe.widthOfString(line)).toBeLessThanOrEqual(contentWidth());
    }
    const blockBottom = layout.top + layout.lines.length * layout.lineStep;
    expect(blockBottom).toBeCloseTo(documentPage.footer.ruleY - documentPage.footer.noteGap, 2);

    // And the address a reader clicks: one annotation, on the page the note closes.
    const links = pdf
      .toString('latin1')
      .match(new RegExp(`/URI \\(${WARRANTY_NOTE.link.url}\\)`, 'g'));
    expect(links).toHaveLength(1);
  });

  it('prints the Down Payment as a fifth metadata column', async () => {
    const pdf = await buildSingleQuotePdf(quote({ down_payment_pct: 20 }));
    const page = printedText(pdf).join('\n');
    expect(page).toContain('DOWN PAYMENT');
    expect(page).toContain('20%');
  });

  it('prints one total line when no Senior Discount was agreed', async () => {
    // $75.00, from the fixture's one Line of $75.00 — a worked example, not the builder's own sum.
    // The bar prints its label, its colon and its amount whether or not a Senior Discount pair
    // sits beneath it: one treatment, so a quote reads the same either way.
    const pdf = await buildSingleQuotePdf(quote());
    const page = printedText(pdf).join('\n');
    expect(page).toContain('GRAND TOTAL:$75.00');
    expect(page).not.toContain('(-');
  });

  it('prints the Grand Total at one size whether or not a Senior Discount line sits beneath it', async () => {
    // The block reserved for the separator is the same either way, so the discount line never
    // shrinks the total above it: the same quote prints `GRAND TOTAL` and its amount at the
    // same sizes with the second line as without it.
    const barSizes = async (over: Partial<ExportQuotePayload>) => {
      const runs = textRuns(await buildSingleQuotePdf(quote(over))).flat();
      const label = runs.findIndex((run) => run.text === 'GRAND TOTAL');
      const symbol = runs.findIndex((run, i) => i > label && run.text === '$');
      expect(label).toBeGreaterThan(-1);
      expect(symbol).toBeGreaterThan(label);
      return { label: runs[label].size, amount: runs[symbol].size };
    };

    const plain = await barSizes({});
    expect(await barSizes({ senior_discount_pct: 10 })).toEqual(plain);
    expect(await barSizes({ senior_discount_pct: 20, down_payment_pct: 40 })).toEqual(plain);
  });

  it('states the Grand Total in the brand green, its amount in its TOTAL column\'s cut', async () => {
    const pdf = await buildSingleQuotePdf(quote());
    const runs = textRuns(pdf).flat();

    // The Line's own Total Price cell: the size every figure above the bar is set in.
    const cell = runs.find((run) => run.text === '$75.00');
    const label = runs.findIndex((run) => run.text === 'GRAND TOTAL');
    const bar = runs.slice(label, label + 4).filter((run) => run.ink === documentColours.brandGreen);
    expect(cell).toBeDefined();
    expect(label).toBeGreaterThan(-1);
    // The label, the colon, the symbol and the digits: one ink, one size, half a point up.
    expect(bar.map((run) => run.text)).toEqual(['GRAND TOTAL', ':', '$', '75.00']);
    for (const run of bar) {
      expect(run.size).toBe(Number((cell!.size + 0.5).toFixed(2)));
    }

    // The label reads a step above the table, the amount in the same family the TOTAL column
    // prints: a reader's eye carries from the column's figure to the total it adds up to.
    expect(bar.slice(0, 2).map((run) => run.family)).toEqual(['Inter-Medium', 'Inter-Medium']);
    expect(bar.slice(2).map((run) => run.family)).toEqual([documentFonts.mono, documentFonts.mono]);
    expect(cell!.family).toBe(documentFonts.mono);

    // The bar is a neutral field: nothing on the page is painted with the green the ink uses.
    expect(rectFills(pdf).flat()).not.toContain(documentColours.brandGreen);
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

  it('prints its table-head labels whole, on the lines they declare', async () => {
    // The head band is one height for every document, so a label that is re-wrapped inside
    // it spills out of the band: each declared line has to survive as its own word.
    const pdf = await buildSingleQuotePdf(quote());
    const words = textRuns(pdf)[0].map((run) => run.text);
    expect(words).toContain('LINEAR');
    expect(words).toContain('FEET');
    expect(words).toContain('ADDITIONAL');
    expect(words).toContain('COSTS');
    // A fragment would mean the fit was measured without the tracking the head prints in.
    expect(words).not.toContain('LINEA');
    expect(words).not.toContain('ADDITION');
  });

  it('keeps the totals bar with the table, the signatures a block of their own', async () => {
    // The bar closes the table: whatever the page count, it is drawn on the page the last Line
    // ends on, never carried to a page of its own. The signatures follow it — on its page while
    // there is room beneath it, and alone on the next one when there is not.
    for (const lines of [1, 3, 6, 9, 12, 15, 18]) {
      const pdf = await buildSingleQuotePdf(
        quote({ items: Array.from({ length: lines }, (_, i) => item(i)) })
      );
      const pages = printedText(pdf);
      const bar = pages.findIndex((page) => page.includes('GRAND TOTAL'));
      expect(bar, `${lines} Lines`).toBeGreaterThanOrEqual(0);
      // The bar is not alone: the quote's last Line shares its page.
      expect(pages[bar], `${lines} Lines`).toContain(`Product ${lines}`);
      // The signatures are on the bar's page or the one after it, never further.
      const signed = pages.findIndex((page) => page.includes('SIGNATURES:'));
      expect(signed, `${lines} Lines`).toBeGreaterThanOrEqual(bar);
      expect(signed, `${lines} Lines`).toBeLessThanOrEqual(bar + 1);
      // Both of them together, whichever page they land on.
      expect(pages[signed], `${lines} Lines`).toContain('CUSTOMER');
      expect(pages[signed], `${lines} Lines`).toContain('SELLER');
    }
  });

  it('opens the closing block with the deposit note, then Signatures and its two columns', async () => {
    const pdf = await buildSingleQuotePdf(quote());
    const runs = textRuns(pdf).flat();
    const at = (text: string) => runs.find((run) => run.text === text);

    // The deposit note in the footer note's own face and inks: the sentence muted, the
    // address green and linked.
    const lead = at('To pay your invoice, please use the following email address for direct deposit:');
    const email = at('adel@adelcohomeservices.com');
    expect(lead).toBeDefined();
    expect(email).toBeDefined();
    expect(lead!.ink).toBe(documentColours.textMuted.toUpperCase());
    expect(email!.ink).toBe(documentColours.brandGreen.toUpperCase());
    expect(email!.size).toBe(documentSizes.footerNote);
    expect(pdf.toString('latin1')).toContain('mailto:adel@adelcohomeservices.com');

    // What follows the address keeps the muted ink, on the address's own line.
    const tail = at('. Thank you for your business!');
    expect(tail, '. Thank you for your business!').toBeDefined();
    expect(tail!.ink).toBe(documentColours.textMuted.toUpperCase());
    expect(tail!.y).toBeCloseTo(email!.y, 2);

    // Then the heading, and under the two rules one label each. `run.y` is measured from the
    // page's bottom edge, so a larger value sits higher on the page.
    const heading = at('SIGNATURES:');
    expect(heading).toBeDefined();
    // The metadata card carries the same two words higher up the page; the signature block's
    // are the pair under the heading.
    const labels = runs.filter(
      (run) => (run.text === 'CUSTOMER' || run.text === 'SELLER') && run.y < heading!.y
    );
    expect(labels.map((run) => run.text)).toEqual(['CUSTOMER', 'SELLER']);
    expect(at('GRAND TOTAL')!.y).toBeGreaterThan(email!.y);
    expect(email!.y).toBeGreaterThan(heading!.y);
    for (const label of labels) expect(heading!.y).toBeGreaterThan(label.y);
  });

  it('keeps a Line note longer than a page out of the footer note’s block', async () => {
    const pdf = await buildSingleQuotePdf(
      quote({
        items: [
          item(0, {
            note: 'Install below the existing soffit, overlapping the old flashing by two inches. '.repeat(
              120
            ),
          }),
        ],
      })
    );
    // The quote reserves the footer note's block on every page, so nothing of its own — not
    // even a Line note taller than the room left — reaches into that block or below it. The
    // note itself is the only text down there, and it is set at its own size.
    const { contentBottom } = footerNoteLayout(createDocument(), WARRANTY_NOTE);
    const reserved = documentPage.height - contentBottom;
    expect(runsBelow(pdf, reserved).filter((run) => run.size !== documentSizes.footerNote)).toEqual(
      []
    );
    // And the block is inside the page: the note's last line is above the rule, and the page
    // number is the only thing under it.
    expect(
      runsBelow(pdf, documentPage.height - documentPage.footer.ruleY).filter(
        (run) => run.size !== documentSizes.footerNote
      )
    ).toEqual([]);
  });
});
