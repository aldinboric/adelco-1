// What a Service Quote's document says, read back from the pages it printed on.
//
// The assertions are on the words and the figures the customer reads, recovered from the
// produced bytes through `testPdfText.ts`, so a restyle cannot make them pass or fail. Every
// expected figure is worked out by hand from the payload the quote was built with.

import { describe, expect, it } from 'vitest';
import {
  buildServiceQuotePdf,
  type ExportServiceQuoteItem,
  type ExportServiceQuotePayload,
} from './pdfServiceQuote.ts';
import {
  contentWidth,
  documentColours,
  documentComponentBlock,
  documentFonts,
  documentInsets,
  documentNestedLevels,
  documentPage,
  documentSizes,
  documentTable,
  documentTotalsBar,
  nestedRowHeight,
} from '../shared/documentStyle.ts';
import { createDocument } from './pdfDocument.ts';
import { pageCount, paintedRects, printedText, runsBelow, textRuns } from './testPdfText.ts';

/** One Service Line, as the archive holds one: a Service, its Type, and its amount. */
function serviceLine(over: Partial<ExportServiceQuoteItem> = {}): ExportServiceQuoteItem {
  return {
    product_name: 'Wall Washing',
    product_image_path: null,
    service_type: 'inclusive',
    unit: 'ea',
    service_price_cents: 25_000,
    service_range: null,
    quantity: 1,
    note: null,
    line_total_cents: 25_000,
    depth: 0,
    in_total: 1,
    ...over,
  };
}

function quote(over: Partial<ExportServiceQuotePayload> = {}): ExportServiceQuotePayload {
  return {
    quote_number: '2026-0007',
    quote_date: '2026-12-16',
    customer_name: 'Maple Ridge Contracting',
    seller_name: 'Aldin Basic',
    total_cents: 25_000,
    items: [serviceLine()],
    ...over,
  };
}

/** A good the work uses, drawn beneath its Service: twelve feet of fascia, say. */
function good(over: Partial<ExportServiceQuoteItem> = {}): ExportServiceQuoteItem {
  return {
    product_name: 'Fascia',
    product_image_path: null,
    service_type: null,
    unit: 'lf',
    service_price_cents: null,
    service_range: null,
    quantity: 12,
    note: null,
    // Twelve feet at $5.00 a foot, by hand.
    line_total_cents: 6_000,
    depth: 1,
    in_total: 0,
    material_type: 'Aluminum',
    width_in: 5,
    gauge: '26',
    length_ft: 10,
    color_name: 'Charcoal',
    color_hex: '#36414C',
    ...over,
  };
}

/** Everything the document printed, page by page, as one reader would read it. */
async function pageText(payload: ExportServiceQuotePayload): Promise<string> {
  return printedText(await buildServiceQuotePdf(payload)).join('\n');
}

/**
 * One Service with `pieces` goods drawn beneath it, each named for the place it prints in — so a
 * block that breaks can be followed down the pages it reaches.
 */
function serviceWithGoods(
  pieces: number,
  nameOf: (index: number) => string = (index) => `Fascia ${String(index + 1).padStart(3, '0')}`
): ExportServiceQuoteItem[] {
  return [
    serviceLine({ product_name: 'Fascia Install' }),
    ...Array.from({ length: pieces }, (_, index) => good({ product_name: nameOf(index) })),
  ];
}

