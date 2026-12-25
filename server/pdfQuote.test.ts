// The builder is called as the route calls it — a quote payload in, a document out — and the
// document is what gets asserted on: it is a PDF, a one-Line quote stays on one page, a many-
// Line quote spans pages with its totals bar whole on the page it ends on, and the metadata
// the quote carries (a Down Payment, a Senior Discount, a customer's name) reaches the page.

import { describe, expect, it } from 'vitest';
import {
  componentBlockHeight,
  contentWidth,
  documentColours,
  documentComponentBlock,
  documentContentTop,
  documentFonts,
  documentInsets,
  documentNote,
  documentPage,
  documentSizes,
  documentTable,
  documentTotalsBar,
  documentTracking,
} from '../shared/documentStyle.ts';
import {
  centredTileColumn,
  createDocument,
  finishDocument,
  fitColumns,
  footerNoteLayout,
  noteLayout,
  type DocumentColumnSpec,
} from './pdfDocument.ts';
import {
  QR_CAPTION,
  QR_CODE_SIZE,
  SIGNATURES_FOOT_GAP,
  SIGNATURE_NOTE,
  SIGNATURE_NOTE_GAP,
  SWATCH_PAD,
  THUMBNAIL_PAD,
  buildSingleQuotePdf,
  fitColumnsSharingRoom,
  metadataColumns,
  type ExportQuotePayload,
} from './pdfQuote.ts';
import {
  paintedRects,
  pageCount,
  printedText,
  rectFills,
  runsBelow,
  strokePaths,
  textRuns,
  textShears,
  type TextRun,
} from './testPdfText.ts';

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
    unit: 'lf',
    quantity: 12.5,
    note: null,
    line_total_cents: 7500,
    ...over,
  };
}

/**
 * One Product with `components` Components under it, each named for the place it prints in — so
 * a block that breaks can be followed down the pages it reaches.
 */
