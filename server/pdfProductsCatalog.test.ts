// The builder is called as the route calls it — products in, a document out — and the
// document is what gets asserted on: it is a PDF, a short list stays on one page, a long
// one spans several, and a Preview product's status reaches the page as the word Preview.

import zlib from 'zlib';
import { describe, expect, it } from 'vitest';
import type {
  MetalProductWithMaterials,
  MaterialTypeWithSizes,
  ProductMaterialSizeRow,
} from './db.ts';
import { buildProductsPdf } from './pdfProductsCatalog.ts';

const size: ProductMaterialSizeRow = {
  id: 1,
  material_id: 1,
  price_per_lf_cents: 350,
  width_in: 2,
  gauge: '24',
  length_ft: 10,
  sort_order: 0,
  created_at: '2026-11-01',
};

function materialType(
  index: number,
  name: string,
  sizes: number,
  over: Partial<MaterialTypeWithSizes> = {}
): MaterialTypeWithSizes {
  return {
    id: index,
    product_id: 1,
    name,
    price_per_lf_cents: 510 + index,
    width_in: null,
    gauge: null,
    length_ft: null,
    sort_order: index,
    created_at: '2026-11-01',
    sizes: Array.from({ length: sizes }, (_, s) => ({
      ...size,
      id: index * 10 + s,
      material_id: index,
    })),
    ...over,
  };
}

function product(index: number, over: Partial<MetalProductWithMaterials> = {}): MetalProductWithMaterials {
  return {
    id: index + 1,
    name: `Product ${index + 1}`,
    image_path: null,
    material_type: null,
    price_per_lf_cents: 500,
    is_available: 1,
    sort_order: index,
    created_at: '2026-11-01',
    materials: [materialType(index + 1, 'Aluminum', 1)],
    ...over,
  };
}

/** Page count read from the produced document, not from how it was drawn. */
function pageCount(pdf: Buffer): number {
  return (pdf.toString('latin1').match(/\/Type \/Page[^s]/g) ?? []).length;
}

// --- Reading the words the document actually drew --------------------------------------------
//
// PDFKit draws embedded text as subset glyph ids inside `TJ` arrays, with a `ToUnicode`
// CMap per font mapping each id back to what it says. Walking pages, fonts and content
// streams therefore recovers the printed words from the bytes alone.

function objectBody(pdf: Buffer, id: number): string {
  const match = pdf
    .toString('latin1')
    .match(new RegExp(`\\b${id} 0 obj([\\s\\S]*?)endobj`));
  return match?.[1] ?? '';
}

function inflatedStream(pdf: Buffer, id: number): string | null {
  const raw = pdf.toString('latin1');
  const header = raw.match(new RegExp(`\\b${id} 0 obj`));
  const streamAt = raw.indexOf('stream', header?.index ?? -1);
  if (!header || streamAt < 0) return null;
  const start = streamAt + 'stream'.length + (raw[streamAt + 6] === '\r' ? 2 : 1);
  const end = raw.indexOf('endstream', start);
  try {
    return zlib.inflateSync(pdf.subarray(start, end)).toString('latin1');
  } catch {
    return null;
  }
}

/** A font's `ToUnicode` CMap: glyph id → the text it prints. */
function toUnicode(pdf: Buffer, fontObjectId: number): Map<number, string> {
  const body = objectBody(pdf, fontObjectId);
  const toUnicodeRef = body.match(/\/ToUnicode (\d+) 0 R/);
  const map = new Map<number, string>();
  if (!toUnicodeRef) return map;
  const cmap = inflatedStream(pdf, Number(toUnicodeRef[1]));
  if (!cmap) return map;

  const glyph = (hex: string): string => {
    // UTF-16BE code units, possibly a surrogate pair.
    const units: number[] = [];
    for (let i = 0; i + 3 < hex.length + 1 && hex.length >= 4; i += 4) {
      units.push(parseInt(hex.slice(i, i + 4), 16));
    }
    return String.fromCharCode(...units);
  };

  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      map.set(parseInt(pair[1], 16), glyph(pair[2]));
    }
  }
  for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const range of block[1].matchAll(
      /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]*)\])/g
    )) {
      const lo = parseInt(range[1], 16);
      const hi = parseInt(range[2], 16);
      if (range[4] !== undefined) {
        const codes = [...range[4].matchAll(/<([0-9a-fA-F]+)>/g)];
        for (let g = lo; g <= hi && g - lo < codes.length; g++) {
          map.set(g, glyph(codes[g - lo][1]));
        }
      } else if (range[3] !== undefined) {
        const base = parseInt(range[3], 16);
        for (let g = lo; g <= hi; g++) map.set(g, String.fromCharCode(base + (g - lo)));
      }
    }
  }
  return map;
}

