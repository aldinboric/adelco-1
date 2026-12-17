/**
 * What a Product row bills, and why it refuses — read at the seam both tables use: the rows come
 * back priced and already told what is wrong with them, so a test states the catalog and the
 * quote as the app holds them, and reads the answer the table would draw.
 *
 * The screen the seller sees is covered in `CustomerQuoteView.pricing.test.tsx`; what is settled
 * here is the row arithmetic itself, including the rows no screen can easily reach.
 */

import { describe, expect, it } from 'vitest';
import type { MetalColor, MetalProduct, ProductMaterial, QuoteDraftProductLine } from '../types';
import { computeProductRows, productRowRefusal, type ProductRowCatalog } from './productRows';

const STAMP = '2026-03-15T00:00:00.000Z';

/** One Material Type as the catalog returns it, with the Sizes a Size picker would offer. */
function materialType(
  id: number,
  name: string,
  price: number,
  sizes: Array<{ id: number; price: number; length: number }> = [],
  productId = 1
): ProductMaterial {
  return {
    id,
    product_id: productId,
    name,
    price_per_lf_cents: price,
    width_in: null,
    gauge: null,
    length_ft: null,
    sort_order: 0,
    created_at: STAMP,
    sizes: sizes.map((size, index) => ({
      id: size.id,
      material_id: id,
      price_per_lf_cents: size.price,
      width_in: 5,
      gauge: '26',
      length_ft: size.length,
      sort_order: index,
      created_at: STAMP,
    })),
  };
}

function product(over: Partial<MetalProduct> & Pick<MetalProduct, 'id' | 'name'>): MetalProduct {
  return {
    image_path: null,
    unit: 'lf',
    material_type: null,
    price_per_lf_cents: 0,
    is_available: 1,
    is_component: 0,
    all_colors: 1,
    sort_order: 0,
    created_at: STAMP,
    materials: [],
    component_ids: [],
    color_ids: [],
    ...over,
  };
}

const charcoal: MetalColor = {
  id: 21,
  name: 'Charcoal Slate',
  hex_code: '#36414C',
  price_per_lf_cents: 0,
  is_available: 1,
  sort_order: 0,
  created_at: STAMP,
  product_count: 0,
};

/** Fascia, priceable in Aluminum at $5.00 a foot — the shape ADR-0003's copy is priced from. */
const fascia = product({
  id: 1,
  name: 'Fascia',
  unit: 'lf',
  materials: [
    materialType(11, 'Aluminum', 500, [{ id: 111, price: 500, length: 5 }]),
    materialType(12, 'Steel', 650, [{ id: 121, price: 650, length: 5 }]),
  ],
  component_ids: [2],
});

/** The Brackets a Fascia line supplies, sold by the piece at $1.25. */
const brackets = product({
  id: 2,
  name: 'Brackets',
  unit: 'qty',
  is_component: 1,
  materials: [materialType(21, 'Steel', 125, [], 2)],
});

/** A Product that declares no Material Types at all: a Preview, with nothing to price from. */
const preview = product({ id: 6, name: 'Ribbed Roof Panel', unit: 'lf', materials: [] });

const catalog: ProductRowCatalog = {
  productById: new Map([
    [fascia.id, fascia],
    [brackets.id, brackets],
    [preview.id, preview],
  ]),
  colorById: new Map([[charcoal.id, charcoal]]),
  colors: [charcoal],
  availableColors: [charcoal],
};

/** One Product Line as a Copied Quote brings it back: the choices it was sold with. */
function copiedLine(over: Partial<QuoteDraftProductLine> = {}): QuoteDraftProductLine {
  return {
    kind: 'product',
    rowKey: 'copied-1',
    product_id: 1,
    material_type: 'Aluminum',
    sizeResolution: { size_id: 111, sizeIssue: null, fallbackSizeLabel: null },
    color_id: 21,
    quantity_input: '10',
    note_input: '',
    components: [],
    ...over,
  };
}

/** The one row a single-Line quote computes, with the refusal it states. */
function computeOneRow(
  line: QuoteDraftProductLine,
  over: ProductRowCatalog = catalog
): { row: ReturnType<typeof computeProductRows>[number]; refusal: string | null } {
  const [row] = computeProductRows([line], over);
  return { row, refusal: productRowRefusal(row, { withoutQuantityAndNotes: false }) };
}

describe('a Product row, read against the catalog it names', () => {
  it('re-prices an unrenamed copy at today’s Price, with nothing flagged (ADR-0003)', () => {
    const { row, refusal } = computeOneRow(copiedLine());

    expect(row.hasMaterialIssue).toBe(false);
    expect(row.basePriceCents).toBe(500);
    // 10 lf at $5.00 a foot.
    expect(row.lineTotalCents).toBe(5_000);
    expect(refusal).toBeNull();
  });

  it('flags a Material Type the catalog renamed, prices nothing from it, and names the old label', () => {
    // The quote was issued on Aluminum; the catalog now calls that Material Type Steel, so the
    // name the copy carries matches nothing the Product offers.
    const { row, refusal } = computeOneRow(copiedLine({ material_type: 'Aluminum' }), {
      ...catalog,
      productById: new Map([
        [
          fascia.id,
          { ...fascia, materials: [materialType(12, 'Steel', 650, [{ id: 121, price: 650, length: 5 }])] },
        ],
      ]),
    });

    expect(row.hasMaterialIssue).toBe(true);
    // No guesswork: a Material Type nobody offers is not priced from the Product's legacy Price,
    // nor from the Price the quote was issued at.
    expect(row.basePriceCents).toBeNull();
    expect(row.lineTotalCents).toBe(0);
    expect(refusal).toBe(
      'Material Type "Aluminum" is no longer offered - please select a replacement.'
    );
  });

  it('asks for a Material Type when the row names none', () => {
    const { row, refusal } = computeOneRow(copiedLine({ material_type: '' }));

    expect(row.hasMaterialIssue).toBe(true);
    expect(refusal).toBe('Please select a Material Type.');
  });

  it('refuses a renamed Material Type on a Component once, in the Component’s name', () => {
    // The Component was sold on Steel; the catalog renamed its own Material Type since.
    const { row, refusal } = computeOneRow(
      copiedLine({
        components: [
          {
            product_id: 2,
            material_type: 'Galvanized',
            size_id: null,
            color_id: 21,
            quantity_input: '40',
            in_total: true,
          },
        ],
      })
    );

    // The Line's own Material Type still matches, so no flag reaches the row that carries it.
    expect(row.hasMaterialIssue).toBe(false);
    expect(row.components[0].priceable).toBe(false);
    // One rename, one sentence — and it names the part the seller corrects.
    expect(refusal).toContain('Component "Brackets"');
    expect(refusal?.match(/Material Type/g) ?? []).toHaveLength(1);
  });

  it('never flags a Product that declares no Material Types, and refuses it for its own reason', () => {
    // A Preview has no Material Types to choose, so "nothing chosen" is not a gap in the row.
    const { row, refusal } = computeOneRow(
      copiedLine({
        product_id: 6,
        material_type: '',
        sizeResolution: { size_id: null, sizeIssue: null, fallbackSizeLabel: null },
      })
    );

    expect(row.hasMaterialIssue).toBe(false);
    // A Preview is refused for being a Preview, not for a Material Type it never offered.
    expect(refusal).toBe('Please select an available product.');
  });
});
