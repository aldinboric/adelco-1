// The builder is called as the route calls it — services in, a document out — and the
// document is what gets asserted on: its header, the five columns it prints, and the figures
// the Rates column carries for a schedule, for Each, and for a Service with nothing to bill.

import { describe, expect, it } from 'vitest';
import {
  documentPage,
  documentStatusInk,
  documentTable,
  pageFooterLabel,
} from '../shared/documentStyle.ts';
import type { ServiceChargeRow, ServiceWithCharges } from './db.ts';
import { buildServicesPdf } from './pdfServicesCatalog.ts';
import { createDocument } from './pdfDocument.ts';
import { pageCount, paintedRects, printedText, runsBelow, textRuns } from './testPdfText.ts';

function charge(
  serviceId: number,
  index: number,
  ceilingQty: number,
  priceCents: number
): ServiceChargeRow {
  return {
    id: serviceId * 10 + index,
    service_id: serviceId,
    ceiling_qty: ceilingQty,
    price_cents: priceCents,
    sort_order: index,
    created_at: '2026-12-01',
  };
}

function service(index: number, over: Partial<ServiceWithCharges> = {}): ServiceWithCharges {
  return {
    id: index + 1,
    name: `Service ${index + 1}`,
    image_path: null,
    type: 'inclusive',
    unit: 'ea',
    price_cents: 6000,
    is_available: 1,
    sort_order: index,
    created_at: '2026-12-01',
    charges: [],
    ...over,
  };
}