/** Every word the document drew, page by page, read back through its own CMaps. */
function printedText(pdf: Buffer): string[] {
  const raw = pdf.toString('latin1');
  const pages: string[] = [];

  for (const page of raw.matchAll(/\d+ 0 obj\s*<<[^]*?\/Type \/Page\b[^]*?>>/g)) {
    const body = page[0];
    const contentsRef = body.match(/\/Contents (\d+) 0 R/);
    const content = contentsRef ? inflatedStream(pdf, Number(contentsRef[1])) : null;
    if (!content) continue;

    // The page's fonts by name, each resolved to its glyph map.
    const resourcesRef = body.match(/\/Resources (\d+) 0 R/);
    const resources = resourcesRef ? objectBody(pdf, Number(resourcesRef[1])) : body;
    const fontDict = resources.match(/\/Font <<([\s\S]*?)>>/)?.[1] ?? '';
    const fonts = new Map<string, Map<number, string>>();
    for (const font of fontDict.matchAll(/\/(F\d+) (\d+) 0 R/g)) {
      fonts.set(font[1], toUnicode(pdf, Number(font[2])));
    }

    let current: Map<number, string> | undefined;
    let text = '';
    for (const op of content.matchAll(
      /\/(F\d+)\s+[\d.]+\s+Tf|\[([\s\S]*?)\]\s*TJ/g
    )) {
      if (op[1]) {
        current = fonts.get(op[1]);
      } else if (op[2] !== undefined && current) {
        for (const hex of op[2].matchAll(/<([0-9a-fA-F\s]+)>/g)) {
          const ids = hex[1].replace(/\s/g, '');
          for (let i = 0; i + 4 <= ids.length; i += 4) {
            const glyph = current.get(parseInt(ids.slice(i, i + 4), 16));
            if (glyph) text += glyph;
          }
        }
      }
    }
    pages.push(text);
  }
  return pages;
}

describe('the Products catalog', () => {
  it('is a PDF', async () => {
    const pdf = await buildProductsPdf([product(0, { name: 'Fascia' })]);
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('keeps a short list on one page', async () => {
    const pdf = await buildProductsPdf([
      product(0, { name: 'Fascia' }),
      product(1, { name: 'Downpipes', is_available: 0 }),
      product(2, { name: 'Soffit' }),
    ]);
    expect(pageCount(pdf)).toBe(1);
  });

  it('still renders an empty list', async () => {
    const pdf = await buildProductsPdf([]);
    expect(pageCount(pdf)).toBe(1);
  });

  it('spans more than one page for a long list', async () => {
    const products = Array.from({ length: 40 }, (_, i) =>
      product(i, {
        materials: [
          materialType(i * 3 + 1, 'Aluminum', 2),
          materialType(i * 3 + 2, 'Metal', 1),
          materialType(i * 3 + 3, 'Wood', 3),
        ],
      })
    );
    const pdf = await buildProductsPdf(products);
    const pages = printedText(pdf);
    expect(pageCount(pdf)).toBe(pages.length);
    expect(pages.length).toBeGreaterThan(1);
    // Continuation pages carry the repeated table head and the page footer.
    expect(pages[1]).toContain('MATERIAL TYPE');
    expect(pages[1]).toMatch(/Page 2 of \d+/);
  });

  it("prints a Preview product's status as the word Preview", async () => {
    const pdf = await buildProductsPdf([
      product(0, { name: 'Future Fascia', materials: [], price_per_lf_cents: 700 }),
    ]);
    const text = printedText(pdf).join('\n');
    expect(text).toContain('Preview');
    expect(text).toContain('No material types');
    expect(text).not.toContain('Available');
    expect(text).not.toContain('Unavailable');
  });
});

