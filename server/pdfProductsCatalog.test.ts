// The builder is called as the route calls it — products in, a document out — and the
// document is what gets asserted on: it is a PDF, a short list stays on one page, a long
// one spans several, and a Preview product's status reaches the page as the word Preview.

import { describe, expect, it } from 'vitest';
import { documentPage, pageFooterLabel } from '../shared/documentStyle.ts';
import type {
  MetalProductWithMaterials,
  MaterialTypeWithSizes,
  ProductMaterialSizeRow,
} from './db.ts';
import { buildProductsPdf } from './pdfProductsCatalog.ts';
import { pageCount, printedText, runsBelow } from './testPdfText.ts';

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
    // Continuation pages carry the repeated table head and the page footer, counting every page.
    expect(pages[1]).toContain('MATERIAL TYPE');
    pages.forEach((page, i) => {
      expect(page).toContain(pageFooterLabel(i + 1, pages.length));
    });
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

  it('keeps a Product with more Material Types than a page holds inside the bottom margin', async () => {
    // The row grows to fit its cells but never past the page: the cell text is cut to the
    // band and ellipsised instead of running under the footer.
    const manyMaterials = Array.from({ length: 40 }, (_, i) =>
      materialType(i + 1, `Material ${i + 1}`, 6)
    );
    const pdf = await buildProductsPdf([
      product(0, { name: 'Everything', materials: manyMaterials }),
    ]);
    expect(runsBelow(pdf, documentPage.margin)).toEqual([]);
  });
});