describe('a Service Quote’s document', () => {
  it('heads its table with the six columns a Service Line answers to', async () => {
    const page = await pageText(quote());

    // The row number, the Service, the amount, the count, the note and the total — no Type
    // column: a Service's Type prints under its name in the Service column.
    expect(page).toMatch(/#ServicePriceQuantityNotesTotal\s*Price/);
    expect(page).not.toContain('Type');
    // And not the Product Quote's columns: this table names no Product and sells no Color.
    expect(page).not.toContain('Product');
    expect(page).not.toContain('Color');
  });

  it('states the Service, its Type, the amount it bills and the count it was sold in', async () => {
    const page = await pageText(quote());

    expect(page).toContain('Wall Washing');
    expect(page).toContain('All-inclusive');
    // The amount per unit the Service charges by, and the count of work beneath it.
    expect(page).toContain('$250.00/ea');
    expect(page).toContain('1 ea');
    expect(page).toContain('GRAND TOTAL:$250.00');
    // The quote the document belongs to: its number, its date and the Customer it is for.
    expect(page).toContain('2026-0007');
    expect(page).toContain('2026-12-16');
    expect(page).toContain('Maple Ridge Contracting');
    expect(page).toContain('Page 1 of 1');
  });

  it('sets a Service’s Type under its name in the Service column, in the Product Quote’s detail face', async () => {
    // The Type column is gone. What it said now prints beneath the Service's name, in the same
    // face, size and ink a Product Quote sets a Product's Material Type under its name: the body
    // face, one step smaller than the name, in the brand blue.
    const pdf = await buildServiceQuotePdf(quote());
    const runs = textRuns(pdf)[0];
    const name = runs.find((run) => run.text === 'Wall Washing')!;
    const type = runs.find((run) => run.text === 'All-inclusive')!;
    // The first `Price` head is the Price column's own; the second belongs to `Total Price`.
    const priceHead = runs.filter((run) => run.text === 'Price')[0];

    // Beneath the name — y reads from the page's bottom — and inside the Service column, which
    // ends where the Price column begins.
    expect(type.y).toBeLessThan(name.y);
    expect(type.x).toBeLessThan(priceHead.x);
    expect(name.x).toBeLessThan(priceHead.x);
    // The same face, size and ink the Product Quote's detail line under a Product's name wears.
    expect(name.family).toBe(documentFonts.bodyBold);
    expect(name.size).toBeCloseTo(documentSizes.quoteLineName, 2);
    expect(type.family).toBe(documentFonts.body);
    expect(type.size).toBeCloseTo(documentSizes.quoteLineDetail, 2);
    expect(type.ink).toBe(documentColours.brandBlue);
  });

  it('numbers its Services, counts them, and sums the amounts it states', async () => {
    // Two washings at $250.00 and one gutter cleaning at $300.00: the quote bills
    // $500.00 + $300.00 by hand, and states the three Each the two rows were done in.
    const page = await pageText(
      quote({
        total_cents: 80_000,
        items: [
          serviceLine({ quantity: 2, line_total_cents: 50_000 }),
          serviceLine({
            product_name: 'Gutter Cleaning',
            service_price_cents: 30_000,
            quantity: 1,
            line_total_cents: 30_000,
          }),
        ],
      })
    );

    expect(page).toContain('2 item(s)');
    expect(page).toContain('3 ea');
    // The second row is numbered for it: each Service is a Line of its own.
    expect(page).toContain('1Wall Washing');
    expect(page).toContain('2Gutter Cleaning');
    expect(page).toContain('$300.00/ea');
    expect(page).toContain('GRAND TOTAL:$800.00');
  });

  it('names the Type of a Service whose amount covers a worker’s time alone', async () => {
    // The Type under the Service's name is the one place a line says whether its amount already
    // contains the goods beneath it, so a Labor Service states Labor rather than leaving the
    // reader to guess.
    const page = await pageText(
      quote({
        total_cents: 34_000,
        items: [
          serviceLine({
            product_name: 'Crew',
            service_type: 'labor',
            unit: 'wh',
            service_price_cents: 34_000,
            quantity: 1,
            line_total_cents: 34_000,
          }),
        ],
      })
    );

    expect(page).toContain('Labor');
    expect(page).not.toContain('All-inclusive');
    expect(page).toContain('$340.00');
  });

  it('prints the range a Charge was picked for beneath its amount, one step smaller', async () => {
    // A labor Service charged by the Worker-hour: the seller picked the 3 – 4 wh Charge, so the
    // range says what the amount buys and prints under it.
    const pdf = await buildServiceQuotePdf(
      quote({
        total_cents: 34_000,
        items: [
          serviceLine({
            product_name: 'Crew',
            service_type: 'labor',
            unit: 'wh',
            service_price_cents: 34_000,
            service_range: '3 – 4 wh',
            quantity: 1,
            line_total_cents: 34_000,
          }),
        ],
      })
    );
    const runs = textRuns(pdf).flat();
    const amount = runs.find((run) => run.text.includes('$340.00'));
    const range = runs.find((run) => run.text.trim() === '3 – 4 wh');

    expect(amount, 'the amount the Line bills').toBeDefined();
    expect(range, 'the range it was picked for').toBeDefined();
    // Beneath the amount, and set a step smaller: the range describes the amount, it is not one.
    expect(range!.y).toBeLessThan(amount!.y);
    expect(range!.size).toBeLessThan(amount!.size);
    // And it keeps the words the catalog wrote, dash and all.
    expect(await pageText(quote({
      total_cents: 34_000,
      items: [
        serviceLine({
          unit: 'wh',
          service_type: 'labor',
          service_price_cents: 34_000,
          service_range: '1000 – 1500 sf',
          quantity: 1,
          line_total_cents: 34_000,
        }),
      ],
    }))).toContain('1000 – 1500 sf');
  });

  it('keeps the range and drops the amount on a quote that records no figure', async () => {
    // A quote exported `Without quantity and notes` states what is quoted for and no money:
    // the Price column is where a Service's figure stands, so it prints the range alone.
    const page = await pageText(
      quote({
        without_quantity_and_notes: true,
        total_cents: 0,
        items: [
          serviceLine({
            unit: 'sf',
            service_price_cents: 28_000,
            service_range: '1000 – 1500 sf',
            quantity: null,
            line_total_cents: 0,
          }),
        ],
      })
    );

    expect(page).toContain('1000 – 1500 sf');
    expect(page).not.toContain('$280.00');
    expect(page).not.toContain('$0.00');
    // The bar keeps its labels and prints no amounts at all.
    expect(page).toContain('GRAND TOTAL:');
    expect(page).not.toMatch(/GRAND TOTAL:\$/);
  });

  it('draws the goods beneath a Service as one block, a level smaller for each level down', async () => {
    const pdf = await buildServiceQuotePdf(
      quote({
        total_cents: 25_000,
        items: [
          serviceLine({ product_name: 'Fascia Install' }),
          // A fascia the work uses, carried inside the amount, and the brackets it comes with.
          good(),
          good({ product_name: 'Brackets', unit: 'qty', quantity: 6, line_total_cents: 750, depth: 2 }),
        ],
      })
    );
    const runs = textRuns(pdf).flat();
    const serviceName = runs.find((run) => run.text === 'Fascia Install')!;
    const goodName = runs.find((run) => run.text === 'Fascia')!;
    const partName = runs.find((run) => run.text === 'Brackets')!;

    // The three levels of 100%, 85% and 70% the ticket asks for: the only thing carrying the
    // hierarchy, since no
    // level below the first has a column of its own.
    expect(serviceName.size).toBeCloseTo(documentSizes.quoteLineName, 2);
    expect(goodName.size).toBeCloseTo(documentSizes.quoteLineName * 0.85, 2);
    expect(partName.size).toBeCloseTo(documentSizes.quoteLineName * 0.7, 2);
    // Drawn under the Service's row, each level indented past the one above it.
    expect(goodName.y).toBeLessThan(serviceName.y);
    expect(partName.y).toBeLessThan(goodName.y);
    expect(partName.x).toBeGreaterThan(goodName.x);

    // Each good states what was chosen: its spec, its Color, its count and its amount.
    const page = printedText(pdf).join('\n');
    expect(page).toContain('Aluminum');
    expect(page).toContain('Charcoal');
    expect(page).toContain('12 lf');
    expect(page).toContain('6 pcs');
    // The bar counts the one Service, and still states the footage and pieces supplied under
    // it — 120 lf of fascia beside the work, never added to the Each it was done in.
    expect(page).toContain('1 item(s)');
    expect(page.match(/12 lf · 6 pcs · 1 ea/) ?? '').toBeTruthy();
    // Both goods came inside the amount, so both say `incl.` — the third level is printed with
    // the same word as the second, and neither charges a figure of its own.
    expect(runs.filter((run) => run.text === 'incl.')).toHaveLength(2);
    // The block carries no caption of its own: the table's six headers are the only ones.
    expect(page.match(/Price/g) ?? []).toHaveLength(2); // `Price` under `Total Price`, and that is all.
  });

  it('breaks the goods beneath a Service across pages rather than off the paper', async () => {
    // 18, 30, 60 and the 199 goods a quote may hold under one Service: the block is taller than
    // any page, so it breaks the way the table does — and nothing of it, not a word and not the
    // tint, reaches the margin the footer keeps.
    for (const pieces of [18, 30, 60, 199]) {
      const pdf = await buildServiceQuotePdf(quote({ items: serviceWithGoods(pieces) }));

      expect(runsBelow(pdf, documentPage.margin), `${pieces} goods`).toEqual([]);
      // A rectangle's depth is its bottom edge, in points from the page's top: `792 − y` would be
      // a top-margin check, and would pass with the block hanging 14 pt off the paper.
      for (const rect of paintedRects(pdf).flat()) {
        expect(rect.y + rect.h, `${pieces} goods`).toBeLessThanOrEqual(
          documentPage.height - documentPage.margin
        );
      }

      // The Service and the first good of its block share a page, however long the block runs.
      const pages = printedText(pdf);
      const servicePage = pages.findIndex((page) => page.includes('Fascia Install'));
      expect(pages[servicePage], `${pieces} goods`).toContain('Fascia 001');
    }
  });

  it('wraps a long name inside its own band, off its Color and off the good below it', async () => {
    // A Product's name is legal up to 120 characters. The row is measured from what it prints:
    // the name wraps in a band that ends where its Color begins, and the row grows to hold the
    // spec beneath it — so no word of it can land on the Color, and the next good starts below.
    const longName =
      'Pressure-Treated Cedar Raised Garden Bed Kit With Corner Brackets And Liner And A Great Many Other Words, All Told Whole';
    const secondName =
      'Pressure-Treated Cedar Raised Garden Bed Kit With Corner Brackets And Liner And A Great Many Other Words, All Told Again';
    expect(longName).toHaveLength(120);
    expect(secondName).toHaveLength(120);
    const cedar = { material_type: 'Cedar', color_name: 'Cedar Brown', color_hex: '#8B5A2B' };
    const pdf = await buildServiceQuotePdf(
      quote({
        items: [
          serviceLine({ product_name: 'Cedar Beds' }),
          good({ product_name: longName, ...cedar }),
          good({ product_name: secondName, ...cedar }),
        ],
      })
    );

    // No two runs of text share a point on the page: not the name and the Color beside it, not
    // its spec and the good below it. Measured in the face and size each run was drawn in.
    const probe = createDocument();
    textRuns(pdf).forEach((runs, page) => {
      const boxes = runs.map((run) => {
        probe.font(run.family).fontSize(run.size);
        return {
          text: run.text,
          x0: run.x,
          x1: run.x + probe.widthOfString(run.text),
          y0: run.y - run.size * 0.2,
          y1: run.y + run.size * 0.8,
        };
      });
      for (let a = 0; a < boxes.length; a++) {
        for (let b = a + 1; b < boxes.length; b++) {
          const overlapX = Math.min(boxes[a].x1, boxes[b].x1) - Math.max(boxes[a].x0, boxes[b].x0);
          const overlapY = Math.min(boxes[a].y1, boxes[b].y1) - Math.max(boxes[a].y0, boxes[b].y0);
          expect(
            overlapX > 0.2 && overlapY > 0.2,
            `page ${page + 1}: “${boxes[a].text}” printed over “${boxes[b].text}”`
          ).toBe(false);
        }
      }
    });

    // Each good's spec prints whole, under its own name and above the good that follows it: the
    // row grew to hold it rather than letting it run onto the next row. Both names open on the
    // same word, so the first line of each is the run that says which good is which.
    const firstPage = textRuns(pdf)[0];
    const firstLines = firstPage.filter((run) => run.text.startsWith('Pressure-Treated'));
    const specs = firstPage.filter((run) => run.text === 'Cedar (26 ga 5" x 10\')');
    expect(firstLines).toHaveLength(2);
    expect(specs).toHaveLength(2);
    expect(firstLines[0].y).toBeGreaterThan(specs[0].y);
    expect(specs[0].y).toBeGreaterThan(firstLines[1].y);
    expect(firstLines[1].y).toBeGreaterThan(specs[1].y);
  });

  it('keeps a Component’s spec whole beside a twenty-six character name', async () => {
    // A Component's row sets its name and its spec on one line. The name's band ends where that
    // row's Color begins, less the gap it keeps off it — so the spec keeps the room up to the
    // Color, and a 26-character name prints its Material Type, gauge and size whole instead of
    // cutting them off after `5"`.
    const name = 'Aluminum Fascia Panel 5 in';
    expect(name).toHaveLength(26);
    const pdf = await buildServiceQuotePdf(
      quote({
        items: [
          serviceLine({ product_name: 'Fascia Install' }),
          good({ product_name: name, depth: 2 }),
        ],
      })
    );

    const page = printedText(pdf)[0];
    expect(page).toContain(name);
    expect(page).toContain('Aluminum (26 ga 5" x 10\')');
  });

  it('breaks a block of unequal rows too, without cutting one in two', async () => {
    // Every fourth good carries a 120-character name, so the rows under the break are not all
    // the same height: the block still breaks in whole rows, and nothing of it — not a word and
    // not the tint — reaches the margin the footer keeps.
    const tail =
      'Pressure-Treated Cedar Raised Garden Bed Kit With Corner Brackets And Liner And A Great Many More Words, Sold';
    const named = (index: number) =>
      index % 4 === 0
        ? `Fascia ${String(index + 1).padStart(3, '0')} ${tail}`
        : `Fascia ${String(index + 1).padStart(3, '0')}`;
    expect(named(0)).toHaveLength(120);
    const pieces = 60;
    const pdf = await buildServiceQuotePdf(quote({ items: serviceWithGoods(pieces, named) }));

    expect(runsBelow(pdf, documentPage.margin)).toEqual([]);
    for (const rect of paintedRects(pdf).flat()) {
      expect(rect.y + rect.h).toBeLessThanOrEqual(documentPage.height - documentPage.margin);
    }

    // Every good printed once, in the payload's order: the tall names break the rows and never
    // the run of them.
    const printed = printedText(pdf).flatMap((page) =>
      [...page.matchAll(/Fascia (\d{3})/g)].map((found) => Number(found[1]))
    );
    expect(printed).toEqual(Array.from({ length: pieces }, (_, i) => i + 1));

    // Every good's first line stands inside one segment of the block, on its own page: a row cut
    // in two would leave its name outside the tint that holds it.
    const segmentsByPage = paintedRects(pdf).map((rects) =>
      rects.filter((rect) => Math.abs(rect.w - contentWidth()) < 0.01)
    );
    textRuns(pdf).forEach((runs, index) => {
      for (const run of runs.filter((printed) => /^Fascia \d{3}/.test(printed.text))) {
        const fromTop = documentPage.height - run.y;
        const host = segmentsByPage[index].find(
          (segment) => fromTop >= segment.y && fromTop <= segment.y + segment.h
        );
        expect(host, `${run.text} on page ${index + 1}`).toBeDefined();
      }
    });
  });

  it('takes more pages as the goods grow, and prints every one of them once, in order', async () => {
    // A quote may hold two hundred rows, nested ones included, so the document is asked for a
    // block of 18, 30, 60 and the 199 goods that fill it to the last: each is longer than the
    // last, and no good is dropped, repeated, or printed out of the order the payload keeps.
    const counts = [18, 30, 60, 199];
    const pages: number[] = [];
    for (const pieces of counts) {
      const pdf = await buildServiceQuotePdf(quote({ items: serviceWithGoods(pieces) }));
      pages.push(pageCount(pdf));

      const printed = printedText(pdf).flatMap((page) =>
        [...page.matchAll(/Fascia (\d{3})/g)].map((found) => Number(found[1]))
      );
      expect(printed, `${pieces} goods`).toEqual(
        Array.from({ length: pieces }, (_, i) => i + 1)
      );
    }

    for (let i = 1; i < pages.length; i++) {
      expect(pages[i], `${counts[i]} goods`).toBeGreaterThan(pages[i - 1]);
    }
  });

  it('closes the tint and reopens it at every seam, whole goods only', async () => {
    // Every good beneath a Service prints at the first level's height, one 34.5pt row each. A
    // segment of the block is `padY` above and below and a whole number of those rows between:
    // a height of 9 + k·34.5 is a height no row was cut to reach, and the segments' rows add up
    // to every good — so the block continues across the break without losing one.
    const pieces = 60;
    const pdf = await buildServiceQuotePdf(quote({ items: serviceWithGoods(pieces) }));

    const rowHeight = nestedRowHeight(1, 2);
    const padY = documentNestedLevels.padY;
    /** How many whole goods a rectangle of this height holds — or null if it holds a cut one. */
    const rowsIn = (height: number): number | null => {
      const rows = (height - padY * 2) / rowHeight;
      return rows >= 1 && Math.abs(rows - Math.round(rows)) < 0.01 ? Math.round(rows) : null;
    };

    const segmentsByPage = paintedRects(pdf).map((rects) =>
      rects
        .filter((rect) => Math.abs(rect.w - contentWidth()) < 0.01)
        .map((rect) => ({ ...rect, rows: rowsIn(rect.h) }))
        .filter((rect): rect is typeof rect & { rows: number } => rect.rows !== null)
    );
    const segments = segmentsByPage.flat();
    // The block broke, and every piece of it is a whole number of goods.
    expect(segments.length).toBeGreaterThan(1);
    expect(segments.reduce((sum, segment) => sum + segment.rows, 0)).toBe(pieces);

    // Every good is printed inside one of those segments, on the page it was drawn on.
    textRuns(pdf).forEach((runs, page) => {
      for (const run of runs.filter((printed) => /^Fascia \d{3}$/.test(printed.text))) {
        // The run's y is read from the page's bottom, the rectangle's from its top.
        const fromTop = documentPage.height - run.y;
        const host = segmentsByPage[page].find(
          (segment) => fromTop >= segment.y && fromTop <= segment.y + segment.h
        );
        expect(host, `${run.text} on page ${page + 1}`).toBeDefined();
      }
    });

    // The block ends on its last segment's bottom, and the bar opens exactly there: a broken
    // block leaves the table where the table's own closing block expects it.
    const lastPage = segmentsByPage.reduce((last, page, index) => (page.length > 0 ? index : last), 0);
    const lastSegment = segmentsByPage[lastPage].at(-1)!;
    const bar = paintedRects(pdf)[lastPage].find(
      (rect) =>
        Math.abs(rect.w - contentWidth()) < 0.01 &&
        Math.abs(rect.h - documentTotalsBar.height) < 0.01
    );
    expect(bar, 'the totals bar under the block').toBeDefined();
    expect(bar!.y).toBeCloseTo(lastSegment.y + lastSegment.h, 2);
  });

  it('draws a block that fits as one rectangle, its ordinary row at the level’s own height', async () => {
    // A block that fits is the block it has always been: one tint, one accent, one rectangle of
    // the two rows' heights. The break must not be paid for by a block that never breaks.
    const pdf = await buildServiceQuotePdf(
      quote({
        items: [
          serviceLine({ product_name: 'Fascia Install' }),
          good(),
          good({ product_name: 'Brackets', unit: 'qty', quantity: 6, line_total_cents: 750, depth: 2 }),
        ],
      })
    );

    // The first level's row is a name over its spec, and that is 34.5pt whatever the code does;
    // the second level's is one line. The block is `padY` above and below and those two between,
    // so the two rectangles it paints are one field and one accent, exactly that tall.
    expect(nestedRowHeight(1, 2)).toBe(34.5);
    const height =
      documentNestedLevels.padY * 2 + nestedRowHeight(1, 2) + nestedRowHeight(2, 1);
    const rects = paintedRects(pdf).flat();
    const fields = rects.filter(
      (rect) => Math.abs(rect.w - contentWidth()) < 0.01 && Math.abs(rect.h - height) < 0.01
    );
    expect(fields).toHaveLength(1);
    const accent = rects.filter(
      (rect) =>
        Math.abs(rect.w - documentComponentBlock.accentWidth) < 0.01 &&
        Math.abs(rect.h - height) < 0.01
    );
    expect(accent).toHaveLength(1);
    expect(accent[0].x).toBeCloseTo(documentPage.margin, 2);
  });

  it('grows a row to the whole of a note, and prints every word of it', async () => {
    const note =
      'Front wall and both side walls of the north elevation, including the soffit above the entrance';
    const pdf = await buildServiceQuotePdf(
      quote({ items: [serviceLine({ note })], total_cents: 25_000 })
    );

    // The note is hard-wrapped inside the Notes column rather than cut: every word reaches the
    // paper, and nothing is drawn past the margin the footer keeps clear.
    const page = printedText(pdf).join('\n');
    for (const word of ['north', 'elevation', 'soffit', 'entrance']) {
      expect(page, word).toContain(word);
    }
    expect(runsBelow(pdf, documentPage.margin)).toEqual([]);
  });

  it('stands its ordinary rows at the default height, the tile floor grown by two thirds', async () => {
    // Two plain Services — no note and no range asking for room — so both rows stand at the
    // document's default height. A row's number is centred in its band, so the gap between two
    // such numbers, read off the printed page, is the row's height.
    const pdf = await buildServiceQuotePdf(
      quote({
        total_cents: 50_000,
        items: [serviceLine(), serviceLine({ product_name: 'Gutter Cleaning' })],
      })
    );
    const runs = textRuns(pdf)[0];
    const serviceHead = runs.find((run) => run.text === 'Service')!;
    const numbers = runs.filter((run) => /^\d+$/.test(run.text) && run.x < serviceHead.x);
    expect(numbers.map((run) => run.text)).toEqual(['1', '2']);

    // The default is the floor the tile sets — the Photo's height and the cell's two insets —
    // grown by two thirds: the 40pt floor stands at 67pt. The first row prints the higher on
    // the page, and y grows toward the top, so the first number's y is the larger.
    const floor = documentTable.thumbnail.height + documentInsets.cellDense * 2;
    const expected = Math.round((floor * 5) / 3);
    expect(numbers[0].y - numbers[1].y).toBeCloseTo(expected, 1);
  });

  it('carries no row number below the first level', async () => {
    const pdf = await buildServiceQuotePdf(
      quote({
        items: [
          serviceLine({ product_name: 'Fascia Install' }),
          good(),
          good({ product_name: 'Brackets', unit: 'qty', quantity: 6, line_total_cents: 750, depth: 2 }),
        ],
      })
    );
    const runs = textRuns(pdf).flat();
    // Everything left of the Service column is the row-number column: one Service, one number.
    const serviceHead = runs.find((run) => run.text === 'Service')!;
    const numbers = runs.filter((run) => /^\d+$/.test(run.text) && run.x < serviceHead.x);
    expect(numbers.map((run) => run.text)).toEqual(['1']);
  });

  it('draws a Labor Line’s crew beside the amount its Charge bought', async () => {
    // Two workers on the 3 – 4 wh Charge at $340.00: $680.00 by hand, and the Quantity column
    // states the crew that took the job rather than an hour count nobody worked out.
    const page = await pageText(
      quote({
        total_cents: 68_000,
        items: [
          serviceLine({
            product_name: 'Crew Time',
            service_type: 'labor',
            unit: 'wh',
            service_price_cents: 34_000,
            service_range: '3 – 4 wh',
            quantity: 2,
            line_total_cents: 68_000,
          }),
        ],
      })
    );

    expect(page).toContain('×2');
    expect(page).not.toContain('2 wh');
    expect(page).toContain('$340.00');
    expect(page).toContain('3 – 4 wh');
    expect(page).toContain('Labor');
    // The bar counts the one Service, and no measure: a crew is not an amount of work.
    expect(page).toContain('1 item(s)');
    expect(page).not.toContain('2 ea');
    expect(page).toContain('GRAND TOTAL:$680.00');
  });

  it('says incl. where a good came inside the amount above it, and prints its figure where it did not', async () => {
    const pdf = await buildServiceQuotePdf(
      quote({
        // $250.00 of work with a $7.50 extra sold on top: $257.50, by hand. The $60.00 of
        // fascia came inside the Service's amount and is not charged again.
        total_cents: 25_750,
        items: [
          // An All-inclusive Service: the goods its amount already covers are carried.
          serviceLine({ product_name: 'Fascia Install' }),
          good({ in_total: 0 }),
          // An extra the seller sold on top: charged, and drawn in the document's green.
          good({ product_name: 'End Cap', unit: 'qty', quantity: 5, line_total_cents: 750, in_total: 1 }),
        ],
      })
    );
    const runs = textRuns(pdf).flat();
    const carried = runs.find((run) => run.text === 'incl.');
    const charged = runs.find((run) => run.text === '$7.50');

    expect(carried, 'the good the amount already covers').toBeDefined();
    expect(carried!.ink).toBe(documentColours.textMuted);
    // The charged good prints its own figure, in the same green a Line's amount prints in.
    expect(charged, 'the extra the seller sold').toBeDefined();
    expect(charged!.ink).toBe(documentColours.brandGreen);
    // …where `incl.` takes the amount's place rather than standing beside a figure of its own.
    expect(runs.filter((run) => run.text === '$60.00')).toHaveLength(0);
    // The bar states the figure the rows add up to, and only the figure the server stored: the
    // document never adds a carried good to it.
    expect(printedText(pdf).join('\n')).toContain('GRAND TOTAL:$257.50');
  });

  it('draws each Service’s Photo on one tile edge down the Service column', async () => {
    // The Photo stands where a Product's does: a tile beside the name, and every tile in the
    // column on the one left edge — a short name never steps its tile in from a long one.
    const pdf = await buildServiceQuotePdf(
      quote({
        total_cents: 50_000,
        items: [
          serviceLine({ product_name: 'Soffit (Solid) Aluminium' }),
          serviceLine({ product_name: 'Downpipes' }),
        ],
      })
    );
    const tiles = paintedRects(pdf)
      .flat()
      .filter(
        (rect) =>
          rect.stroked &&
          Math.abs(rect.w - documentTable.thumbnail.width) < 0.01 &&
          Math.abs(rect.h - documentTable.thumbnail.height) < 0.01
      );

    expect(tiles).toHaveLength(2);
    expect(tiles[1].x).toBeCloseTo(tiles[0].x, 2);
  });

  it('wears the frame every quote wears: the card, the signatures and the warranty note', async () => {
    const page = await pageText(quote());

    expect(page).toContain('CUSTOMER QUOTE / INVOICE');
    expect(page).toMatch(/DATE2026-12-16CUSTOMERMaple Ridge Contracting/);
    expect(page).toContain('SIGNATURES:');
    expect(page).toContain('CUSTOMER');
    expect(page).toContain('SELLER');
    expect(page).toContain('adelcohomeservices.ca');
    expect(page).toContain('* Signature is required for any sale over $3,000.00');
  });

  it('closes its totals bar on the page the document ends on', async () => {
    // Whatever the page count, the bar is drawn under the last Service, whole — never carried
    // to a page of its own — and the signatures close the document after it.
    for (const rows of [1, 4, 9, 14, 19]) {
      const pdf = await buildServiceQuotePdf(
        quote({
          total_cents: 25_000 * rows,
          items: Array.from({ length: rows }, (_, i) =>
            serviceLine({ product_name: `Work ${i + 1}` })
          ),
        })
      );
      const pages = printedText(pdf);
      const bar = pages.findIndex((page) => page.includes('GRAND TOTAL'));
      expect(bar, `${rows} Services`).toBeGreaterThanOrEqual(0);
      // The bar is not alone: the quote's last Service shares its page.
      expect(pages[bar], `${rows} Services`).toContain(`Work ${rows}`);
      const signed = pages.findIndex((page) => page.includes('SIGNATURES:'));
      expect(signed, `${rows} Services`).toBeGreaterThanOrEqual(bar);
      expect(signed, `${rows} Services`).toBeLessThanOrEqual(bar + 1);
      // And nothing the table drew ran past the footer it keeps.
      expect(runsBelow(pdf, documentPage.margin), `${rows} Services`).toEqual([]);
    }
  });

  it('keeps a Service and the goods it carries on one page', async () => {
    // A good belongs to the Service above it: the row and its block are reserved together, so
    // no Service is ever separated from the fascia it was sold with.
    const items = Array.from({ length: 8 }, (_, i) => [
      serviceLine({ product_name: `Work ${i + 1}` }),
      good({ product_name: `Fascia ${i + 1}`, material_type: 'Aluminum' }),
    ]).flat();
    const pdf = await buildServiceQuotePdf(quote({ total_cents: 200_000, items }));
    const pages = printedText(pdf);

    for (let i = 1; i <= 8; i++) {
      const servicePage = pages.findIndex((page) => page.includes(`Work ${i}`));
      const goodPage = pages.findIndex((page) => page.includes(`Fascia ${i}`));
      expect(servicePage, `Work ${i}`).toBe(goodPage);
    }
  });
});