function productWithComponents(components: number): ExportQuotePayload['items'] {
  return [
    item(0, { product_name: 'Eavestrough' }),
    ...Array.from({ length: components }, (_, index) =>
      item(index + 1, {
        product_name: `Part ${String(index + 1).padStart(2, '0')}`,
        component: true,
        in_total: 0,
      })
    ),
  ];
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
    // The title as an eyebrow above the Quote Number, the value a quote is known by.
    expect(page).toContain('CUSTOMER QUOTE / INVOICE');
    expect(page).toMatch(/CUSTOMER QUOTE \/ INVOICE2026-0001/);
    expect(page).not.toContain('Generated:');
    expect(page.match(/2026-0001/g)).toHaveLength(1);
    expect(page).not.toContain('Currency');
    // The metadata card's eyebrows and values: no ID column, the date where it opens, the
    // Customer's address right under the name it belongs to and the Seller after it.
    expect(page).not.toContain('ID');
    expect(page).toMatch(/DATE2026-12-02CUSTOMERAlbina BorićCUSTOMER ADDRESS\/\/SELLERAldin Basic/);
    // The page footer.
    expect(page).toMatch(/Page 1 of 1/);
  });

  it('prints the Customer’s address in the card’s own column', async () => {
    const pdf = await buildSingleQuotePdf(
      quote({ customer_address: '1200 Commercial Dr, Vancouver, BC V5L 3X6' })
    );
    const page = printedText(pdf).join('\n');
    expect(page).toContain('CUSTOMER ADDRESS');
    expect(page).toContain('1200 Commercial Dr, Vancouver, BC V5L 3X6');
    // A quote that names none prints the dash the card has always printed for an empty value.
    const without = printedText(await buildSingleQuotePdf(quote())).join('\n');
    expect(without).toMatch(/CUSTOMER ADDRESS\/\//);
  });

  it('prints a customer name with Croatian diacritics exactly as it is spelled', async () => {
    const pdf = await buildSingleQuotePdf(
      quote({ customer_name: 'Albina Borić-Đakić, Šibenik' })
    );
    // The card wraps a name that fills its column, so the words are read across the wrap: it
    // prints what it was given, diacritics and all.
    expect(printedText(pdf).join(' ').replace(/\s+/g, ' ')).toContain(
      'Albina Borić-Đakić, Šibenik'
    );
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
    // The bar closes the table on the page its last Line ends on — whole, with the footage it
    // added up. The closing block follows it: on that page while the bar leaves it the room,
    // otherwise alone on the next one, never holding the bar back.
    const barPage = pages.findIndex((page) => page.includes('GRAND TOTAL'));
    expect(barPage, 'the bar').toBeGreaterThanOrEqual(0);
    expect(pages[barPage]).toContain('200 lf');
    expect(pages[barPage]).toContain('Product 16');
    expect(pages.length - 1 - barPage).toBeLessThanOrEqual(1);
    // Continuation pages repeat the table's head and carry the footer.
    expect(pages[1]).toContain('Quantity');
    expect(pages[1]).toMatch(/Page 2 of \d+/);
    // Every page opens with the same header, so a continuation page reads as the quote and
    // not as a table that lost its letterhead.
    for (const page of pages) {
      expect(page).toContain('AdelCo Inc.');
      expect(page).toMatch(/CUSTOMER QUOTE \/ INVOICE2026-0001/);
    }
    // Every page carries the page number; the warranty note closes the last page only.
    for (const page of pages) {
      expect(page).toMatch(new RegExp(`Page \\d+ of ${pages.length}`));
    }
    for (const page of pages.slice(0, -1)) {
      expect(page).not.toContain(WARRANTY_NOTE.link.text);
    }
    // The warranty note closes the last page, word for word: a note is set word by word, so
    // its words are the runs to read it back from.
    const closing = textRuns(pdf)[pages.length - 1];
    expect(closing.map((run) => run.text).join(' ')).toContain(
      `${WARRANTY_NOTE.text}${WARRANTY_NOTE.link.text}`.trim()
    );
    expect(pages[pages.length - 1]).toContain(WARRANTY_NOTE.link.text);
    // The note ends on the address: no full stop is printed after the link, so nothing but
    // the page number stands past it.
    const address = closing.findIndex((run) => run.text === WARRANTY_NOTE.link.text);
    expect(address, 'the address').toBeGreaterThanOrEqual(0);
    expect(closing.slice(address + 1).map((run) => run.text)).not.toContain('.');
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

    // Every word is on the page, in the body face and the muted ink, from the left margin —
    // except the address, which closes the last line in the brand green. The note is set word
    // by word, so its words are the runs, one per word.
    const page = textRuns(pdf)[0];
    const sentence = `${WARRANTY_NOTE.text}${link.text}`.trim().split(' ');
    const start = page.findIndex((_, from) =>
      sentence.every((word, i) => page[from + i]?.text === word)
    );
    expect(start, 'the note, word for word').toBeGreaterThanOrEqual(0);
    const printed = page.slice(start, start + sentence.length);
    for (const run of printed.slice(0, -1)) {
      expect(run.size).toBe(documentSizes.footerNote);
      expect(run.ink).toBe(documentColours.textMuted.toUpperCase());
      // Above the rule, so the page number stays the only thing beneath it.
      expect(documentPage.height - run.y).toBeLessThan(documentPage.footer.ruleY);
    }

    const address = printed[printed.length - 1];
    expect(address.text).toBe(link.text);
    expect(address.ink).toBe(documentColours.brandGreen.toUpperCase());
    // Each line starts on the left margin, the address closing the last one.
    let word = 0;
    for (const line of layout.lines) {
      expect(printed[word].x).toBeCloseTo(documentPage.margin, 2);
      word += line.split(' ').filter(Boolean).length;
    }
    expect(word).toBe(sentence.length);
    expect(page.findIndex((run) => /^Page 1 of 1$/.test(run.text))).toBeGreaterThan(
      start + sentence.length - 1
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

  it('lays the card out from its inner edge to its inner edge, with or without a Down Payment', () => {
    // The card's own frame stands on the margins and its text one step inside them, so its
    // columns open on that step and close on the one across from it — one gap between them,
    // and no column of its own for the Quote Number, which the header now carries.
    const innerLeft = documentPage.margin + 14;
    const innerRight = documentPage.margin + contentWidth() - 14;
    // Measured in the faces the card prints in, so the columns are asked of a document.
    const doc = createDocument();
    // What a column has to hold before it takes any air: its eyebrow, and — for the date and
    // the percentage — the shape of the value under it.
    const labelWidth = (label: string) => {
      doc.font(documentFonts.bodySemibold).fontSize(documentSizes.eyebrow);
      return doc.widthOfString(label) + documentTracking.eyebrow * label.length;
    };
    const shapeWidth = (shape: string) => {
      doc.font(documentFonts.mono).fontSize(documentSizes.metadataValue);
      return doc.widthOfString(shape);
    };

    for (const hasDownPayment of [false, true]) {
      const columns = metadataColumns(doc, hasDownPayment);
      const expected = hasDownPayment
        ? ['DATE', 'CUSTOMER', 'CUSTOMER ADDRESS', 'SELLER', 'DOWN PAYMENT']
        : ['DATE', 'CUSTOMER', 'CUSTOMER ADDRESS', 'SELLER'];
      expect(columns.map((column) => column.label)).toEqual(expected);
      expect(columns[0].x).toBeCloseTo(innerLeft, 5);
      const last = columns[columns.length - 1];
      expect(last.x + last.w).toBeCloseTo(innerRight, 5);
      // A column never starts before the one beside it ends, so no two values can collide.
      for (let i = 1; i < columns.length; i += 1) {
        expect(columns[i].x).toBeGreaterThan(columns[i - 1].x + columns[i - 1].w);
      }

      // The three columns that hold text take the same air over their eyebrows, so the card
      // reads as one rhythm and an address is wider than a name only because it says more.
      const width = (label: string) => columns.find((column) => column.label === label)!.w;
      const air = (label: string) => width(label) - labelWidth(label);
      expect(air('CUSTOMER ADDRESS')).toBeCloseTo(air('CUSTOMER'), 5);
      expect(air('SELLER')).toBeCloseTo(air('CUSTOMER'), 5);
      expect(width('CUSTOMER ADDRESS')).toBeGreaterThan(width('CUSTOMER'));
      expect(width('CUSTOMER ADDRESS')).toBeGreaterThan(width('SELLER'));
      // The two fixed columns hold their value whole, so neither the date nor the percentage
      // is ever wrapped by the column it stands in.
      expect(width('DATE')).toBeGreaterThanOrEqual(shapeWidth('0000-00-00'));
      if (hasDownPayment) {
        expect(width('DOWN PAYMENT')).toBeGreaterThanOrEqual(shapeWidth('00%'));
      }
    }
  });

  it('is as tall as its values, and prints them whole however long they are', async () => {
    // The card declares no height of its own: it is its labels' step, the tallest value measured
    // in the column it has to fit, and the air it keeps below. So it is the one-line card the
    // document has always printed while every value fits its column — no room reserved for a
    // second line nothing needs — and it grows with the lines a name or an address wraps to.
    const page = async (over: Partial<ExportQuotePayload>) => {
      const pdf = await buildSingleQuotePdf(quote(over));
      const [card, head] = paintedRects(pdf)[0]
        .filter((rect) => Math.abs(rect.w - contentWidth()) < 0.01)
        .sort((a, b) => a.y - b.y);
      return { pdf, card, head };
    };

    const one = await page({ customer_name: 'Albina', seller_name: 'Adin' });
    expect(one.card.h).toBeLessThan(51);

    const wrapped = 'Albina Borić-Đakić, Šibenik';
    const two = await page({ customer_name: wrapped });
    expect(two.card.h).toBeGreaterThan(one.card.h + 10);

    // The table follows the card wherever its foot lands: the same gap below it, one line or
    // five.
    expect(one.head.y - (one.card.y + one.card.h)).toBeCloseTo(
      two.head.y - (two.card.y + two.card.h),
      5
    );

    // Whatever its length, the value reaches the page whole: the longest address the form takes
    // prints to its last word, and nothing on the page is trimmed with an ellipsis.
    const address =
      'Unit 402, 1200 Commercial Drive, Building B, Vancouver, British Columbia, Canada V5L 3X6';
    const tall = await page({ customer_address: address });
    const printed = printedText(tall.pdf).join(' ').replace(/\s+/g, ' ');
    expect(printed).toContain(address);
    expect(printed).not.toContain('…');
    expect(tall.card.h).toBeGreaterThan(two.card.h);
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

  it('sets the bar at its column’s size: labels in the semibold cut, the figures in the mono it prints', async () => {
    const pdf = await buildSingleQuotePdf(quote({ senior_discount_pct: 20 }));
    const runs = textRuns(pdf).flat();

    // The Line's own Total Price cell — the first amount on the page, above the bar — whose
    // digits carry the size and the face every figure in the block is set in.
    const cell = runs.find((run) => run.text === '75.00');
    const label = runs.findIndex((run) => run.text === 'GRAND TOTAL');
    expect(cell).toBeDefined();
    expect(cell!.family).toBe(documentFonts.mono);
    expect(label).toBeGreaterThan(-1);

    // The bar's two lines, each read as label, colon, symbol and digits.
    const bar = runs.slice(label, label + 8);
    expect(bar.map((run) => run.text)).toEqual([
      'GRAND TOTAL',
      ':',
      '$',
      '75.00',
      '(-20%)',
      ':',
      '$',
      '60.00',
    ]);

    // One ink and one size throughout — the size the column's own figure prints at — with the
    // labels in the semibold cut and the amounts in the monospaced cut that column is set in.
    for (const run of bar) {
      expect(run.ink).toBe(documentColours.brandGreen.toUpperCase());
      expect(run.size).toBe(cell!.size);
    }
    expect(bar.map((run) => run.family)).toEqual([
      documentFonts.bodySemibold,
      documentFonts.bodySemibold,
      documentFonts.mono,
      documentFonts.mono,
      documentFonts.bodySemibold,
      documentFonts.bodySemibold,
      documentFonts.mono,
      documentFonts.mono,
    ]);

    // The bar is a neutral field: nothing on the page is painted with the green the ink uses.
    expect(rectFills(pdf).flat()).not.toContain(documentColours.brandGreen);
  });

  it('ends the Grand Total and the reduced amount on the same edge, digit for digit', async () => {
    // Two amounts of equal length whose proportional digits would print at different widths —
    // `20,119.98` above `16,095.98`. Set in the column's monospaced cut, every digit takes the
    // same width, so the pair lines up on both edges as the column's figures do.
    const pdf = await buildSingleQuotePdf(
      quote({
        total_cents: 2_011_998,
        senior_discount_pct: 20,
        items: [item(0, { line_total_cents: 2_011_998 })],
      })
    );
    const runs = textRuns(pdf).flat();
    const label = runs.findIndex((run) => run.text === 'GRAND TOTAL');
    const total = runs.slice(label, label + 4);
    const reduced = runs.slice(label + 4, label + 8);
    expect(total.map((run) => run.text)).toEqual(['GRAND TOTAL', ':', '$', '20,119.98']);
    expect(reduced.map((run) => run.text)).toEqual(['(-20%)', ':', '$', '16,095.98']);

    // Measured in the face each run is drawn in, as a reader sees it on the page.
    const probe = createDocument();
    const box = (run: (typeof runs)[number]) => {
      probe.font(run.family).fontSize(run.size);
      return { left: run.x, right: run.x + probe.widthOfString(run.text) };
    };
    for (const pair of [
      [total[3], reduced[3]],
      [total[2], reduced[2]],
    ]) {
      expect(box(pair[1]).left).toBeCloseTo(box(pair[0]).left, 2);
      expect(box(pair[1]).right).toBeCloseTo(box(pair[0]).right, 2);
    }
  });

  it('ends every Total Price figure on the widest one’s right edge, the bar’s totals with them', async () => {
    // Two Lines whose totals differ in length — $2,011.98 beside $75.00 — under a Grand Total of
    // $2,086.98. Each figure is set as its currency symbol and its digits, so the pair is read as
    // the two runs the cell draws.
    const pdf = await buildSingleQuotePdf(
      quote({
        total_cents: 208_698,
        items: [item(0, { line_total_cents: 201_198 }), item(1, { line_total_cents: 7_500 })],
      })
    );
    const runs = textRuns(pdf).flat();
    const probe = createDocument();
    const figure = (digits: string) => {
      const at = runs.findIndex((run) => run.text === digits);
      expect(at, digits).toBeGreaterThan(0);
      expect(runs[at - 1].text, digits).toBe('$');
      const box = (run: (typeof runs)[number]) => {
        probe.font(run.family).fontSize(run.size);
        return { left: run.x, right: run.x + probe.widthOfString(run.text) };
      };
      return { symbol: box(runs[at - 1]), digits: box(runs[at]) };
    };

    const widest = figure('2,086.98');
    const long = figure('2,011.98');
    const short = figure('75.00');
    // The widest figure — the Grand Total, which the bar prints — sets one right edge, and every
    // figure in the column ends on it: the amounts read as one column, last digit to last digit.
    for (const other of [long, short]) {
      expect(other.digits.right).toBeCloseTo(widest.digits.right, 2);
    }
    // The currency symbol travels with its own figure, so the shorter amount starts further
    // right instead of beginning where the others begin.
    expect(short.symbol.left).toBeGreaterThan(widest.symbol.left);
    expect(short.digits.left).toBeGreaterThan(widest.digits.left);
    // The whole column stays inside the table's right margin.
    expect(widest.digits.right).toBeLessThanOrEqual(documentPage.width - documentPage.margin);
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
    expect(words).toContain('Quantity');
    expect(words).toContain('Notes');
    expect(words).toContain('Total');
    expect(words).toContain('Price');
    // A fragment would mean the fit was measured without the tracking the head prints in.
    expect(words).not.toContain('Quantity ');
    expect(words).not.toContain('Tota');
    // The Additional Costs column is gone from the document, head and all.
    expect(words).not.toContain('Additional');
    expect(words).not.toContain('Costs');
  });

  it('gives two thirds of the retired column to Notes and a third to the rest', () => {
    // Six columns of the same width, as plain as the quote's own: what is under test is where
    // the room of the column that no longer prints lands.
    const doc = createDocument();
    const spec: DocumentColumnSpec = {
      label: 'Column',
      align: 'left',
      minW: 40,
      padX: documentInsets.cellDense * 2,
      headerFont: documentFonts.bodySemibold,
      headerSize: documentSizes.tableHeadLabel,
      cells: [],
    };
    const specs = Array.from({ length: 6 }, () => ({ ...spec }));
    const wide = specs.map((_, i) => ({ ...spec, label: i === 4 ? 'Notes' : `C${i}` }));
    const retired = 60;

    const plain = fitColumns(doc, contentWidth(), specs);
    const shared = fitColumnsSharingRoom(doc, wide, retired, 4);
    const usable = contentWidth();
    // Every column gives the retired room's proportional share back, then takes its own part of
    // it: Notes two thirds, the five that remain a fifth each of the last third.
    const scale = (usable - retired) / usable;
    const expected = plain.map((col, i) => col.w * scale + (i === 4 ? 40 : 4));
    expect(shared.map((col) => col.w)).toEqual(expected);

    // The split is the point: Notes has two thirds of the room, each other column a fifth of
    // the last third.
    expect(shared[4].w - plain[4].w * scale).toBeCloseTo((retired * 2) / 3, 6);
    expect(shared[0].w - plain[0].w * scale).toBeCloseTo(retired / 3 / 5, 6);

    // The columns still tile the page: no gap, no overlap, and the table ends on the margin.
    for (let i = 1; i < shared.length; i++) {
      expect(shared[i].x).toBeCloseTo(shared[i - 1].x + shared[i - 1].w, 6);
    }
    expect(shared[shared.length - 1].x + shared[shared.length - 1].w).toBeCloseTo(
      documentPage.width - documentPage.margin,
      6
    );
  });

  it('prints a Line billed in pieces as a count, and totals feet and pieces apart', async () => {
    // Two Lines with their own Prices: one sold by the foot, one by the piece. A Price is one
    // figure read per the Unit its Line bills in, so the suffix follows that Unit (ADR-0008).
    const pdf = await buildSingleQuotePdf(
      quote({
        items: [
          item(0, { quantity: 12, unit: 'lf' }),
          item(1, { quantity: 3, unit: 'qty', product_price_per_lf_cents: 320 }),
        ],
      })
    );
    const page = printedText(pdf).join('\n');
    expect(page).toContain('12 lf');
    expect(page).toContain('3 pcs');
    expect(page).toContain('($5.00/lf)');
    expect(page).toContain('($3.20/pc)');
    // The piece-billed Line is never priced by the foot.
    expect(page).not.toContain('($3.20/lf)');
    // The bar closes the table with both totals, never their sum: 12 lf + 3 pieces is not 15.
    expect(page).toContain('2 item(s)');
    expect(page).toContain('12 lf · 3 pcs');
    expect(page).not.toContain('15 lf');
    expect(page).not.toContain('15 pcs');
  });

  it('states no price line on a Line priced at $0.00, and keeps a priced Line its own', async () => {
    // A good given away prints its name and its figures, never a zero rate: the ($0.00/lf)
    // line is left off the Product cell rather than stated empty, while the Line beside it
    // keeps the price it was sold at. The free Line's own total still answers in the Total
    // Price column — only the per-unit rate under the name is left off.
    const pdf = await buildSingleQuotePdf(
      quote({
        items: [
          item(0, { product_price_per_lf_cents: 0, line_total_cents: 0 }),
          item(1, {
            quantity: 3,
            unit: 'qty',
            product_price_per_lf_cents: 320,
            line_total_cents: 960,
          }),
        ],
        total_cents: 960,
      })
    );
    const page = printedText(pdf).join('\n');
    expect(page).toContain('Product 1');
    expect(page).toContain('Product 2');
    expect(page).not.toContain('($0.00');
    expect(page).toContain('($3.20/pc)');
    // The free Line still bills its row: its $0.00 total stands in the Total Price column,
    // and the bar closes on the priced Line's figure alone.
    expect(page).toContain('$0.00');
    expect(page).toContain('GRAND TOTAL:$9.60');
  });

  it("counts a Component's own quantity in the bar, in the Unit the part bills in", async () => {
    // The bar reads the lines the way the quote's own footer does (shared/quoteFooter): a part
    // is supplied like any other, so its pieces stand beside the Product's feet rather than
    // vanishing from the summary.
    const pdf = await buildSingleQuotePdf(
      quote({
        items: [
          item(0, { quantity: 12, unit: 'lf', line_total_cents: 7_200 }),
          item(1, {
            product_name: 'Brackets',
            component: true,
            in_total: 1,
            unit: 'qty',
            quantity: 6,
            combined_price_per_lf_cents: 250,
            line_total_cents: 1_500,
          }),
        ],
        total_cents: 8_700,
      })
    );
    const page = printedText(pdf).join('\n');

    // The count stays a count of Products: the part rides under the Line above it.
    expect(page).toContain('1 item(s)');
    expect(page).toContain('12 lf · 6 pcs');
  });

  it('prints a Line sold by the pound as a weight, and totals pounds on their own', async () => {
    // A price per lb is written per lb wherever a Price is (ADR-0011), and a weight is added
    // to a weight — never to a length or a count.
    const pdf = await buildSingleQuotePdf(
      quote({
        items: [
          item(0, { quantity: 12, unit: 'lf' }),
          item(1, { quantity: 3, unit: 'qty', product_price_per_lf_cents: 320 }),
          item(2, { quantity: 12.5, unit: 'lbs', product_price_per_lf_cents: 250 }),
        ],
      })
    );
    const page = printedText(pdf).join('\n');
    expect(page).toContain('3 pcs');
    expect(page).toContain('12.5 lbs');
    expect(page).toContain('($2.50/lb)');
    // The pounds Line is never priced by the foot, nor the other way round.
    expect(page).not.toContain('($2.50/lf)');
    expect(page).toContain('12 lf · 3 pcs · 12.5 lbs');
  });

  it('prints a Fixed Price Line with a dash for its quantity and no suffix on its Price', async () => {
    // A Product sold at a flat amount is charged once: there is no quantity to state, and a
    // Price printed bare cannot be mistaken for a rate (ADR-0011).
    const pdf = await buildSingleQuotePdf(
      quote({
        items: [
          item(0, {
            quantity: null,
            unit: null,
            product_price_per_lf_cents: 12_000,
            line_total_cents: 12_000,
          }),
          item(1, { quantity: 12, unit: 'lf' }),
        ],
        total_cents: 19_500,
      })
    );
    const page = printedText(pdf).join('\n');

    expect(page).toContain('($120.00)');
    expect(page).not.toContain('$120.00/');
    // The only dash on the page: both Lines have a Color and neither carries a note, so
    // nothing else prints one — the Quantity cell is where this dash stands.
    expect(page.split('—')).toHaveLength(2);
    // The bar still counts the Line as an item, and totals only the measure the other bills in.
    expect(page).toContain('2 item(s)');
    expect(page).toContain(' 12 lf');
    expect(page).not.toContain('0 lf');
    expect(page).not.toContain('0 pcs');
  });

  it('states the item count alone when every Line is Fixed Price', async () => {
    const pdf = await buildSingleQuotePdf(
      quote({
        items: [
          item(0, {
            quantity: null,
            unit: null,
            product_price_per_lf_cents: 12_000,
            line_total_cents: 12_000,
          }),
        ],
        total_cents: 12_000,
      })
    );
    const page = printedText(pdf).join('\n');

    expect(page).toContain('1 item(s)');
    // Nothing was billed in a measure, so the bar does not trail a separator into nothing.
    expect(page).not.toMatch(/item\(s\)\s*·/);
  });

  it('lines the thumbnails and the swatches up down the table, the text still centred', async () => {
    // Two Lines whose names are different lengths. Each cell is one block of a tile and the
    // text beside it, and a block centred row by row would be as wide as that row's own name —
    // so the shorter row would set its tile further right and the column would step.
    const pdf = await buildSingleQuotePdf(
      quote({
        items: [
          item(0, { product_name: 'Soffit (Solid) Aluminium' }),
          item(1, { product_name: 'Downpipes Aluminium', color_name: 'Sierra Grey' }),
        ],
      })
    );
    const rects = paintedRects(pdf).flat();
    const tilesOf = (tile: { width: number; height: number }) =>
      rects.filter(
        (rect) =>
          rect.stroked &&
          Math.abs(rect.w - tile.width) < 0.01 &&
          Math.abs(rect.h - tile.height) < 0.01
      );

    // One tile per Line, and both tiles on the same left edge — the thumbnail's and the swatch's.
    const thumbnails = tilesOf(documentTable.thumbnail);
    const swatches = tilesOf(documentTable.swatch);
    expect(thumbnails).toHaveLength(2);
    expect(swatches).toHaveLength(2);
    expect(thumbnails[1].x).toBeCloseTo(thumbnails[0].x, 2);
    expect(swatches[1].x).toBeCloseTo(swatches[0].x, 2);

    // The text beside them keeps its centring: both Product names read off one centre line,
    // and both Color names off theirs, whatever their own widths.
    const runs = textRuns(pdf).flat();
    const probe = createDocument();
    const centreOf = (text: string) => {
      const run = runs.find((printed) => printed.text === text);
      expect(run, text).toBeDefined();
      probe.font(run!.family).fontSize(run!.size);
      return run!.x + probe.widthOfString(text) / 2;
    };
    expect(centreOf('Downpipes Aluminium')).toBeCloseTo(centreOf('Soffit (Solid) Aluminium'), 2);
    expect(centreOf('Sierra Grey')).toBeCloseTo(centreOf('Charcoal'), 2);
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

  it('keeps the deposit note and its thank-you one block, under the bar or both on the next page', async () => {
    // The note travels whole: its sentence and the thank-you under it are measured and placed
    // together, so a break either leaves it where the bar ends it — the footer's own gap under
    // the bar — or carries both paragraphs to the next page. The thank-you is never left behind
    // on the page above, and never dropped alone onto the one below.
    const sentence =
      'To pay your invoice, please use the following email address for direct deposit:'.split(' ');
    const thankYou = 'Thank you for your business!'.split(' ');
    const footerNote = footerNoteLayout(createDocument(), WARRANTY_NOTE);
    // Where the footer-note face sets a word's baseline in its line box: the note's runs are
    // read back by baseline, and its box is what the layout places.
    const probe = createDocument();
    probe.font(documentFonts.body).fontSize(documentSizes.footerNote);
    probe.text('To', documentPage.margin, 300, { lineBreak: false });
    const probeRun = textRuns(await finishDocument(probe))[0].find((run) => run.text === 'To');
    expect(probeRun, 'the probe word').toBeDefined();
    const baselineInBox = documentPage.height - 300 - probeRun!.y;
    const topOf = (run: { y: number }) => documentPage.height - run.y - baselineInBox;

    for (const lines of [1, 3, 5, 6, 7, 9, 12, 15, 18]) {
      const pdf = await buildSingleQuotePdf(
        quote({ items: Array.from({ length: lines }, (_, i) => item(i)) })
      );
      const runs = textRuns(pdf);
      const notePage = runs.findIndex((page) => page.some((run) => run.text === 'To'));
      expect(notePage, `${lines} Lines`).toBeGreaterThanOrEqual(0);
      const note = runs[notePage];
      const start = note.findIndex((run) => run.text === 'To');
      // The sentence, the address, then the thank-you: one run after another on that page, in
      // that order — nothing closing the address. A break between them would end this page's
      // run of words.
      expect(note.slice(start, start + sentence.length).map((run) => run.text), `${lines} Lines`).toEqual(
        sentence
      );
      expect(note[start + sentence.length + 1].text, `${lines} Lines`).toBe(thankYou[0]);
      expect(
        note
          .slice(start + sentence.length + 1, start + sentence.length + 1 + thankYou.length)
          .map((run) => run.text),
        `${lines} Lines`
      ).toEqual(thankYou);

      // It belongs directly under the table: the bar's page while it fits there — the footer's
      // own gap below the bar — and the page after it when the bar leaves it no room.
      const barPage = runs.findIndex((page) => page.some((run) => run.text === 'GRAND TOTAL'));
      expect(notePage, `${lines} Lines`).toBeGreaterThanOrEqual(barPage);
      expect(notePage, `${lines} Lines`).toBeLessThanOrEqual(barPage + 1);
      const noteTop = topOf(note[start]);
      if (notePage === barPage) {
        // The bar's own box, read from the page — the lowest full-width rectangle painted on
        // it — sets where the note starts.
        const barBottom = Math.max(
          ...paintedRects(pdf)[barPage]
            .filter((rect) => Math.abs(rect.w - contentWidth()) < 0.01)
            .map((rect) => rect.y + rect.h)
        );
        expect(noteTop, `${lines} Lines`).toBeCloseTo(barBottom + documentPage.footer.noteGap, 1);
      } else {
        // Carried over: it opens the page under the header every page carries.
        expect(noteTop, `${lines} Lines`).toBeCloseTo(documentContentTop, 1);
      }
      // Its first line keeps the warranty note's own band free, whichever page it lands on.
      expect(noteTop, `${lines} Lines`).toBeLessThan(footerNote.top);
    }
  });

  it('sends the signatures to their own page rather than over a note that fits under the bar', async () => {
    // The two parts of the closing block judge their pages apart: the note stays where the
    // table ends it, and when it takes the room the signatures keep at the foot of that page,
    // the signatures take the next one — never the note's place.
    const pdf = await buildSingleQuotePdf(
      quote({ items: Array.from({ length: 6 }, (_, i) => item(i)) })
    );
    // A note is set word by word, so its words are the runs to read it back from.
    const pages = textRuns(pdf).map((runs) => runs.map((run) => run.text).join(' '));
    const bar = pages.findIndex((page) => page.includes('GRAND TOTAL'));
    expect(bar, 'the bar').toBe(0);
    // The note under the bar, on the table's own page.
    expect(pages[bar]).toContain('To pay your invoice');
    expect(pages[bar]).toContain('Thank you for your business!');
    // The signatures on the next one, at its foot above the warranty note, with nothing of the
    // note there to crowd them.
    expect(pages[bar + 1]).toContain('SIGNATURES:');
    expect(pages[bar + 1]).not.toContain('To pay your invoice');
    expect(pages[bar + 1]).toContain(WARRANTY_NOTE.link.text);

    // And while both fit, they stay on the one page, the signatures under the note.
    const short = await buildSingleQuotePdf(
      quote({ items: Array.from({ length: 3 }, (_, i) => item(i)) })
    );
    const runs = textRuns(short)[0];
    const note = runs.find((run) => run.text === 'To');
    const heading = runs.find((run) => run.text === 'SIGNATURES:');
    expect(note, 'the note').toBeDefined();
    expect(heading, 'the heading').toBeDefined();
    expect(heading!.y).toBeLessThan(note!.y);
    expect(pageCount(short)).toBe(1);
  });

  it('opens the closing block with the deposit note, its thank-you a paragraph lower', async () => {
    // The deposit note in the footer note's own face and inks, word by word: the sentence
    // muted, the address green and linked, and nothing after it — the note ends on the link,
    // with the thank-you under it, a paragraph of its own rather than run on from its line.
    const deposit = {
      text: 'To pay your invoice, please use the following email address for direct deposit: ',
      link: { text: 'adel@adelcohomeservices.com', url: 'mailto:adel@adelcohomeservices.com' },
      closing: 'Thank you for your business!',
    };
    const pdf = await buildSingleQuotePdf(quote());
    const runs = textRuns(pdf).flat();
    const at = (text: string) => runs.find((run) => run.text === text);
    const sentence = deposit.text.trim().split(' ');
    const start = runs.findIndex((_, from) =>
      sentence.every((word, i) => runs[from + i]?.text === word)
    );
    expect(start, 'the deposit note, word for word').toBeGreaterThanOrEqual(0);
    for (const run of runs.slice(start, start + sentence.length)) {
      expect(run.size).toBe(documentSizes.footerNote);
      expect(run.ink).toBe(documentColours.textMuted.toUpperCase());
    }

    const email = runs[start + sentence.length];
    expect(email.text).toBe(deposit.link.text);
    expect(email.ink).toBe(documentColours.brandGreen.toUpperCase());
    expect(email.size).toBe(documentSizes.footerNote);
    expect(pdf.toString('latin1')).toContain(deposit.link.url);

    // The address ends its line: no full stop is printed after it, and the thank-you is set on
    // the line under it, from the left margin, one line advance plus one paragraph gap down —
    // the note's own measurement, not a number the builder picked.
    const layout = noteLayout(createDocument(), deposit, 0);
    expect(layout.closingLines).toEqual([deposit.closing]);
    const thankYou = deposit.closing.split(' ');
    const printedThankYou = runs.slice(
      start + sentence.length + 1,
      start + sentence.length + 1 + thankYou.length
    );
    expect(printedThankYou.map((run) => run.text)).toEqual(thankYou);
    expect(printedThankYou[0].x).toBeCloseTo(documentPage.margin, 2);
    // `run.y` is measured from the page's bottom edge, so the thank-you sits under the address.
    for (const run of printedThankYou) {
      expect(run.size).toBe(documentSizes.footerNote);
      expect(run.ink).toBe(documentColours.textMuted.toUpperCase());
      expect(run.y).toBeCloseTo(printedThankYou[0].y, 2);
      expect(run.y).toBeLessThan(email.y);
    }
    expect(printedThankYou[0].y).toBeCloseTo(
      email.y - (layout.lineStep + documentNote.paragraphGap),
      2
    );

    // Then the heading, and under the two rules one label each.
    const heading = at('SIGNATURES:');
    expect(heading).toBeDefined();
    // The metadata card carries the same two words higher up the page; the signature block's
    // are the pair under the heading.
    const labels = runs.filter(
      (run) => (run.text === 'CUSTOMER' || run.text === 'SELLER') && run.y < heading!.y
    );
    expect(labels.map((run) => run.text)).toEqual(['CUSTOMER', 'SELLER']);
    expect(at('GRAND TOTAL')!.y).toBeGreaterThan(email!.y);
    expect(email!.y).toBeGreaterThan(printedThankYou[0].y);
    expect(printedThankYou[0].y).toBeGreaterThan(heading!.y);
    for (const label of labels) expect(heading!.y).toBeGreaterThan(label.y);

    // The block is anchored from the foot of the page, not from the note it follows: the note
    // under the labels closes it, and the block's own air stands between that note's last line
    // and the warranty note's first — a step wider than the gap the thank-you keeps above its
    // sentence. A probe prints one label at a known line top, so where the eyebrow face sets
    // its baseline in its box is measured rather than assumed, and the boxes can be compared.
    const probe = createDocument();
    const footer = footerNoteLayout(probe, WARRANTY_NOTE);
    probe.font(documentFonts.bodySemibold).fontSize(documentSizes.eyebrow);
    const labelH = probe.heightOfString('M', { lineBreak: false });
    probe.font(documentFonts.body).fontSize(documentSizes.footerNote);
    const noteH = probe.heightOfString(SIGNATURE_NOTE, { width: contentWidth() });
    probe.font(documentFonts.bodySemibold).fontSize(documentSizes.eyebrow);
    probe.text('CUSTOMER', documentPage.margin, 300, { lineBreak: false });
    const probeRun = textRuns(await finishDocument(probe))[0].find(
      (run) => run.text === 'CUSTOMER'
    );
    expect(probeRun, 'the probe label').toBeDefined();
    const baselineInBox = documentPage.height - 300 - probeRun!.y;

    expect(SIGNATURES_FOOT_GAP).toBeGreaterThan(documentNote.paragraphGap);
    const labelsTop =
      footer.top - SIGNATURES_FOOT_GAP - noteH - SIGNATURE_NOTE_GAP - labelH;
    for (const label of labels) {
      expect(label.y).toBeCloseTo(documentPage.height - labelsTop - baselineInBox, 2);
    }

    // What the two rules are for, stated under them: a starred line naming the figure a
    // signature is required over, in the sans the app ships and the muted ink of the notes
    // above it, read in print order from its first word to its last. The note's own band is
    // where it sits in the runs' coordinates: it opens where the labels close and ends on the
    // air the block keeps above the warranty note. The band also holds the QR code's message
    // on the right, so the two are parted by the code's left edge — the note runs from the
    // left margin, the message stays inside the code's own column.
    const noteFoot = documentPage.height - (footer.top - SIGNATURES_FOOT_GAP);
    const qrX = documentPage.margin + contentWidth() - QR_CODE_SIZE;
    const byPrintOrder = (a: TextRun, b: TextRun) => b.y - a.y || a.x - b.x;
    const noteRuns = runs
      .filter((run) => run.y < labels[0].y && run.y >= noteFoot && run.x < qrX)
      .sort(byPrintOrder);
    // The message may wrap past the note's own foot into the air above the warranty note, so
    // its band reaches down to the warranty note's top — whose own runs sit below that line
    // and stay out — while the code's column holds nothing else this low on the page.
    const captionRuns = runs
      .filter(
        (run) =>
          run.x >= qrX && run.y < labels[0].y && run.y >= documentPage.height - footer.top
      )
      .sort(byPrintOrder);
    expect(noteRuns.length, 'the signature note').toBeGreaterThan(0);
    expect(noteRuns.map((run) => run.text).join(' ').replace(/\s+/g, ' ').trim()).toBe(
      SIGNATURE_NOTE
    );
    expect(noteRuns[0].x).toBeCloseTo(documentPage.margin, 2);
    for (const run of noteRuns) {
      expect(run.size).toBe(documentSizes.footerNote);
      expect(run.ink).toBe(documentColours.textMuted.toUpperCase());
      expect(run.family).toBe(documentFonts.body);
    }

    // The QR code's message: the words the code cannot carry itself, set in the small-print
    // size under the code, wrapped and justified to exactly the code's width, in the same
    // muted ink as the notes. It reads in print order like every other word on the page.
    expect(captionRuns.length, 'the QR code message').toBeGreaterThan(0);
    expect(captionRuns.map((run) => run.text).join(' ').replace(/\s+/g, ' ').trim()).toBe(
      QR_CAPTION
    );
    for (const run of captionRuns) {
      expect(run.size).toBe(documentSizes.qrCaption);
      expect(run.ink).toBe(documentColours.textMuted.toUpperCase());
      expect(run.family).toBe(documentFonts.body);
      expect(run.x).toBeGreaterThanOrEqual(qrX - 0.5);
      expect(run.x).toBeLessThan(qrX + QR_CODE_SIZE);
    }
    // The column is one code wide, so the message wraps onto several lines rather than
    // running off as a single strip.
    expect(new Set(captionRuns.map((run) => run.y)).size).toBeGreaterThan(1);
    // It opens below the code's bottom edge — the edge is QR_CODE_SIZE under the heading's
    // line box, which the probe measured — not beside the code.
    expect(Math.max(...captionRuns.map((run) => run.y))).toBeLessThan(
      heading!.y + baselineInBox - QR_CODE_SIZE
    );

    // Justified, not centred, and balanced rather than greedy: every line opens on the
    // column's left edge (centred lines would start further in), every multi-word line but the
    // last is stretched flush with the right edge, and the last line is never stretched. Word
    // widths come from a probe at the caption's own face and size, never from an assumption.
    const captionProbe = createDocument();
    captionProbe.font(documentFonts.body).fontSize(documentSizes.qrCaption);
    const captionLines = [...new Set(captionRuns.map((run) => run.y))]
      .sort((a, b) => b - a)
      .map((y) => captionRuns.filter((run) => run.y === y).sort((a, b) => a.x - b.x));
    const rightEdge = (line: TextRun[]) => {
      const last = line[line.length - 1];
      return last.x + captionProbe.widthOfString(last.text);
    };
    for (const line of captionLines) {
      expect(line[0].x).toBeCloseTo(qrX, 1);
    }
    for (const line of captionLines.slice(0, -1).filter((l) => l.length > 1)) {
      expect(rightEdge(line)).toBeCloseTo(qrX + QR_CODE_SIZE, 1);
    }
    expect(rightEdge(captionLines[captionLines.length - 1])).toBeLessThan(
      qrX + QR_CODE_SIZE - 1
    );
    // No line gapes: every gap between neighbouring words stays within ~3x the natural space,
    // so no line of few words looks stretched. The caption's size is chosen for this — at 7pt
    // the same message broke into four uneven lines and its shortest stretched to 6x natural.
    const naturalSpace = captionProbe.widthOfString(' ');
    for (const line of captionLines) {
      for (let i = 1; i < line.length; i++) {
        const gap = line[i].x - (line[i - 1].x + captionProbe.widthOfString(line[i - 1].text));
        expect(gap).toBeLessThanOrEqual(naturalSpace * 3.2);
      }
    }
    // It opens on the star, names the figure as the document spells money, and stops there:
    // the line ends on the figure, with no full stop after it.
    expect(SIGNATURE_NOTE).toBe('* Signature is required for any sale over $3,000.00');
    // Set in italic, which the document draws as a lean — no italic cut ships with it, so the
    // block carries a shear, and nothing else on the page does.
    expect(textShears(pdf).flat()).toEqual([-0.25]);
  });

  it('draws a Product’s Components as one block beneath it, charging only the parts In Total', async () => {
    const pdf = await buildSingleQuotePdf(
      quote({
        items: [
          item(0, { product_name: 'Fascia', line_total_cents: 5_000 }),
          item(1, {
            product_name: 'Brackets',
            component: true,
            in_total: 0,
            line_total_cents: 1_250,
          }),
          // The same amount as the Product above, so the two figures' right edges can be
          // compared digit for digit rather than estimated.
          item(2, { product_name: 'End Caps', component: true, in_total: 1, line_total_cents: 5_000 }),
        ],
        total_cents: 10_000,
      })
    );
    const page = printedText(pdf).join('\n');
    const runs = textRuns(pdf).flat();

    // Both parts print, whichever their billing state: a part supplied is a part supplied.
    expect(page).toContain('Brackets');
    expect(page).toContain('End Caps');

    // Neither is numbered: a Component is a line inside its Product's block, not a Line of its
    // own, so the number column holds the Product's own `1` and nothing beneath it. (The
    // column prints in the muted ink; a figure in a money column is a different run.)
    expect(
      runs
        .filter(
          (run) =>
            run.ink === documentColours.textMuted.toUpperCase() && /^\d+(\.\d+)?$/.test(run.text)
        )
        .map((run) => run.text)
    ).toEqual(['1']);
    expect(page).not.toContain('1.1');

    // The billing state is what the money shows: the part In Total keeps its amount, the one
    // that came inside its Product's price says so in a word and prints no figure at all.
    expect(page).toContain('$50.00');
    expect(page).toContain('incl.');
    expect(page).not.toContain('$12.50');
    const incl = runs.find((run) => run.text === 'incl.');
    expect(incl?.ink).toBe(documentColours.textMuted.toUpperCase());
    // No muted `$0.00` stands where a part's charge would be: a part that came inside its
    // Product's price prints a word, never a zero.
    expect(runs.filter((run) => run.text === '0.00' && run.ink === documentColours.textMuted)).toEqual(
      []
    );

    // The part In Total ends on the Product's own right edge, digit for digit. It is set half a
    // point smaller than the row above it, so the two figures meet on the right and not on the
    // left — the size is what tells a part's amount from a Line's.
    const sameSum = runs.filter((run) => run.text === '50.00');
    expect(sameSum).toHaveLength(2);
    expect(sameSum.map((run) => run.size)).toEqual([
      documentSizes.money,
      documentSizes.componentLineMoney,
    ]);
    const probe = createDocument();
    const rightOf = (run: (typeof runs)[number]) => {
      probe.font(run.family).fontSize(run.size);
      return run.x + probe.widthOfString(run.text);
    };
    expect(rightOf(sameSum[1])).toBeCloseTo(rightOf(sameSum[0]), 2);

    // The quantity steps down with it: the two parts' counts under the Product's own.
    const quantities = runs.filter((run) => run.text === '12.5 lf');
    expect(quantities.map((run) => run.size)).toEqual([
      documentSizes.money,
      documentSizes.componentLineMoney,
      documentSizes.componentLineMoney,
    ]);

    // The block itself: one field across the table's width, the brand rule down its left edge,
    // and both parts inside one height — 39pt where their two rows took 112.
    const blockHeight = componentBlockHeight(2);
    expect(blockHeight).toBe(39);
    const fields = paintedRects(pdf)[0].filter(
      (rect) => Math.abs(rect.w - contentWidth()) < 0.01 && Math.abs(rect.h - blockHeight) < 0.01
    );
    expect(fields).toHaveLength(1);
    const accent = paintedRects(pdf)[0].filter(
      (rect) =>
        Math.abs(rect.w - documentComponentBlock.accentWidth) < 0.01 &&
        Math.abs(rect.h - blockHeight) < 0.01
    );
    expect(accent).toHaveLength(1);
    expect(accent[0].x).toBeCloseTo(documentPage.margin, 2);
    expect(rectFills(pdf)[0]).toContain(documentColours.componentTint.toUpperCase());

    // One line per part, one row height apart.
    const names = runs.filter((run) => run.text === 'Brackets' || run.text === 'End Caps');
    expect(names).toHaveLength(2);
    expect(Math.abs(names[0].y - names[1].y)).toBeCloseTo(documentComponentBlock.rowHeight, 2);

    // Each part's Color is the block's own square, on the swatch's left edge above it, with the
    // colour's name beside it at the block's text size — not the swatch's own size.
    const swatch = paintedRects(pdf)[0].filter(
      (rect) =>
        rect.stroked &&
        Math.abs(rect.w - documentTable.swatch.width) < 0.01 &&
        Math.abs(rect.h - documentTable.swatch.height) < 0.01
    );
    expect(swatch).toHaveLength(1);
    const squares = paintedRects(pdf)[0].filter(
      (rect) =>
        rect.stroked &&
        Math.abs(rect.w - documentComponentBlock.swatchSize) < 0.01 &&
        Math.abs(rect.h - documentComponentBlock.swatchSize) < 0.01
    );
    expect(squares).toHaveLength(2);
    for (const square of squares) expect(square.x).toBeCloseTo(swatch[0].x, 2);
    const colours = runs.filter((run) => run.text === 'Charcoal');
    expect(colours.map((run) => run.size)).toEqual([
      documentSizes.quoteLineName,
      documentSizes.quoteLineDetail,
      documentSizes.quoteLineDetail,
    ]);
    // The name reads off the square's right edge, both on the line's own centre.
    for (const [index, box] of squares.entries()) {
      expect(colours[index + 1].x).toBeGreaterThan(box.x + box.w);
    }

    // The bar counts Products, and its Grand Total is the quote's own: parts never inflate it.
    expect(page).toContain('1 item(s)');
    expect(page).toContain('GRAND TOTAL:$100.00');
  });

  it('breaks a block of Components across pages rather than off the paper', async () => {
    // Fifty Components is what one Product may declare, and the block they make is taller than
    // any page: it breaks the way the table does — whole lines, and nothing of it under the
    // margin.
    for (const components of [38, 50]) {
      const pdf = await buildSingleQuotePdf(
        quote({ items: productWithComponents(components), total_cents: 7500 })
      );

      expect(runsBelow(pdf, documentPage.margin), `${components} Components`).toEqual([]);
      for (const rect of paintedRects(pdf).flat()) {
        expect(rect.y + rect.h, `${components} Components`).toBeLessThanOrEqual(
          documentPage.height - documentPage.margin
        );
      }

      // The Product and the first Component of its block share a page, however long it runs.
      const pages = printedText(pdf);
      const productPage = pages.findIndex((page) => page.includes('Eavestrough'));
      expect(pages[productPage], `${components} Components`).toContain('Part 01');
    }
  });

  // The sweep below builds 98 PDFs and reads each one back — over two seconds of CPU on its own,
  // and several times that when the suite's other files run alongside it — so it carries its own
  // timeout rather than the default five seconds, which any concurrent load can push it past.
  it('keeps a block of two Components whole rather than split for the bar', async () => {
    // The parts of one Product are one piece, however little room is left under its row: a block
    // that fits a page is never broken so the totals bar can close beside its last line. The page
    // is filled to a different depth by each count, and the row above the block is made taller by
    // each note, so the sweep reaches the few points where only one of the two lines would fit
    // beside the bar — and the two parts still never land on different pages.
    const notes = [
      null,
      'Sealed twice.',
      'Measured on site with the owner present.',
      'Measured on site with the owner present, corners braced.',
      'Measured on site with the owner present, corners braced, downspout relocated.',
      'Measured on site with the owner present, corners braced, downspout relocated and the whole run sealed twice.',
      'Measured on site with the owner present, corners braced, downspout relocated, the whole run sealed twice and every joint checked again before the crew left.',
    ];
    for (let products = 1; products <= 14; products += 1) {
      for (const note of notes) {
        const items = [
          ...Array.from({ length: products }, (_, index) => item(index)),
          item(products, { product_name: 'Host Product', note }),
          item(products + 1, { product_name: 'Part 01', component: true, in_total: 0 }),
          item(products + 2, { product_name: 'Part 02', component: true, in_total: 0 }),
        ];
        const pdf = await buildSingleQuotePdf(quote({ items, total_cents: 75_000 }));
        const pages = printedText(pdf);
        const first = pages.findIndex((page) => page.includes('Part 01'));
        const second = pages.findIndex((page) => page.includes('Part 02'));
        const where = `${products} products, note ${JSON.stringify(note)}`;
        expect(first, where).toBeGreaterThanOrEqual(0);
        expect(second, where).toBe(first);
      }
    }
  }, 20_000);

  it('reopens a broken block’s tint and accent at every seam, whole lines only', async () => {
    // The block continues under the head of each page it reaches: the tint and the accent close
    // and reopen, one field and one rule per segment, each holding whole lines and nothing else.
    // A segment is `padY` above and below and a whole number of lines between, so the heights
    // add up to the Components the Product declared.
    const parts = 50;
    const pdf = await buildSingleQuotePdf(
      quote({ items: productWithComponents(parts), total_cents: 7500 })
    );

    const { padY, rowHeight, accentWidth } = documentComponentBlock;
    /** How many whole lines a rectangle of this height holds — or null if it holds a cut one. */
    const linesIn = (height: number): number | null => {
      const lines = (height - padY * 2) / rowHeight;
      return lines >= 1 && Math.abs(lines - Math.round(lines)) < 0.01 ? Math.round(lines) : null;
    };

    const rectsByPage = paintedRects(pdf);
    const segmentsByPage = rectsByPage.map((pageRects) =>
      pageRects
        .filter((rect) => Math.abs(rect.w - contentWidth()) < 0.01)
        .map((rect) => ({ ...rect, lines: linesIn(rect.h) }))
        .filter((rect): rect is typeof rect & { lines: number } => rect.lines !== null)
    );
    const segments = segmentsByPage.flat();
    expect(segments.length).toBeGreaterThan(1);
    expect(segments.reduce((sum, segment) => sum + segment.lines, 0)).toBe(parts);

    // One brand rule down each segment's left edge, exactly as tall as the field it stands on.
    const accents = rectsByPage
      .flat()
      .filter(
        (rect) =>
          Math.abs(rect.w - accentWidth) < 0.01 && Math.abs(rect.x - documentPage.margin) < 0.01
      );
    expect(accents.map((accent) => accent.h)).toEqual(segments.map((segment) => segment.h));

    // The block ends on its last segment's bottom, and the bar opens exactly there.
    const lastPage = segmentsByPage.reduce((last, page, index) => (page.length > 0 ? index : last), 0);
    const lastSegment = segmentsByPage[lastPage].at(-1)!;
    const bar = rectsByPage[lastPage].find(
      (rect) =>
        Math.abs(rect.w - contentWidth()) < 0.01 &&
        Math.abs(rect.h - documentTotalsBar.height) < 0.01
    );
    expect(bar, 'the totals bar under the block').toBeDefined();
    expect(bar!.y).toBeCloseTo(lastSegment.y + lastSegment.h, 2);
  });

  it('keeps a Product’s Components on the page its Product prints on', async () => {
    // Ten Products, each with two parts: the blocks push the table past one page, and no part
    // may be stranded above the Product it belongs to.
    const items: ExportQuotePayload['items'] = [];
    for (let line = 0; line < 10; line++) {
      const name = String.fromCharCode(65 + line);
      items.push(item(line * 3, { product_name: `Product ${name}` }));
      items.push(item(line * 3 + 1, { product_name: `Part ${name}.1`, component: true, in_total: 0 }));
      items.push(item(line * 3 + 2, { product_name: `Part ${name}.2`, component: true, in_total: 0 }));
    }
    const pdf = await buildSingleQuotePdf(quote({ items, total_cents: 75_000 }));

    const pages = printedText(pdf);
    expect(pages.length).toBeGreaterThan(1);
    pages.forEach((text, index) => {
      for (let line = 0; line < 10; line++) {
        const name = String.fromCharCode(65 + line);
        if (!text.includes(`Product ${name}`)) continue;
        expect(text, `page ${index + 1} holding Product ${name}`).toContain(`Part ${name}.1`);
        expect(text, `page ${index + 1} holding Product ${name}`).toContain(`Part ${name}.2`);
      }
    });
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

describe("the colour surcharge on a Line", () => {
  it('prints beside the Color when the issued row carries one, and prints nothing when it does not', async () => {
    // A quote issued before Colors stopped carrying money keeps the surcharge it was sold
    // with, so history still reads correctly... (ADR-0007)
    const legacy = await buildSingleQuotePdf(quote());
    expect(printedText(legacy).join('\n')).toContain('(+$1.00)');

    // ...and a Line written since carries none, so there is no figure to print — not even
    // the zero the column holds.
    const current = await buildSingleQuotePdf(
      quote({
        items: [
          item(0, {
            color_price_per_lf_cents: 0,
            combined_price_per_lf_cents: 500,
            line_total_cents: 6_250,
          }),
        ],
        total_cents: 6_250,
      })
    );
    expect(printedText(current).join('\n')).not.toContain('(+');
  });
});

describe('a Line whose Product offers no Colors (ADR-0009)', () => {
  it('prints a dash where the Color would be, and paints no swatch', async () => {
    const pdf = await buildSingleQuotePdf(
      quote({ items: [item(0, { color_name: '', color_hex: '' })] })
    );

    expect(textRuns(pdf)[0].some((run) => run.text.trim() === '—')).toBe(true);

    const swatches = paintedRects(pdf)[0].filter(
      (rect) =>
        Math.abs(rect.w - documentTable.swatch.width) < 0.01 &&
        Math.abs(rect.h - documentTable.swatch.height) < 0.01
    );
    expect(swatches).toEqual([]);
  });
});

// The quote's two tile columns reserve both cell insets, as the Products and Colors catalogs do:
// the fitter is told exactly the room the shared geometry then spends, so the widest name it
// measured still fits the box that draws it. Told one inset less, the box came out narrower than
// the name it was holding.
describe('the tile columns', () => {
  /**
   * The box the shared geometry gives a name, in a column fitted to exactly one name — the
   * tightest page there is, with nothing left over to widen the column past its content.
   */
  function boxFor(
    text: string,
    font: string,
    size: number,
    padX: number,
    minW: number,
    tile: { width: number; gap: number }
  ): { textW: number; measured: number } {
    const doc = createDocument();
    const cell = { text, font, size };
    doc.font(font).fontSize(size);
    const measured = doc.widthOfString(text);
    const [column] = fitColumns(doc, padX + Math.max(minW, measured), [
      {
        label: 'Name',
        align: 'center',
        minW,
        padX,
        headerFont: documentFonts.bodySemibold,
        headerSize: documentSizes.tableHeadLabel,
        cells: [cell],
      },
    ]);
    const box = centredTileColumn(doc, column, documentInsets.cellDense, tile, [[cell]]);
    return { textW: box.textW, measured };
  }

  it('leave the widest Product name the room it was measured in', () => {
    const { textW, measured } = boxFor(
      'Galvanized Standing Seam Fascia Panel',
      documentFonts.bodyBold,
      documentSizes.quoteLineName,
      THUMBNAIL_PAD,
      130,
      documentTable.thumbnail
    );
    expect(textW).toBeGreaterThanOrEqual(measured);
  });

  it('leave the widest Color name the room it was measured in', () => {
    const { textW, measured } = boxFor(
      'Weathered Charcoal Bronze',
      documentFonts.body,
      documentSizes.quoteLineName,
      SWATCH_PAD,
      60,
      documentTable.swatch
    );
    expect(textW).toBeGreaterThanOrEqual(measured);
  });

  it('draw the widest names on one line, never wrapped in the box', async () => {
    const productName = 'Standing Seam Fascia Panel';
    const colorName = 'Weathered Bronze';
    const pdf = await buildSingleQuotePdf(
      quote({ items: [item(0, { product_name: productName, color_name: colorName })] })
    );
    const drawn = textRuns(pdf).flat().map((run) => run.text);
    expect(drawn).toContain(productName);
    expect(drawn).toContain(colorName);
  });
});

describe('a draft exported as an Empty invoice', () => {
  /**
   * Where the Total Price column opens, read from the page: the head band draws a divider on
   * every column's edge, so the last data column opens on the second one from the table's right
   * edge.
   */
  function totalPriceColumnEdge(pdf: Buffer): number {
    const band = paintedRects(pdf)[0].find(
      (rect) => rect.h === documentTable.headHeight && rect.w === contentWidth()
    );
    expect(band, 'the head band').toBeDefined();
    const edges = strokePaths(pdf)[0]
      .filter((path) => path.length === 2 && Math.abs(path[0][0] - path[1][0]) < 0.01)
      .filter(
        (path) =>
          Math.abs(path[0][1] - band!.y) < 0.01 &&
          Math.abs(path[1][1] - (band!.y + band!.h)) < 0.01
      )
      .map((path) => path[0][0])
      .sort((a, b) => a - b);
    // The table's left edge, the five dividers between its six columns, and its right edge.
    expect(edges).toHaveLength(7);
    return edges[5];
  }

  /** The colons that close the bar's block, one per line it prints. */
  function barColons(pdf: Buffer): TextRun[] {
    const runs = textRuns(pdf).flat();
    const label = runs.findIndex((run) => run.text === 'GRAND TOTAL');
    expect(label, 'the bar').toBeGreaterThan(-1);
    return runs
      .slice(label + 1)
      .filter((run) => run.text === ':')
      .slice(0, 2);
  }

  /** Where a run's own text ends, measured in the face and size the run was drawn in. */
  function rightEdge(run: TextRun): number {
    const probe = createDocument();
    probe.font(run.family).fontSize(run.size);
    return run.x + probe.widthOfString(run.text);
  }

  it('keeps its three columns and fills them empty', async () => {
    const pdf = await buildSingleQuotePdf(
      quote({
        empty_invoice: true,
        items: [item(0, { quantity: null, note: 'North elevation', line_total_cents: 7500 })],
      })
    );
    const page = printedText(pdf).join('\n');

    // The document is the one it always was, column for column: only the cells the quote does
    // not fill are empty — the quantity, the note, the Line's total and the Grand Total.
    expect(page).toContain('Quantity');
    expect(page).toContain('Notes');
    expect(page).toContain('Product 1');
    expect(page).toContain('Charcoal');
    expect(page).not.toContain('12.5 lf');
    expect(page).not.toContain('North elevation');
    expect(page).not.toContain('75.00');
    // The header prints no identifier under its title either: no quote number on an Empty
    // invoice.
    expect(page).not.toContain('2026-0001');
  });

  it('states its bar’s labels and leaves their amounts out, with every other figure as it was', async () => {
    const pdf = await buildSingleQuotePdf(
      quote({ empty_invoice: true, senior_discount_pct: 20 })
    );
    const runs = textRuns(pdf).flat();
    const label = runs.findIndex((run) => run.text === 'GRAND TOTAL');

    expect(label).toBeGreaterThan(-1);
    // The colon closes the block: no currency symbol follows it, and no digit after that.
    expect(runs[label + 1].text).toBe(':');
    expect(runs.slice(label + 1).some((run) => run.text === '$')).toBe(false);
    // The Senior Discount's line keeps its label too, and no amount beneath it.
    expect(runs.some((run) => run.text === '(-20%)')).toBe(true);
    expect(printedText(pdf).join('\n')).not.toContain('60.00');
    // The per-Unit Price beside the product's name is not one of the three columns, so it
    // prints as it always did.
    expect(printedText(pdf).join('\n')).toContain('$5.00');
  });

  it('ends its block where the Total Price column opens, instead of reaching into it', async () => {
    const blank = await buildSingleQuotePdf(
      quote({ empty_invoice: true, senior_discount_pct: 20 })
    );
    const columnEdge = totalPriceColumnEdge(blank);

    // Nothing is billed, so the labels take the room the figures would have had: both lines,
    // the Grand Total and the Senior Discount beneath it, close on the edge that column opens
    // on, and neither reaches inside it.
    const colons = barColons(blank);
    expect(colons).toHaveLength(2);
    for (const colon of colons) expect(rightEdge(colon)).toBeCloseTo(columnEdge, 1);

    // The quote that bills still ends its block on the figures' own right edge, inside the
    // column of amounts it adds up — which is the edge the empty one had to leave.
    const priced = await buildSingleQuotePdf(quote({ senior_discount_pct: 20 }));
    for (const colon of barColons(priced)) {
      expect(rightEdge(colon)).toBeGreaterThan(columnEdge);
    }
  });

  it('is the quote it always was when the switch is off', async () => {
    const page = printedText(
      await buildSingleQuotePdf(quote({ items: [item(0, { note: 'North elevation' })] }))
    ).join('\n');
    expect(page).toContain('12.5 lf');
    expect(page).toContain('North elevation');
    expect(page).toContain('75.00');
  });
});
