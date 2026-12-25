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
  documentRules,
  documentSizes,
  documentTable,
  documentTotalsBar,
  nestedLevelInk,
  nestedLevelScale,
  nestedLevelTint,
  nestedLevelAccent,
  nestedRowHeight,
} from '../shared/documentStyle.ts';
import { createDocument, finishDocument } from './pdfDocument.ts';
import { pageCount, paintedRects, printedText, horizontalRules, rectFills, runsBelow, strokePaths, textRuns, type TextRun } from './testPdfText.ts';

/** One Service Line, as the archive holds one: a Service, its Type, and its count. */
function serviceLine(over: Partial<ExportServiceQuoteItem> = {}): ExportServiceQuoteItem {
  return {
    product_name: 'Wall Washing',
    product_image_path: null,
    service_type: 'inclusive',
    unit: 'ea',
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
    // The Price per Unit the stack prints under the spec: $5.00 the foot.
    product_price_per_lf_cents: 500,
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

/**
 * The x of every column boundary, read back from the head's dividers: the verticals the head
 * band strokes are exactly the head's height, and no other vertical in the table is. Six
 * edges for five columns — the two margins and the four boundaries between them.
 */
const columnEdges = (pdf: Buffer): number[] => {
  const xs = new Set<number>();
  for (const path of strokePaths(pdf)[0]) {
    for (let i = 1; i < path.length; i++) {
      const [x1, y1] = path[i - 1];
      const [x2, y2] = path[i];
      if (Math.abs(x1 - x2) < 0.01 && Math.abs(Math.abs(y2 - y1) - documentTable.headHeight) < 0.01) {
        xs.add(x1);
      }
    }
  }
  return [...xs].sort((a, b) => a - b);
};

/**
 * The payload the Service-column fitting tests share: a Service whose own name is short but
 * which carries a long note (so the Notes column is wide and has room to give), and a Product
 * beneath it whose name with its Color is the widest image+text in the Service column.
 */
const FITTING_NOTE = 'Zebra crossing markings along the northern kerb and the eastern driveway';
const fittingService = (): ExportServiceQuoteItem =>
  serviceLine({
    product_name: 'Gutter Cleaning',
    service_type: 'labor',
    unit: 'wh',
    service_range: '3 – 4 wh',
    quantity: 2,
    line_total_cents: 68_000,
    note: FITTING_NOTE,
  });
const fittingGood = (): ExportServiceQuoteItem =>
  // The color name is long enough that the good's stack still asks the Service column for more
  // room than the fit gave it, now that one fewer column shares the page (ADR-0027).
  good({ product_name: 'Soffit (Vented)', color_name: 'Bright White With A Long Name' });

describe('a Service Quote’s document', () => {
  it('heads its table with the five columns a Service Line answers to', async () => {
    const page = await pageText(quote());

    // The row number, the Service, the Quantity column that states the range and the count, the
    // note and the total — no Type column and no Price column: a Service's Type prints under
    // its name in the Service column, and its amount answers to Total Price alone (ADR-0027).
    expect(page).toMatch(/#ServiceQuantityNotesTotal\s*Price/);
    expect(page).not.toContain('Type');
    // And not the Product Quote's columns: this table names no Product and sells no Color.
    expect(page).not.toContain('Product');
    expect(page).not.toContain('Color');
  });

  it('states the Service, its Type and the count it was sold in, with no Price beside them', async () => {
    const page = await pageText(quote());

    expect(page).toContain('Wall Washing');
    expect(page).toContain('All-inclusive');
    // The count of work, and no amount beside it: the line's billed figure answers to Total
    // Price alone (ADR-0027). This payload carries no per-unit price, so no price line prints
    // either — where one is carried on an Each or Worker-hour Line, it prints under the
    // Service's name, not beside the count (ADR-0028).
    expect(page).toContain('1 ea');
    expect(page).not.toContain('/ea');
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
    // The `Price` head belongs to `Total Price` — there is no Price column of its own
    // (ADR-0027) — and it bounds the Service column on the right.
    const priceHead = runs.filter((run) => run.text === 'Price')[0];

    // Beneath the name — y reads from the page's bottom — and inside the Service column, which
    // ends where the Quantity column begins.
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

  it('prints an Each Line’s Price per Unit under its Type, in a good’s price-line face', async () => {
    // A washing at $250.00 the piece, done once: the Service column states the name, the Type,
    // and beneath them the Price per Unit `($250.00/ea)` — the line a good prints under its
    // spec, in the same body face, detail size and muted ink. The count stays in the Quantity
    // column with no amount beside it, and the billed figure answers to Total Price alone
    // (ADR-0028, amending ADR-0027).
    const pdf = await buildServiceQuotePdf(
      quote({ items: [serviceLine({ service_price_cents: 25_000 })] })
    );
    const runs = textRuns(pdf).flat();
    const name = runs.find((run) => run.text === 'Wall Washing')!;
    const type = runs.find((run) => run.text === 'All-inclusive')!;
    const price = runs.find((run) => run.text === '($250.00/ea)');

    expect(price, 'the Price per Unit under the Type').toBeDefined();
    // Beneath the Type, one reading down the Service column — y reads from the page's bottom.
    expect(price!.y).toBeLessThan(type.y);
    expect(type.y).toBeLessThan(name.y);
    // The same face, size and ink a good's price line wears.
    expect(price!.family).toBe(documentFonts.body);
    expect(price!.size).toBeCloseTo(documentSizes.quoteLineDetail, 2);
    expect(price!.ink).toBe(documentColours.textMuted);
    // The count and the billed figure stand where they always have.
    const page = printedText(pdf).join('\n');
    expect(page).toContain('1 ea');
    expect(page).toContain('GRAND TOTAL:$250.00');
  });

  it('prints a Worker-hour Line’s Charge amount per unit under its Type', async () => {
    // A Labor Service whose picked Charge bills $340.00 a worker, two workers on the job:
    // $680.00 by hand. The Service column states `($340.00/wh)` under the Type — the amount
    // the crew multiplies — while the Quantity column keeps the range with the crew beneath it
    // and no amount beside the range (ADR-0028).
    const pdf = await buildServiceQuotePdf(
      quote({
        total_cents: 68_000,
        items: [
          serviceLine({
            product_name: 'Crew Time',
            service_type: 'labor',
            unit: 'wh',
            service_range: '3 – 4 wh',
            quantity: 2,
            line_total_cents: 68_000,
            service_price_cents: 34_000,
          }),
        ],
      })
    );
    const page = printedText(pdf).join('\n');
    expect(page).toContain('($340.00/wh)');
    expect(page).toContain('3 – 4 wh');
    expect(page).toContain('×2 workers');
    expect(page).toContain('GRAND TOTAL:$680.00');
    // The amount prints once, inside the price line — never as a bare figure of its own.
    const runs = textRuns(pdf).flat();
    expect(runs.filter((run) => run.text === '$340.00')).toHaveLength(0);
    expect(runs.filter((run) => run.text === '($340.00/wh)')).toHaveLength(1);
  });

  it('prints no Price per Unit on a Line whose picked Charge bills whole', async () => {
    // A Service by the square foot bills its picked Charge once, with no count to multiply, so
    // no price line prints under its Type even though the row carries the Charge's amount —
    // ADR-0027's refusal stands for measure-charged Lines (ADR-0028).
    const pdf = await buildServiceQuotePdf(
      quote({
        items: [
          serviceLine({
            unit: 'sf',
            service_range: '1000 – 1500 sf',
            quantity: null,
            line_total_cents: 28_000,
            service_price_cents: 28_000,
          }),
        ],
      })
    );
    const page = printedText(pdf).join('\n');
    expect(page).toContain('1000 – 1500 sf');
    expect(page).not.toContain('/sf');
    // The Charge's amount prints nowhere as a rate: no price line under the Type, and no bare
    // figure beside the range — the $280.00 the Line bills answers to Total Price alone.
    const runs = textRuns(pdf).flat();
    expect(runs.filter((run) => run.text === '($280.00/sf)')).toHaveLength(0);
    expect(runs.filter((run) => run.text === '$280.00')).toHaveLength(1);
  });

  it('prints no Price per Unit where the row carries none, and none on an Empty invoice', async () => {
    // A Line whose payload holds no per-unit amount prints no price line, and an Empty invoice
    // prints no billing figures on its Lines — they were never priced (ADR-0017, ADR-0028).
    // Nested Products & Components keep their existing catalog price lines.
    const noPrice = await pageText(quote({ items: [serviceLine()] }));
    expect(noPrice).not.toContain('/ea');

    const blank = await pageText(
      quote({
        empty_invoice: true,
        total_cents: 0,
        items: [
          serviceLine({
            unit: 'ea',
            quantity: null,
            line_total_cents: 0,
            service_price_cents: 25_000,
          }),
        ],
      })
    );
    expect(blank).not.toContain('/ea');
    expect(blank).not.toContain('$250.00');
  });

  it('states no price line where the amount is $0.00, on a Line and on the goods beneath it', async () => {
    // A Service Line whose amount is $0.00 and a good carried at $0.00 print no rate: the
    // ($0.00/ea) and ($0.00/lf) lines are left off rather than stated empty, while the rows
    // priced beside them keep the price lines they were sold with.
    const page = await pageText(
      quote({
        items: [
          serviceLine({ service_price_cents: 0, line_total_cents: 0 }),
          good({
            product_name: 'Free Fascia',
            product_price_per_lf_cents: 0,
            line_total_cents: 0,
          }),
          serviceLine({ product_name: 'Gutter Cleaning', service_price_cents: 25_000 }),
          good({ product_name: 'Priced Fascia' }),
        ],
      })
    );
    expect(page).not.toContain('($0.00');
    expect(page).toContain('($250.00/ea)');
    expect(page).toContain('($5.00/lf)');
    // The rows themselves still print, with their names.
    expect(page).toContain('Wall Washing');
    expect(page).toContain('Free Fascia');
    expect(page).toContain('Gutter Cleaning');
    expect(page).toContain('Priced Fascia');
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
            quantity: 1,
            line_total_cents: 30_000,
          }),
        ],
      })
    );

    expect(page).toContain('2 service(s)');
    expect(page).toContain('0 item(s)');
    expect(page).toContain('3 ea');
    // The second row is numbered for it: each Service is a Line of its own.
    expect(page).toContain('1Wall Washing');
    expect(page).toContain('2Gutter Cleaning');
    // The $300.00 prints once, as the row's Total Price — never as a unit Price (ADR-0027).
    expect(page).toContain('$300.00');
    expect(page).not.toContain('/ea');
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
            quantity: 1,
            line_total_cents: 34_000,
          }),
        ],
      })
    );

    expect(page).toContain('Labor');
    expect(page).not.toContain('All-inclusive');
    // The $340.00 prints as the row's Total Price, with no amount beside a range (ADR-0027).
    expect(page).toContain('$340.00');
  });

  it('prints the range a Charge was picked for in the Quantity column, with the count beneath it', async () => {
    // A labor Service charged by the Worker-hour: the seller picked the 3 – 4 wh Charge, so the
    // Quantity column states the range it covers, with the crew beneath it — and no amount
    // beside the range: the amount answers to Total Price alone (ADR-0027).
    const pdf = await buildServiceQuotePdf(
      quote({
        total_cents: 68_000,
        items: [
          serviceLine({
            product_name: 'Crew',
            service_type: 'labor',
            unit: 'wh',
            service_range: '3 – 4 wh',
            quantity: 2,
            line_total_cents: 68_000,
          }),
        ],
      })
    );
    const runs = textRuns(pdf).flat();
    const range = runs.find((run) => run.text.trim() === '3 – 4 wh');
    const crew = runs.find((run) => run.text.trim() === '×2 workers');

    expect(range, 'the range the Charge was picked for').toBeDefined();
    expect(crew, 'the crew that took the job').toBeDefined();
    // The count beneath the range, one reading down the Quantity column.
    expect(crew!.y).toBeLessThan(range!.y);
    // No amount beside the range: the $340.00 a worker never prints as a line figure, only the
    // $680.00 the two workers bill, in Total Price.
    expect(runs.some((run) => run.text.includes('$340.00'))).toBe(false);
    expect(runs.some((run) => run.text.includes('$680.00'))).toBe(true);
    // And the range keeps the words the catalog wrote, dash and all.
    expect(await pageText(quote({
      total_cents: 34_000,
      items: [
        serviceLine({
          unit: 'wh',
          service_type: 'labor',
          service_range: '1000 – 1500 sf',
          quantity: 1,
          line_total_cents: 34_000,
        }),
      ],
    }))).toContain('1000 – 1500 sf');
  });

  it('rewords a Worker-hour range that runs from zero, and only that one', async () => {
    // The archive keeps the catalog's words (`Up to 1 wh`); the document alone rewords a
    // Worker-hour Charge that runs from zero — its ceiling spelled out below ten and in digits
    // from ten on, with the measure's full name. Every other range prints as it was kept.
    const labor = (service_range: string, quantity = 1) =>
      serviceLine({
        product_name: 'Crew Time',
        service_type: 'labor',
        unit: 'wh',
        service_range,
        quantity,
        line_total_cents: 34_000,
      });

    // Below ten the ceiling is spelled out, with the measure's full name and its plural.
    const one = await pageText(quote({ items: [labor('Up to 1 wh')] }));
    expect(one).toContain('Up to one working hour');
    expect(one).not.toContain('1 wh');
    expect(await pageText(quote({ items: [labor('Up to 3 wh')] }))).toContain(
      'Up to three working hours'
    );
    // From ten on the ceiling stays in digits, and a decimal ceiling keeps its digits too.
    expect(await pageText(quote({ items: [labor('Up to 12 wh')] }))).toContain(
      'Up to 12 working hours'
    );
    expect(await pageText(quote({ items: [labor('Up to 2.5 wh')] }))).toContain(
      'Up to 2.5 working hours'
    );

    // A floor–ceiling span prints the words the archive kept, dash and all…
    expect(await pageText(quote({ items: [labor('3 – 4 wh')] }))).toContain('3 – 4 wh');
    // …and so does a range in any other measure, symbol and all.
    expect(
      await pageText(
        quote({
          items: [
            serviceLine({
              service_type: 'inclusive',
              unit: 'sf',
              service_range: 'Up to 1000 sf',
              quantity: null,
            }),
          ],
        })
      )
    ).toContain('Up to 1000 sf');
  });

  it('sets the crew in the range’s face and size but the muted ink, under the dark-inked range', async () => {
    // The range prints in the document's dark ink; the crew beneath it keeps the range's body
    // face and detail size but the muted ink, and reads as the workers it counts.
    const pdf = await buildServiceQuotePdf(
      quote({
        total_cents: 68_000,
        items: [
          serviceLine({
            product_name: 'Crew Time',
            service_type: 'labor',
            unit: 'wh',
            service_range: 'Up to 4 wh',
            quantity: 2,
            line_total_cents: 68_000,
          }),
        ],
      })
    );
    const runs = textRuns(pdf).flat();
    const range = runs.find((run) => run.text.trim() === 'Up to four working hours');
    const crew = runs.find((run) => run.text.trim() === '×2 workers');
    expect(range, 'the reworded range').toBeDefined();
    expect(crew, 'the crew that took the job').toBeDefined();
    // Beneath the range, one reading down the Quantity column…
    expect(crew!.y).toBeLessThan(range!.y);
    // …in the range's face and size, but not its ink: the range is dark, the crew muted.
    expect(crew!.family).toBe(range!.family);
    expect(crew!.size).toBeCloseTo(range!.size, 2);
    expect(range!.ink).toBe(documentColours.textDark);
    expect(crew!.ink).toBe(documentColours.textMuted);
    expect(crew!.ink).not.toBe(range!.ink);
    expect(crew!.family).toBe(documentFonts.body);
    expect(crew!.size).toBeCloseTo(documentSizes.quoteLineDetail, 2);

    // One worker reads in the singular, and never as a plural.
    const single = await pageText(
      quote({
        items: [
          serviceLine({
            product_name: 'Crew Time',
            service_type: 'labor',
            unit: 'wh',
            service_range: 'Up to 4 wh',
            quantity: 1,
            line_total_cents: 34_000,
          }),
        ],
      })
    );
    expect(single).toContain('×1 worker');
    expect(single).not.toContain('×1 workers');
  });

  it('keeps the range and drops the amount on an Empty invoice', async () => {
    // A quote exported as an `Empty invoice` states what is quoted for and no money:
    // the Quantity column is where a Service's work is measured, so it prints the range alone.
    const page = await pageText(
      quote({
        empty_invoice: true,
        total_cents: 0,
        items: [
          serviceLine({
            unit: 'sf',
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
    // The header prints no identifier under its title: the quote number stays off an Empty
    // invoice.
    expect(page).not.toContain('2026-0007');
  });

  it('draws the goods beneath a Service as one block, a level smaller for each level down', async () => {
    const pdf = await buildServiceQuotePdf(
      quote({
        total_cents: 25_000,
        items: [
          serviceLine({ product_name: 'Fascia Install' }),
          // A fascia the work uses, carried inside the amount, and the brackets it comes with.
          good(),
          good({
            product_name: 'Brackets',
            unit: 'qty',
            quantity: 6,
            line_total_cents: 750,
            depth: 2,
            product_price_per_lf_cents: 125,
          }),
        ],
      })
    );
    const runs = textRuns(pdf).flat();
    const serviceName = runs.find((run) => run.text === 'Fascia Install')!;
    // A good's title is its name with its Color after a middle dot — no swatch of its own.
    const goodName = runs.find((run) => run.text === 'Fascia · Charcoal')!;
    const partName = runs.find((run) => run.text === 'Brackets · Charcoal')!;

    // The three levels of 100%, 90% and 80% the ticket asks for: the size step carries the
    // hierarchy, since no level below the first has a column of its own.
    expect(serviceName.size).toBeCloseTo(documentSizes.quoteLineName, 2);
    expect(goodName.size).toBeCloseTo(documentSizes.quoteLineName * 0.9, 2);
    expect(partName.size).toBeCloseTo(documentSizes.quoteLineName * 0.8, 2);
    // Drawn under the Service's row, each level set a step smaller than the one above it.
    expect(goodName.y).toBeLessThan(serviceName.y);
    expect(partName.y).toBeLessThan(goodName.y);

    // Each good states what was chosen: its spec under its name, its Price per Unit under that,
    // its count and its amount.
    const page = printedText(pdf).join('\n');
    expect(page).toContain('Aluminum');
    expect(page).toContain('($5.00/lf)');
    expect(page).toContain('($1.25/pc)');
    expect(page).toContain('12 lf');
    expect(page).toContain('6 pcs');
    // The spec prints under the name it describes, one line below it, and the stack's lines are
    // centred one under another on the one axis the row shares.
    const probe = createDocument();
    const centreOf = (run: { text: string; family: string; size: number; x: number }): number => {
      probe.font(run.family).fontSize(run.size);
      return run.x + probe.widthOfString(run.text) / 2;
    };
    const goodSpec = runs.find(
      (run) =>
        run.text === 'Aluminum (26 ga 5" x 10\')' &&
        Math.abs(run.size - documentSizes.quoteLineDetail * 0.9) < 0.01
    )!;
    expect(goodSpec, 'the good’s spec under its name').toBeDefined();
    expect(goodSpec.y).toBeLessThan(goodName.y);
    expect(centreOf(goodSpec)).toBeCloseTo(centreOf(goodName), 1);
    const goodPrice = runs.find((run) => run.text === '($5.00/lf)')!;
    expect(centreOf(goodPrice)).toBeCloseTo(centreOf(goodName), 1);
    // Both goods draw their Photo tile on the one edge the Service's own tile stands on, a
    // fifth smaller than their level's scale alone sets: 32pt at 90% and again by tileScale,
    // then at 80%.
    const tiles = paintedRects(pdf)
      .flat()
      .filter((rect) => rect.stroked && Math.abs(rect.w - rect.h) < 0.01);
    const serviceTile = tiles.find(
      (rect) => Math.abs(rect.w - documentTable.thumbnail.width) < 0.01
    );
    const goodTile = tiles.find(
      (rect) =>
        Math.abs(rect.w - documentTable.thumbnail.width * 0.9 * documentNestedLevels.tileScale) <
        0.01
    );
    const partTile = tiles.find(
      (rect) =>
        Math.abs(rect.w - documentTable.thumbnail.width * 0.8 * documentNestedLevels.tileScale) <
        0.01
    );
    expect(serviceTile, 'the Service’s tile').toBeDefined();
    expect(goodTile, 'the good’s tile').toBeDefined();
    expect(partTile, 'the part’s tile').toBeDefined();
    expect(goodTile!.x).toBeCloseTo(serviceTile!.x, 2);
    expect(partTile!.x).toBeCloseTo(serviceTile!.x, 2);
    // The bar counts the one Service and the two goods beneath it, and still states the footage
    // and pieces supplied under it — 120 lf of fascia beside the work, never added to the Each
    // it was done in.
    expect(page).toContain('1 service(s)');
    expect(page).toContain('2 item(s)');
    expect(page.match(/12 lf · 6 pcs · 1 ea/) ?? '').toBeTruthy();
    // Both goods came inside the amount, so both say `incl.` — the third level is printed with
    // the same word as the second, and neither charges a figure of its own.
    expect(runs.filter((run) => run.text === 'incl.')).toHaveLength(2);
    // The block carries no caption of its own: the table's five headers are the only ones.
    expect(page.match(/Price/g) ?? []).toHaveLength(1); // `Price` under `Total Price`, and that is all.
  });

  it('sets every part of a good’s row on the row’s one vertical centre', async () => {
    // A Service with three goods beneath it: a Product carrying a full three-line stack, a
    // Component with a full stack, and a Component with its name alone. Every part of every
    // goods row — the Photo tile, each line of the stack beside it, the quantity and the
    // amount — is centred on the row's own vertical centre, the way the screen's goods rows
    // sit align-middle: the tile and the figures on the centre itself, and each stack line on
    // the centre of the line band it prints in, so a stack stands on the row's centre as one
    // piece rather than hanging from the row's top.
    const pdf = await buildServiceQuotePdf(
      quote({
        // $250.00 of work, $60.00 of fascia and $3.00 of clips; the brackets come inside the work.
        total_cents: 31_300,
        items: [
          serviceLine({ product_name: 'Fascia Install' }),
          good({
            product_name: 'Fascia',
            unit: 'ea',
            quantity: 12,
            in_total: 1,
            line_total_cents: 6_000,
          }),
          good({
            product_name: 'Brackets',
            unit: 'ea',
            quantity: 6,
            in_total: 0,
            line_total_cents: 750,
            depth: 2,
            material_type: 'Cedar',
            product_price_per_lf_cents: 125,
          }),
          good({
            product_name: 'Clip',
            unit: 'ea',
            quantity: 3,
            in_total: 1,
            line_total_cents: 300,
            depth: 2,
            material_type: null,
            width_in: null,
            gauge: null,
            length_ft: null,
            color_name: null,
            color_hex: null,
            product_price_per_lf_cents: null,
          }),
        ],
      })
    );
    const runs = textRuns(pdf)[0];
    const rects = paintedRects(pdf)[0];
    const find = (text: string): TextRun => {
      const run = runs.find((candidate) => candidate.text === text);
      expect(run, text).toBeDefined();
      return run!;
    };

    // The rows, read back from the bytes: each Component's row paints its own lighter band,
    // whole, and the Product's row hangs from the block's top pad to the first rule that parts
    // it from the Components beneath it.
    const bandW = contentWidth() - documentComponentBlock.accentWidth - documentRules.hairline / 2;
    const bands = rects
      .filter((rect) => Math.abs(rect.w - bandW) < 0.01)
      .sort((a, b) => a.y - b.y);
    expect(bands).toHaveLength(2);
    const field = rects.find(
      (rect) =>
        Math.abs(rect.w - contentWidth()) < 0.01 &&
        rect.y <= bands[0].y &&
        bands[0].y < rect.y + rect.h
    )!;
    const partings = horizontalRules(pdf)[0]
      .filter((rule) => rule.y > field.y && rule.y < field.y + field.h)
      .sort((a, b) => a.y - b.y);
    expect(partings).toHaveLength(2);
    const productTop = field.y + documentNestedLevels.padY;
    const productBottom = partings[0].y;
    const productCentre = (productTop + productBottom) / 2;
    const bracketCentre = bands[0].y + bands[0].h / 2;
    const clipCentre = bands[1].y + bands[1].h / 2;
    // The rows stand at their floors: three lines at each level's scale for the first two.
    expect(productBottom - productTop).toBeCloseTo(nestedRowHeight(1, 3), 1);
    expect(bands[0].h).toBeCloseTo(nestedRowHeight(2, 3), 1);

    // A run's visual centre, in points from the page's top: its baseline, less the ascent that
    // stands above it, plus half the line's own height. Both are measured rather than assumed —
    // the ascent read off a probe line printed at a known top, the line's height off the face
    // itself — so the centre asserted is the one the reader sees.
    const watched = [
      'Fascia · Charcoal',
      'Aluminum (26 ga 5" x 10\')',
      '($5.00/ea)',
      '12 ea',
      '$60.00',
      'Brackets · Charcoal',
      'Cedar (26 ga 5" x 10\')',
      '($1.25/ea)',
      '6 ea',
      'incl.',
      'Clip',
      '3 ea',
      '$3.00',
    ].map(find);
    const probe = createDocument();
    const keys: string[] = [];
    const lineHeightOf = new Map<string, number>();
    let probeTop = 100;
    for (const run of watched) {
      const key = `${run.family}|${run.size}`;
      if (lineHeightOf.has(key)) continue;
      probe.font(run.family).fontSize(run.size);
      lineHeightOf.set(key, probe.currentLineHeight(false));
      keys.push(key);
      probe.text('X', documentPage.margin, probeTop, { lineBreak: false });
      probeTop += 30;
    }
    const probeXs = textRuns(await finishDocument(probe))[0].filter((run) => run.text === 'X');
    expect(probeXs).toHaveLength(keys.length);
    const ascentOf = new Map<string, number>();
    keys.forEach((key, index) => {
      // The probe line's baseline, read back from the page's bottom, less the top it was
      // printed at, is the ascent that stands above the baseline.
      ascentOf.set(key, documentPage.height - probeXs[index].y - (100 + index * 30));
    });
    const centreOf = (run: TextRun): number => {
      const key = `${run.family}|${run.size}`;
      return documentPage.height - run.y - ascentOf.get(key)! + lineHeightOf.get(key)! / 2;
    };

    // A stack line's band is the level's scale applied to the block's one line height, so a
    // three-line stack stands its middle line on the row's centre and its first and last one
    // line above and below it.
    const lineH = (level: number) => documentNestedLevels.lineHeight * nestedLevelScale(level);

    // The Product's row: the name a line above the centre, the spec on it, the Price per Unit a
    // line below — and the quantity and the amount on the centre itself.
    expect(centreOf(find('Fascia · Charcoal'))).toBeCloseTo(productCentre - lineH(1), 1);
    expect(centreOf(find('Aluminum (26 ga 5" x 10\')'))).toBeCloseTo(productCentre, 1);
    expect(centreOf(find('($5.00/ea)'))).toBeCloseTo(productCentre + lineH(1), 1);
    expect(centreOf(find('12 ea'))).toBeCloseTo(productCentre, 1);
    expect(centreOf(find('$60.00'))).toBeCloseTo(productCentre, 1);

    // The Component with a full stack reads the same way at its own level's line height.
    expect(centreOf(find('Brackets · Charcoal'))).toBeCloseTo(bracketCentre - lineH(2), 1);
    expect(centreOf(find('Cedar (26 ga 5" x 10\')'))).toBeCloseTo(bracketCentre, 1);
    expect(centreOf(find('($1.25/ea)'))).toBeCloseTo(bracketCentre + lineH(2), 1);
    expect(centreOf(find('6 ea'))).toBeCloseTo(bracketCentre, 1);
    expect(centreOf(find('incl.'))).toBeCloseTo(bracketCentre, 1);

    // The Component with its name alone: name, quantity and amount all on the one centre.
    expect(centreOf(find('Clip'))).toBeCloseTo(clipCentre, 1);
    expect(centreOf(find('3 ea'))).toBeCloseTo(clipCentre, 1);
    expect(centreOf(find('$3.00'))).toBeCloseTo(clipCentre, 1);

    // The Photo tiles stand on the same centres as the words beside them.
    const tiles = rects.filter((rect) => rect.stroked && Math.abs(rect.w - rect.h) < 0.01);
    const tileCentreIn = (band: { y: number; h: number }, size: number): number => {
      const tile = tiles.find(
        (rect) =>
          Math.abs(rect.w - size) < 0.01 &&
          rect.y + rect.h / 2 > band.y &&
          rect.y + rect.h / 2 < band.y + band.h
      );
      expect(tile, 'the row’s Photo tile').toBeDefined();
      return tile!.y + tile!.h / 2;
    };
    const tileSize = (level: number) =>
      documentTable.thumbnail.width * nestedLevelScale(level) * documentNestedLevels.tileScale;
    expect(
      tileCentreIn({ y: productTop, h: productBottom - productTop }, tileSize(1))
    ).toBeCloseTo(productCentre, 1);
    expect(tileCentreIn(bands[0], tileSize(2))).toBeCloseTo(bracketCentre, 1);
    expect(tileCentreIn(bands[1], tileSize(2))).toBeCloseTo(clipCentre, 1);
  });

  it('lights a Component’s row above the Product row it belongs to, in tint, in ink and down the accent', async () => {
    // A Service with a Product beneath it and a Component beneath that. The Product keeps the
    // block's own tint and inks; the Component's row wears the tint 30% lighter, its inks
    // one step lighter, and its segment of the block's left accent lighter than the Product
    // row's — so the two levels part cleanly inside the one field and down the block's edge,
    // the same relationship the screen sets with border opacities. A separation the size step
    // alone cannot give, both rows being read at a glance as belonging to the one block.
    const pdf = await buildServiceQuotePdf(
      quote({
        // $250.00 of work with a $7.50 extra sold on top: $257.50, by hand.
        total_cents: 25_750,
        items: [
          serviceLine({ product_name: 'Fascia Install' }),
          good({ product_name: 'Fascia' }),
          good({
            product_name: 'Brackets',
            depth: 2,
            quantity: 6,
            line_total_cents: 750,
            in_total: 1,
            material_type: 'Cedar',
            color_name: null,
            color_hex: null,
            product_price_per_lf_cents: 125,
          }),
        ],
      })
    );

    // The block still paints its one field in its own tint, and the Component's band is
    // painted over it 30% lighter — both read back from the produced bytes.
    const fills = rectFills(pdf).flat();
    expect(fills).toContain(documentColours.componentTint.toUpperCase());
    expect(fills).toContain(nestedLevelTint(2));

    // The accent steps lighter at each level down: the Product's segment in the brand blue
    // lightened by its level's fraction, the Component's segment lighter still — the same
    // relationship the screen's border opacities set.
    expect(fills).toContain(nestedLevelAccent(1).toUpperCase());
    expect(fills).toContain(nestedLevelAccent(2).toUpperCase());
    expect(nestedLevelAccent(2)).not.toBe(nestedLevelAccent(1));

    // The band itself: from the accent's inner edge to just inside the frame's right rule, as
    // tall as the Component's three-line row — and only one such band, the Product's row
    // painting none of its own.
    const bandW = contentWidth() - documentComponentBlock.accentWidth - documentRules.hairline / 2;
    const bands = paintedRects(pdf)
      .flat()
      .filter(
        (rect) => Math.abs(rect.w - bandW) < 0.01 && Math.abs(rect.h - nestedRowHeight(2, 3)) < 0.01
      );
    expect(bands).toHaveLength(1);
    expect(bands[0].x).toBeCloseTo(documentPage.margin + documentComponentBlock.accentWidth, 2);

    // Every word of the Component's row prints one step lighter than the Product row's above
    // it — the name, the spec, the Price per Unit, the count and the amount — while the
    // Product's row reads exactly as it always has.
    const runs = textRuns(pdf).flat();
    const inkOf = (text: string): string | undefined => runs.find((run) => run.text === text)?.ink;
    expect(inkOf('Fascia · Charcoal')).toBe(documentColours.textDark);
    expect(inkOf('Brackets')).toBe(nestedLevelInk(documentColours.textDark, 2));
    expect(inkOf('Aluminum (26 ga 5" x 10\')')).toBe(documentColours.brandBlue);
    expect(inkOf('Cedar (26 ga 5" x 10\')')).toBe(nestedLevelInk(documentColours.brandBlue, 2));
    expect(inkOf('($5.00/lf)')).toBe(documentColours.textMuted);
    expect(inkOf('($1.25/lf)')).toBe(nestedLevelInk(documentColours.textMuted, 2));
    // The quantity each row states reads in the good's own Unit, the way the screen's goods
    // rows read it — `12 lf` for the Product, `6 lf` for the Component — not the dash the
    // Service Line's count rule would give a measure that asks for no count. The Product's
    // in the block's own ink, the Component's one step lighter, in the order the rows drawn.
    const quantities = runs.filter((run) => run.text === '12 lf' || run.text === '6 lf');
    expect(quantities.map((run) => run.text)).toEqual(['12 lf', '6 lf']);
    expect(quantities.map((run) => run.ink)).toEqual([
      documentColours.textDark,
      nestedLevelInk(documentColours.textDark, 2),
    ]);
    expect(inkOf('incl.')).toBe(documentColours.textMuted);
    expect(inkOf('$7.50')).toBe(nestedLevelInk(documentColours.brandGreen, 2));
  });

  it('fits the Service column to the widest image+text printed in it, a good’s included', async () => {
    // The Service's own name is short; the Product beneath it carries the widest image+text in
    // the column. The column grows to hold the good's stack whole — no ellipsis, never into
    // the Quantity column — and the stack centres on the one axis the Service's text is centred on.
    const pdf = await buildServiceQuotePdf(
      quote({ total_cents: 74_000, items: [fittingService(), fittingGood()] })
    );
    const edges = columnEdges(pdf);
    expect(edges).toHaveLength(6);
    const serviceLeft = edges[1];
    const serviceRight = edges[2];
    const runs = textRuns(pdf)[0];
    const doc = createDocument();
    const widthOf = (run: { text: string; family: string; size: number }): number => {
      doc.font(run.family).fontSize(run.size);
      return doc.widthOfString(run.text);
    };
    const centreOf = (run: { text: string; family: string; size: number; x: number }): number =>
      run.x + widthOf(run) / 2;

    // The good's whole name prints — no ellipsised cut — so the column grew to hold it.
    const goodName = runs.find(
      (run) => run.text === 'Soffit (Vented) · Bright White With A Long Name'
    )!;
    expect(goodName, 'the good’s whole name').toBeDefined();
    const serviceName = runs.find((run) => run.text === 'Gutter Cleaning')!;

    // The stack stays inside the Service column, never into the Quantity column…
    expect(goodName.x).toBeGreaterThanOrEqual(serviceLeft - 0.01);
    expect(goodName.x + widthOf(goodName)).toBeLessThanOrEqual(serviceRight + 0.01);
    // …and centres on the one axis the Service's own text is centred on.
    expect(centreOf(goodName)).toBeCloseTo(centreOf(serviceName), 1);
  });

  it('funds the Service column’s growth moderately, and closes Notes a third wider', async () => {
    // The same Service with its long note, without and with the wide good beneath it. The good
    // asks the Service column for more room than the fit gave it, and the difference is funded
    // the way the document asks: Notes gives 35% of it at the fit and the remaining columns the
    // rest, then the closing step grows whatever Notes has left by a third, funded from what
    // the other columns hold above their own content. The precise split of both rules is
    // unit-tested in pdfDocument.test.ts (`widenColumnByThird`); here the composed outcome is
    // read off the printed page.
    const base = columnEdges(
      await buildServiceQuotePdf(quote({ total_cents: 74_000, items: [fittingService()] }))
    );
    const wide = columnEdges(
      await buildServiceQuotePdf(quote({ total_cents: 74_000, items: [fittingService(), fittingGood()] }))
    );
    const widths = (edges: number[]): number[] => edges.slice(1).map((x, i) => x - edges[i]);
    const baseW = widths(base);
    const wideW = widths(wide);
    const delta = wideW[1] - baseW[1];
    expect(delta, 'the room the good asks for').toBeGreaterThan(0);
    // Notes still funds part of the growth, and never all of it — moderately. Notes is the
    // fourth column: #, Service, Quantity, Notes, Total Price.
    const notesGive = baseW[3] - wideW[3];
    expect(notesGive).toBeGreaterThan(0);
    expect(notesGive).toBeLessThan(delta);
    // …and the remaining columns fund the rest between them (the widths are zero-sum).
    const othersGive =
      baseW[0] - wideW[0] + (baseW[2] - wideW[2]) + (baseW[4] - wideW[4]);
    expect(othersGive).toBeCloseTo(delta - notesGive, 2);
    // No column is driven below its floor…
    expect(wideW[0]).toBeGreaterThanOrEqual(24 - 0.01);
    expect(wideW[2]).toBeGreaterThanOrEqual(52 - 0.01);
    expect(wideW[3]).toBeGreaterThanOrEqual(40 - 0.01);
    expect(wideW[4]).toBeGreaterThanOrEqual(61 - 0.01);
    // …and the table still ends exactly on the right margin.
    expect(wide[5]).toBeCloseTo(documentPage.width - documentPage.margin, 2);
  });

  it('re-wraps the note into the narrower Notes column when Notes funds the Service column', async () => {
    // The wide good asks the Service column for room and Notes gives part of it, so the note
    // must re-wrap into the narrower column: every word still prints, and no line leaves it.
    const pdf = await buildServiceQuotePdf(
      quote({ total_cents: 74_000, items: [fittingService(), fittingGood()] })
    );
    const edges = columnEdges(pdf);
    const notesLeft = edges[3];
    const notesRight = edges[4];
    const words = ['Zebra', 'crossing', 'markings', 'along', 'northern', 'kerb', 'eastern', 'driveway'];
    const page = printedText(pdf).join('\n');
    for (const word of words) expect(page).toContain(word);
    const doc = createDocument();
    const noteRuns = textRuns(pdf)[0].filter((run) => words.some((word) => run.text.includes(word)));
    expect(noteRuns.length).toBeGreaterThan(1);
    for (const run of noteRuns) {
      doc.font(run.family).fontSize(run.size);
      const right = run.x + doc.widthOfString(run.text);
      expect(run.x).toBeGreaterThanOrEqual(notesLeft - 0.01);
      expect(right).toBeLessThanOrEqual(notesRight + 0.01);
    }
  });

  it('centres a good’s stack on the Service text’s axis, its tile on the Service tile’s edge', async () => {
    // A good whose title is narrow enough to centre on the Service text's axis without reaching
    // its tile: the stack lands exactly under the Service's name and Type, and its Photo stands
    // where the Service's Photo stands, a fifth smaller than its level's scale alone sets.
    const pdf = await buildServiceQuotePdf(
      quote({
        items: [
          serviceLine({ product_name: 'Fascia Install' }),
          good({
            material_type: null,
            width_in: null,
            gauge: null,
            length_ft: null,
            product_price_per_lf_cents: null,
          }),
        ],
      })
    );
    const runs = textRuns(pdf)[0];
    const probe = createDocument();
    const centreOf = (run: { text: string; family: string; size: number; x: number }): number => {
      probe.font(run.family).fontSize(run.size);
      return run.x + probe.widthOfString(run.text) / 2;
    };
    const serviceName = runs.find((run) => run.text === 'Fascia Install')!;
    const serviceType = runs.find((run) => run.text === 'All-inclusive')!;
    const goodTitle = runs.find((run) => run.text === 'Fascia · Charcoal')!;
    // The Service's own two lines share one centre; the good's title lands on it exactly.
    expect(centreOf(serviceType)).toBeCloseTo(centreOf(serviceName), 1);
    expect(centreOf(goodTitle)).toBeCloseTo(centreOf(serviceName), 1);

    const tiles = paintedRects(pdf)[0].filter(
      (rect) => rect.stroked && Math.abs(rect.w - rect.h) < 0.01
    );
    const serviceTile = tiles.find(
      (rect) => Math.abs(rect.w - documentTable.thumbnail.width) < 0.01
    )!;
    const goodTile = tiles.find(
      (rect) =>
        Math.abs(rect.w - documentTable.thumbnail.width * 0.9 * documentNestedLevels.tileScale) <
        0.01
    )!;
    expect(goodTile, 'the good’s tile').toBeDefined();
    expect(goodTile.x).toBeCloseTo(serviceTile.x, 2);
  });

  it('parts the goods with a dashed rule only where a Product’s Components begin', async () => {
    // Two Products, then two Components beneath the second, then a third Product: read top to
    // bottom, the rules between the rows are solid between two Products, dashed where the
    // Components begin, solid between two Components, and solid again where the next Product
    // begins — that parting separates two Products' groups, not a Product from its own parts.
    const pdf = await buildServiceQuotePdf(
      quote({
        items: [
          serviceLine({ product_name: 'Fascia Install' }),
          good({ product_name: 'Fascia' }),
          good({ product_name: 'Soffit' }),
          good({ product_name: 'Brackets', depth: 2 }),
          good({ product_name: 'Hangers', depth: 2 }),
          good({ product_name: 'End Caps' }),
        ],
      })
    );
    // The block's own rules run from the brand accent's inner edge to the table's right edge;
    // no other rule on the page keeps those two ends.
    const left = documentPage.margin + documentComponentBlock.accentWidth;
    const right = documentPage.width - documentPage.margin;
    const rules = horizontalRules(pdf)[0].filter(
      (rule) => Math.abs(rule.x0 - left) < 0.01 && Math.abs(rule.x1 - right) < 0.01
    );
    expect(rules).toHaveLength(4);
    expect(rules.map((rule) => rule.dash)).toEqual([null, [2, 2], null, null]);
    // Each rule sits below the one above it, in the order the goods print.
    for (let i = 1; i < rules.length; i++) {
      expect(rules[i].y).toBeGreaterThan(rules[i - 1].y);
    }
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

  it('ellipsises a long name inside its own band, off the good below it', async () => {
    // A Product's name is legal up to 120 characters. The title — the name with its Color after
    // a middle dot — is one ellipsised line inside the band beside the tile, so no word of it
    // can land on the good below, and the spec prints whole on the line under it.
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

    // No two runs of text share a point on the page: not the title and its spec, not the spec
    // and the good below it. Measured in the face and size each run was drawn in.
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

    // Each good's title is cut to one line — shorter than the 120 characters it was dealt — and
    // its spec prints whole under it, above the good that follows. Both titles open on the same
    // word, so the first line of each is the run that says which good is which.
    const firstPage = textRuns(pdf)[0];
    const firstLines = firstPage.filter((run) => run.text.startsWith('Pressure-Treated'));
    const specs = firstPage.filter((run) => run.text === 'Cedar (26 ga 5" x 10\')');
    expect(firstLines).toHaveLength(2);
    expect(specs).toHaveLength(2);
    for (const title of firstLines) {
      expect(title.text.length).toBeLessThan(120);
    }
    expect(firstLines[0].y).toBeGreaterThan(specs[0].y);
    expect(specs[0].y).toBeGreaterThan(firstLines[1].y);
    expect(firstLines[1].y).toBeGreaterThan(specs[1].y);
  });

  it('keeps a Component’s spec whole under a twenty-six character name', async () => {
    // A Component's row reads exactly as a good's does, one level smaller: the title — the name
    // with its Color after a middle dot — on the first line, and the spec whole on the line
    // under it, so a 26-character name prints its Material Type, gauge and size in full instead
    // of cutting them off after `5"`.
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
    // block of 18, 40, 90 and the 199 goods that fill it to the last: each is longer than the
    // last, and no good is dropped, repeated, or printed out of the order the payload keeps.
    const counts = [18, 40, 90, 199];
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
    // Every good beneath a Service prints at the first level's height, one 41.4pt row each —
    // the name, its spec and its Price per Unit stacked beside the tile. A segment of the block
    // is `padY` above and below and a whole number of those rows between: a height of 9 + k·41.4
    // is a height no row was cut to reach, and the segments' rows add up to every good — so the
    // block continues across the break without losing one.
    const pieces = 60;
    const pdf = await buildServiceQuotePdf(quote({ items: serviceWithGoods(pieces) }));

    const rowHeight = nestedRowHeight(1, 3);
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
    // A block that fits is the block it has always been: one tint field, and the accent down
    // its left edge painted per row — the Product's segment and the Component's lighter one —
    // together covering the block's whole height. The break must not be paid for by a block
    // that never breaks.
    const pdf = await buildServiceQuotePdf(
      quote({
        items: [
          serviceLine({ product_name: 'Fascia Install' }),
          good(),
          good({
            product_name: 'Brackets',
            unit: 'qty',
            quantity: 6,
            line_total_cents: 750,
            depth: 2,
            product_price_per_lf_cents: 125,
          }),
        ],
      })
    );

    // The first level's row stacks the name, its spec and its Price per Unit beside the tile,
    // and that is 41.4pt whatever the code does; the second level's stack is the same three
    // lines at its own scale, 37.8pt. The block is `padY` above and below and those two between.
    expect(nestedRowHeight(1, 3)).toBeCloseTo(41.4, 10);
    expect(nestedRowHeight(2, 3)).toBeCloseTo(37.8, 10);
    const padY = documentNestedLevels.padY;
    const height =
      padY * 2 + nestedRowHeight(1, 3) + nestedRowHeight(2, 3);
    const rects = paintedRects(pdf).flat();
    // The tint field is still one rectangle of the block's whole height.
    const fields = rects.filter(
      (rect) => Math.abs(rect.w - contentWidth()) < 0.01 && Math.abs(rect.h - height) < 0.01
    );
    expect(fields).toHaveLength(1);
    // The accent is painted per row: the Product's segment reaches up over the opening padY,
    // the Component's down over the closing padY, and together they cover the whole height.
    const accents = rects
      .filter((rect) => Math.abs(rect.w - documentComponentBlock.accentWidth) < 0.01)
      .sort((a, b) => a.y - b.y);
    expect(accents).toHaveLength(2);
    expect(accents[0].x).toBeCloseTo(documentPage.margin, 2);
    expect(accents[1].x).toBeCloseTo(documentPage.margin, 2);
    // The Product's segment: the opening padY plus its own row.
    expect(accents[0].h).toBeCloseTo(padY + nestedRowHeight(1, 3), 1);
    // The Component's segment: its own row plus the closing padY.
    expect(accents[1].h).toBeCloseTo(nestedRowHeight(2, 3) + padY, 1);
    // Together they cover the block's whole height, with no gap between them.
    expect(accents[0].h + accents[1].h).toBeCloseTo(height, 1);
    expect(accents[1].y).toBeCloseTo(accents[0].y + accents[0].h, 1);
    // Each segment wears its own level's colour: the Component's lighter than the Product's.
    const fills = rectFills(pdf).flat();
    expect(fills).toContain(nestedLevelAccent(1).toUpperCase());
    expect(fills).toContain(nestedLevelAccent(2).toUpperCase());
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
          good({
            product_name: 'Brackets',
            unit: 'qty',
            quantity: 6,
            line_total_cents: 750,
            depth: 2,
            product_price_per_lf_cents: 125,
          }),
        ],
      })
    );
    const runs = textRuns(pdf).flat();
    // Everything left of the Service column is the row-number column: one Service, one number.
    const serviceHead = runs.find((run) => run.text === 'Service')!;
    const numbers = runs.filter((run) => /^\d+$/.test(run.text) && run.x < serviceHead.x);
    expect(numbers.map((run) => run.text)).toEqual(['1']);
  });

  it('draws a Labor Line’s crew beneath the range its Charge bought', async () => {
    // Two workers on the 3 – 4 wh Charge at $340.00: $680.00 by hand, and the Quantity column
    // states the range the Charge covers with the crew beneath it — and no amount beside the
    // range (ADR-0027).
    const page = await pageText(
      quote({
        total_cents: 68_000,
        items: [
          serviceLine({
            product_name: 'Crew Time',
            service_type: 'labor',
            unit: 'wh',
            service_range: '3 – 4 wh',
            quantity: 2,
            line_total_cents: 68_000,
          }),
        ],
      })
    );

    expect(page).toContain('×2 workers');
    expect(page).not.toContain('2 wh');
    expect(page).not.toContain('$340.00');
    expect(page).toContain('3 – 4 wh');
    expect(page).toContain('Labor');
    expect(page).toContain('$680.00');
    // The bar counts the one Service and no goods, and no measure: a crew is not an amount of work.
    expect(page).toContain('1 service(s)');
    expect(page).toContain('0 item(s)');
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
