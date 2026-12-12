// The builder is called as a caller calls it — a fixture in, a document out — and the
// document is what gets asserted on: it is a PDF, a short list stays on one page, a long one
// spans several, an empty one still renders, and a name with Croatian diacritics reaches the
// page as glyphs rather than as base letters.

import zlib from 'zlib';
import { describe, expect, it } from 'vitest';
import {
  contentWidth,
  documentContentTop,
  documentFonts,
  documentSizes,
  documentTable,
  pageFooterLabel,
} from '../shared/documentStyle.ts';
import type { MetalColorCatalogRow } from './db.ts';
import { buildColorsPdf } from './pdfColorsCatalog.ts';
import { createDocument } from './pdfDocument.ts';
import { pageCount, paintedRects, printedText, textRuns } from './testPdfText.ts';

function color(
  index: number,
  name: string,
  over: Partial<MetalColorCatalogRow> = {}
): MetalColorCatalogRow {
  return {
    id: index + 1,
    name,
    hex_code: '#333333',
    // Left non-zero on purpose: a Color written before this change still carries a figure in
    // the column, and the catalog must not print it (ADR-0007).
    price_per_lf_cents: 350 + index,
    is_available: 1,
    sort_order: index,
    created_at: '2026-11-01',
    product_count: 0,
    ...over,
  };
}

/**
 * Every `ToUnicode` CMap the document carries, concatenated. A glyph reaches the page only
 * if it is mapped here, which makes the character set readable from the bytes.
 */
function toUnicodeMaps(pdf: Buffer): string {
  const raw = pdf.toString('latin1');
  const maps: string[] = [];
  for (const match of raw.matchAll(/stream\r?\n/g)) {
    const start = (match.index ?? 0) + match[0].length;
    const end = raw.indexOf('endstream', start);
    if (end < 0) continue;
    try {
      const inflated = zlib.inflateSync(pdf.subarray(start, end)).toString('latin1');
      if (inflated.includes('begincmap')) maps.push(inflated);
    } catch {
      // Not a Flate stream: an image or an uncompressed payload.
    }
  }
  return maps.join('\n');
}

