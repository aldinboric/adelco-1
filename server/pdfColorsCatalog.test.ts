// The builder is called as a caller calls it — a fixture in, a document out — and the
// document is what gets asserted on: it is a PDF, a short list stays on one page, a long one
// spans several, an empty one still renders, and a name with Croatian diacritics reaches the
// page as glyphs rather than as base letters.

import zlib from 'zlib';
import { describe, expect, it } from 'vitest';
import { pageFooterLabel } from '../shared/documentStyle.ts';
import type { MetalColorRow } from './db.ts';
import { buildColorsPdf } from './pdfColorsCatalog.ts';
import { pageCount, printedText } from './testPdfText.ts';

function color(index: number, name: string, over: Partial<MetalColorRow> = {}): MetalColorRow {
  return {
    id: index + 1,
    name,
    hex_code: '#333333',
    price_per_lf_cents: 350 + index,
    is_available: 1,
    sort_order: index,
    created_at: '2026-11-01',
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
    // Every page carries the one footer, reporting the page count the document actually has.
    pages.forEach((page, i) => {
      expect(page).toContain(pageFooterLabel(i + 1, pages.length));
    });
  });

  it('still renders an empty list', async () => {
    const pdf = await buildColorsPdf([]);
    expect(pageCount(pdf)).toBe(1);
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
});