describe('the Services catalog', () => {
  it('is a PDF headed Services Catalog, with its generated date and its five columns', async () => {
    const pdf = await buildServicesPdf([service(0, { name: 'Garden Cleanup' })]);
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');

    const text = printedText(pdf).join('\n');
    expect(text).toContain('SERVICES CATALOG');
    expect(text).toMatch(/Generated: \d{4}-\d{2}-\d{2}/);
    for (const label of ['ID', 'Service', 'Type', 'Rates', 'Status']) {
      expect(text).toContain(label);
    }
    // The Products catalog's columns belong to the Products sheet alone.
    expect(text).not.toContain('Material Type');
  });

  it('names a Service and the Type it is', async () => {
    const pdf = await buildServicesPdf([
      service(0, { name: 'Garden Cleanup', type: 'inclusive' }),
      service(1, { name: 'Fascia Install', type: 'labor', unit: 'wh', price_cents: 8500 }),
    ]);
    const text = printedText(pdf).join('\n');

    expect(text).toContain('Garden Cleanup');
    expect(text).toContain('All-inclusive');
    expect(text).toContain('Fascia Install');
    expect(text).toContain('Labor');
  });

  it('prints Rates as one line per Charge, the ranges ascending from zero', async () => {
    const pdf = await buildServicesPdf([
      service(0, {
        name: 'Pressure Washing',
        unit: 'sf',
        price_cents: null,
        charges: [charge(1, 0, 1000, 15000), charge(1, 1, 1500, 28000)],
      }),
    ]);
    const text = printedText(pdf).join('\n');

    expect(text).toContain('Up to 1000 sf · $150.00');
    expect(text).toContain('1000 – 1500 sf · $280.00');
  });

  it('prints one figure for an Each service, and a Worker-hour schedule in hours', async () => {
    const pdf = await buildServicesPdf([
      service(0, { name: 'Garden Cleanup', unit: 'ea', price_cents: 6000 }),
      service(1, {
        name: 'Fascia Install',
        type: 'labor',
        unit: 'wh',
        price_cents: null,
        charges: [charge(2, 0, 4, 34000)],
      }),
    ]);
    const text = printedText(pdf).join('\n');

    expect(text).toContain('$60.00/ea');
    expect(text).toContain('Up to 4 wh · $340.00');
  });

  it('keeps a short list on one page, and renders an empty catalog as a sheet with no rows', async () => {
    const short = await buildServicesPdf([
      service(0, { name: 'Garden Cleanup' }),
      service(1, { name: 'Mowing', is_available: 0 }),
    ]);
    expect(pageCount(short)).toBe(1);

    const empty = await buildServicesPdf([]);
    expect(pageCount(empty)).toBe(1);
    const text = printedText(empty).join('\n');
    expect(text).toContain('SERVICES CATALOG');
    expect(text).toContain('Rates');
  });

  it('stamps the header and the page footer on every continuation page', async () => {
    const services = Array.from({ length: 40 }, (_, i) =>
      service(i, {
        name: `Service ${i + 1}`,
        unit: 'sf',
        price_cents: null,
        charges: [charge(i + 1, 0, 1000, 15000), charge(i + 1, 1, 1500, 28000)],
      })
    );
    const pdf = await buildServicesPdf(services);
    const pages = printedText(pdf);

    expect(pageCount(pdf)).toBe(pages.length);
    expect(pages.length).toBeGreaterThan(1);
    pages.forEach((page, i) => {
      expect(page).toContain(pageFooterLabel(i + 1, pages.length));
      expect(page).toContain('SERVICES CATALOG');
      expect(page).toMatch(/Generated: \d{4}-\d{2}-\d{2}/);
    });
    // A continuation page repeats the table head above the rows it carries.
    expect(pages[1]).toContain('Rates');
  });

  it('prints No price yet for a Preview, in the muted ink the app gives that state', async () => {
    const pdf = await buildServicesPdf([
      service(0, { name: 'Future Washing', unit: 'sf', price_cents: null, charges: [] }),
      service(1, { name: 'Future Cleanup', unit: 'ea', price_cents: null }),
    ]);
    const pages = printedText(pdf);
    expect(pages.join('\n')).toContain('No price yet');

    // The absence of an amount is the Preview state, and it is set in the tone the app sets
    // that state in rather than in the row's ink.
    const runs = textRuns(pdf).flat().filter((run) => run.text === 'No price yet');
    expect(runs).toHaveLength(2);
    for (const run of runs) expect(run.ink.toUpperCase()).toBe(documentStatusInk.preview.toUpperCase());

    // And the state itself is the word the card shows.
    expect(pages[0]).toContain('Preview');
  });

  it('lines the thumbnails up on one left edge, each name centred in the same box', async () => {
    // Two Services whose names are different lengths. Measured row by row, each row's block
    // would be as wide as its own name and the tiles would step down the column; the column is
    // set on one geometry instead, as the Products sheet draws it.
    const pdf = await buildServicesPdf([
      service(0, { name: 'Mowing' }),
      service(1, { name: 'Pressure Washing of Loading Docks' }),
    ]);
    const thumbnail = documentTable.thumbnail;
    const thumbnails = paintedRects(pdf)
      .flat()
      .filter(
        (rect) =>
          rect.stroked &&
          Math.abs(rect.w - thumbnail.width) < 0.01 &&
          Math.abs(rect.h - thumbnail.height) < 0.01
      );
    expect(thumbnails).toHaveLength(2);
    expect(thumbnails[1].x).toBeCloseTo(thumbnails[0].x, 2);

    // The names keep centring in the one text box that block leaves beside the thumbnails.
    const runs = textRuns(pdf).flat();
    const probe = createDocument();
    const centreOf = (text: string) => {
      const run = runs.find((printed) => printed.text === text);
      expect(run, text).toBeDefined();
      probe.font(run!.family).fontSize(run!.size);
      return run!.x + probe.widthOfString(text) / 2;
    };
    expect(centreOf('Mowing')).toBeCloseTo(centreOf('Pressure Washing of Loading Docks'), 2);
  });

  it('wraps a name too long for its column inside it, rather than past the margin', async () => {
    const name = 'Pressure Washing of Every Loading Dock and Service Walkway';
    const pdf = await buildServicesPdf([service(0, { name })]);
    const runs = textRuns(pdf).flat();

    // The name prints over more than one line: no single run carries the whole of it, and its
    // pieces share one left edge inside the column.
    expect(runs.some((run) => run.text === name)).toBe(false);
    const pieces = runs.filter((run) => run.text.trim() !== '' && name.includes(run.text));
    expect(pieces.length).toBeGreaterThan(1);

    // Nothing on the sheet reaches past the right margin, the wrapped name included.
    const probe = createDocument();
    for (const run of runs) {
      probe.font(run.family).fontSize(run.size);
      expect(run.x + probe.widthOfString(run.text), run.text).toBeLessThanOrEqual(
        documentPage.width - documentPage.margin + 1
      );
    }
  });

  it('keeps a schedule longer than a page inside the bottom margin', async () => {
    // The row grows to fit its cell but never past the page: the cell text is cut to the band
    // and ellipsised instead of running under the footer.
    const charges = Array.from({ length: 40 }, (_, i) =>
      charge(1, i, (i + 1) * 500, 15000 + i * 1000)
    );
    const pdf = await buildServicesPdf([
      service(0, { name: 'Everything', unit: 'sf', price_cents: null, charges }),
    ]);
    expect(runsBelow(pdf, documentPage.margin)).toEqual([]);
    expect(pageCount(pdf)).toBe(1);
  });

  it('carries a row whole to the next page rather than splitting it at the break', async () => {
    // Every Service states a schedule of its own, so its name and its first range name it: a
    // row cut at the page break would leave one on this page and the other on the next.
    const services = Array.from({ length: 32 }, (_, i) =>
      service(i, {
        // Padded, so a name is not a prefix of the one after it.
        name: `Service ${String(i + 1).padStart(2, '0')}`,
        unit: 'sf',
        price_cents: null,
        charges: [charge(i + 1, 0, (i + 1) * 100, 15000), charge(i + 1, 1, (i + 1) * 100 + 50, 28000)],
      })
    );
    const pdf = await buildServicesPdf(services);
    const pages = printedText(pdf);
    expect(pages.length).toBeGreaterThan(1);

    // No row runs into the space the footer keeps, wherever the break falls.
    expect(runsBelow(pdf, documentPage.margin)).toEqual([]);

    for (let i = 0; i < services.length; i++) {
      const name = `Service ${String(i + 1).padStart(2, '0')}`;
      const firstRange = `Up to ${(i + 1) * 100} sf · $150.00`;
      const holding = pages.filter((page) => page.includes(name));
      expect(holding, name).toHaveLength(1);
      expect(holding[0], `${name} is split across the break`).toContain(firstRange);
    }
  });
});