describe('the Colors catalog', () => {
  it('is a PDF', async () => {
    const pdf = await buildColorsPdf([color(0, 'Charcoal')]);
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('keeps a short list on one page', async () => {
    const pdf = await buildColorsPdf([
      color(0, 'Charcoal'),
      color(1, 'Ivory', { is_available: 0 }),
      color(2, 'Sandstone'),
    ]);
    expect(pageCount(pdf)).toBe(1);
  });

  it('spans more than one page for a long list, counting its pages', async () => {
    const colors = Array.from({ length: 80 }, (_, i) => color(i, `Color ${i + 1}`));
    const pdf = await buildColorsPdf(colors);
    const pages = printedText(pdf);
    expect(pageCount(pdf)).toBe(pages.length);
    expect(pages.length).toBeGreaterThan(1);
    // Every page carries the one footer, reporting the page count the document actually has —
    // and the one header: the lockup, the title and the generated date, on the first page and
    // on each continuation page alike.
    pages.forEach((page, i) => {
      expect(page).toContain(pageFooterLabel(i + 1, pages.length));
      expect(page).toContain('AdelCo Inc.');
      expect(page).toContain('Office: (604) 676 2155');
      expect(page).toContain('COLORS CATALOG');
      expect(page).toMatch(/Generated: \d{4}-\d{2}-\d{2}/);
    });

    // The table head a continuation page repeats opens under that header, not at the top edge.
    const headOf = (rects: ReturnType<typeof paintedRects>[number]) =>
      rects.find(
        (rect) =>
          Math.abs(rect.h - documentTable.headHeight) < 0.01 &&
          Math.abs(rect.w - contentWidth()) < 0.01
      );
    for (const page of paintedRects(pdf)) {
      expect(headOf(page)?.y).toBeCloseTo(documentContentTop, 2);
    }
  });

  it('still renders an empty list', async () => {
    const pdf = await buildColorsPdf([]);
    expect(pageCount(pdf)).toBe(1);
  });

  it('prints a Color and no money: no price column, no amount', async () => {
    // A Color carries no price, so the catalog has nothing to bill: name, HEX, how many
    // Products offer it, and Status — and not one amount on the page (ADR-0007).
    const pdf = await buildColorsPdf([color(0, 'Charcoal'), color(1, 'Ivory', { is_available: 0 })]);
    const page = printedText(pdf).join('\n');
    expect(page).toContain('HEX');
    expect(page).toContain('Status');
    expect(page).not.toContain('Price');
    expect(page).not.toMatch(/\$\d/);
  });

  it('sets the HEX column in the table’s body cut, no heavier than the names beside it', async () => {
    const pdf = await buildColorsPdf([color(0, 'Charcoal')]);
    const runs = textRuns(pdf).flat();
    const hex = runs.find((run) => run.text === '#333333');

    expect(hex, '#333333').toBeDefined();
    expect(hex!.family).toBe(documentFonts.body);
    expect(hex!.size).toBe(documentSizes.tableBody);
  });

  it('states how many Products offer each Color, in a column after HEX', async () => {
    const pdf = await buildColorsPdf([
      color(0, 'Charcoal', { product_count: 12 }),
      color(1, 'Ivory', { product_count: 1, is_available: 0 }),
      color(2, 'Sandstone', { product_count: 0 }),
    ]);
    const page = printedText(pdf).join('\n');
    expect(page).toContain('Usage');
    expect(page).toContain('Used by 12 products');
    expect(page).toContain('Used by 1 product');
    expect(page).toContain('Used by 0 products');

    // The column stands between HEX and Status, where the table reads it.
    const runs = textRuns(pdf).flat();
    const xOf = (text: string) => {
      const run = runs.find((printed) => printed.text === text);
      expect(run, text).toBeDefined();
      return run!.x;
    };
    expect(xOf('HEX')).toBeLessThan(xOf('Usage'));
    expect(xOf('Usage')).toBeLessThan(xOf('Status'));
  });

  it('sets the Usage column in the table’s body cut, beside the codes', async () => {
    const pdf = await buildColorsPdf([color(0, 'Charcoal', { product_count: 3 })]);
    const run = textRuns(pdf)
      .flat()
      .find((printed) => printed.text === 'Used by 3 products');

    expect(run).toBeDefined();
    expect(run!.family).toBe(documentFonts.body);
    expect(run!.size).toBe(documentSizes.tableBody);
  });

  it('prints ć, đ and š as those glyphs, not as their base letters', async () => {
    const pdf = await buildColorsPdf([
      color(0, 'Borićevo Plava'),
      color(1, 'Đakovo Zelena', { is_available: 0 }),
      color(2, 'Šljiva'),
      color(3, 'Mađarska Zelena'),
      color(4, 'zelena šuma'),
    ]);
    const maps = toUnicodeMaps(pdf);

    // U+0107 ć, U+0110 Đ, U+0111 đ, U+0160 Š, U+0161 š: the code points it can draw.
    expect(maps).toContain('<0107>');
    expect(maps).toContain('<0110>');
    expect(maps).toContain('<0111>');
    expect(maps).toContain('<0160>');
    expect(maps).toContain('<0161>');
  });

  it('lines the swatches up on one left edge, each name centred in the same box', async () => {
    // Two colors whose names are different lengths. Measured row by row, each row's block is as
    // wide as its own name, so the shorter one sets its swatch further right and the swatches
    // step down the column — the Customer Quote's Color column sets them on one geometry
    // instead, and this catalog reads the same.
    const pdf = await buildColorsPdf([color(0, 'Charcoal'), color(1, 'Sandstone Limestone Grey')]);
    const swatch = documentTable.swatch;
    const swatches = paintedRects(pdf)
      .flat()
      .filter(
        (rect) =>
          rect.stroked &&
          Math.abs(rect.w - swatch.width) < 0.01 &&
          Math.abs(rect.h - swatch.height) < 0.01
      );
    expect(swatches).toHaveLength(2);
    expect(swatches[1].x).toBeCloseTo(swatches[0].x, 2);

    // The names keep centring in the one text box that block leaves beside the swatches.
    const runs = textRuns(pdf).flat();
    const probe = createDocument();
    const centreOf = (text: string) => {
      const run = runs.find((printed) => printed.text === text);
      expect(run, text).toBeDefined();
      probe.font(run!.family).fontSize(run!.size);
      return run!.x + probe.widthOfString(text) / 2;
    };
    expect(centreOf('Charcoal')).toBeCloseTo(centreOf('Sandstone Limestone Grey'), 2);
  });
});
