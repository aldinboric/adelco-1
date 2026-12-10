// The builder is called as the route calls it — products in, a document out — and the
// document is what gets asserted on: it is a PDF, a short list stays on one page, a long
// one spans several, and a Preview product's status reaches the page as the word Preview.

import { describe, expect, it } from 'vitest';
import { documentPage, documentFonts, documentSizes, documentTable, pageFooterLabel } from '../shared/documentStyle.ts';
import type {
  MetalProductWithMaterials,
  MaterialTypeWithSizes,
  ProductMaterialSizeRow,
} from './db.ts';
import { buildProductsPdf } from './pdfProductsCatalog.ts';
import { createDocument } from './pdfDocument.ts';
import { pageCount, paintedRects, printedText, runsBelow, textRuns } from './testPdfText.ts';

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
    unit: 'lf',
    material_type: null,
    price_per_lf_cents: 500,
    is_available: 1,
    is_component: 0,
    all_colors: 1,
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
    // Continuation pages carry the repeated table head, the page footer counting every page,
    // and the header the first page carries: the lockup, the title and the generated date.
    expect(pages[1]).toContain('Material Type');
    pages.forEach((page, i) => {
      expect(page).toContain(pageFooterLabel(i + 1, pages.length));
      expect(page).toContain('AdelCo Inc.');
      expect(page).toContain('WhatsApp: (604) 369 9634');
      expect(page).toContain('PRODUCTS CATALOG');
      expect(page).toMatch(/Generated: \d{4}-\d{2}-\d{2}/);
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

  it('heads its money column Price, and says what each figure is per', async () => {
    const pdf = await buildProductsPdf([
      product(0, { name: 'Fascia', materials: [materialType(1, 'Aluminum', 1)] }),
      product(1, { name: 'Brackets', unit: 'qty', materials: [materialType(2, 'Steel', 1)] }),
      // A Product whose Price is the legacy product-level figure carries its Unit too.
      product(2, { name: 'Weights', unit: 'qty', materials: [], price_per_lf_cents: 425 }),
    ]);
    const text = printedText(pdf).join('\n');

    // The column is money, and each figure says what it is per, since Products differ.
    expect(text).toContain('Price');
    expect(text).not.toContain('Price / lf');
    expect(text).toContain('Aluminum: $5.11/lf');
    expect(text).toContain('Steel: $5.12/pc');
    expect(text).toContain('$4.25/pc');
  });

  it('sets the Price column in the table’s body cut, no heavier than the cells beside it', async () => {
    const pdf = await buildProductsPdf([
      product(0, { name: 'Fascia', materials: [materialType(1, 'Aluminum', 1)] }),
    ]);
    const runs = textRuns(pdf).flat();
    const price = runs.find((run) => run.text === 'Aluminum: $5.11/lf');

    expect(price, 'Aluminum: $5.11/lf').toBeDefined();
    expect(price!.family).toBe(documentFonts.body);
    expect(price!.size).toBe(documentSizes.tableBody);
  });

  it('says a pounds Product’s figure is per lb, so a weight is not read as a length', async () => {
    const pdf = await buildProductsPdf([
      product(0, { name: 'Steel Plate', unit: 'lbs', materials: [materialType(1, 'Steel', 1)] }),
    ]);
    const text = printedText(pdf).join('\n');

    expect(text).toContain('Steel: $5.11/lb');
    expect(text).not.toContain('$5.11/lf');
  });

  it('marks a Fixed Price Product’s figure as fixed, so a flat amount is not read as a rate', async () => {
    const pdf = await buildProductsPdf([
      // No Unit at all: the Product is Fixed Price, and its figure says so instead of carrying
      // a suffix nobody could name (ADR-0011).
      product(0, { name: 'Installation', unit: null, materials: [materialType(1, 'Standard', 0)] }),
      product(1, { name: 'Fascia', materials: [materialType(2, 'Aluminum', 1)] }),
    ]);
    const text = printedText(pdf).join('\n');

    expect(text).toContain('Standard: $5.11 fixed');
    // The measured Product keeps its suffix, so the two are told apart at a glance.
    expect(text).toContain('Aluminum: $5.12/lf');
    expect(text).not.toContain('$5.11/');
  });

  it('keeps a Product with more Material Types than a page holds inside the bottom margin', async () => {    // The row grows to fit its cells but never past the page: the cell text is cut to the
    // band and ellipsised instead of running under the footer.
    const manyMaterials = Array.from({ length: 40 }, (_, i) =>
      materialType(i + 1, `Material ${i + 1}`, 6)
    );
    const pdf = await buildProductsPdf([
      product(0, { name: 'Everything', materials: manyMaterials }),
    ]);
    expect(runsBelow(pdf, documentPage.margin)).toEqual([]);
  });

  it('lines the thumbnails up on one left edge, each name centred in the same box', async () => {
    // Two Products whose names are different lengths. Measured row by row, each row's block is
    // as wide as its own name, so the shorter one sets its thumbnail further right and the
    // tiles step down the column — the Customer Quote's Product column sets them on one
    // geometry instead, and this catalog reads the same.
    const pdf = await buildProductsPdf([
      product(0, { name: 'Fascia' }),
      product(1, { name: 'Soffit Vented Aluminium' }),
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
    expect(centreOf('Fascia')).toBeCloseTo(centreOf('Soffit Vented Aluminium'), 2);
  });
});

