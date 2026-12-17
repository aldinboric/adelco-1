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
import { documentColours, documentPage, documentSizes, documentTable } from '../shared/documentStyle.ts';
import { paintedRects, printedText, runsBelow, textRuns } from './testPdfText.ts';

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

describe('a Service Quote’s document', () => {
  it('heads its table with the seven columns a Service Line answers to', async () => {
    const page = await pageText(quote());

    // The row number, the Service, its Type, the amount, the count, the note and the total.
    expect(page).toMatch(/#ServiceTypePriceQuantityNotesTotal\s*Price/);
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
    // The Type column is the one place a line says whether its amount already contains the
    // goods beneath it, so a Labor Service states Labor rather than leaving the cell to guess.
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
    // The block carries no caption of its own: the table's seven headers are the only ones.
    expect(page.match(/Price/g) ?? []).toHaveLength(2); // `Price` under `Total Price`, and that is all.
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
