import { describe, expect, it } from 'vitest';
import type {
  MetalColor,
  MetalProduct,
  ProductMaterial,
  ProductMaterialSize,
} from '../types';
import { pickerWidthFloors, productPickerLabel } from './quotePickerWidths.ts';

function size(id: number, widthIn: number | null, lengthFt: number | null): ProductMaterialSize {
  return {
    id,
    material_id: 1,
    price_per_lf_cents: 0,
    width_in: widthIn,
    gauge: null,
    length_ft: lengthFt,
    sort_order: 0,
    created_at: '',
  };
}

function material(name: string, priceCents: number, sizes: ProductMaterialSize[] = []): ProductMaterial {
  return {
    id: 1,
    product_id: 1,
    name,
    price_per_lf_cents: priceCents,
    width_in: null,
    gauge: null,
    length_ft: null,
    sort_order: 0,
    created_at: '',
    sizes,
  };
}

function product(name: string, materials: ProductMaterial[], id = 1): MetalProduct {
  return {
    id,
    name,
    image_path: null,
    unit: 'lf',
    material_type: null,
    price_per_lf_cents: 0,
    is_available: 1,
    is_component: 0,
    all_colors: 0,
    sort_order: 0,
    created_at: '',
    materials,
    component_ids: [],
    color_ids: [],
  };
}

function color(name: string, id = 1): MetalColor {
  return {
    id,
    name,
    hex_code: '#000000',
    price_per_lf_cents: 0,
    is_available: 1,
    sort_order: 0,
    created_at: '',
    product_count: 0,
  };
}

describe("a Product's line in its picker", () => {
  it('names it, counts its Material Types and prices it from the cheapest', () => {
    expect(productPickerLabel(product('Outlets (Membrane)', [material('Membrane', 87500), material('Steel', 64000)])))
      .toBe('Outlets (Membrane) (2 materials · from $640.00/lf)');
  });

  it('counts one Material Type in the singular', () => {
    expect(productPickerLabel(product('Fascia', [material('Aluminum', 1200)]))).toBe(
      'Fascia (1 material · from $12.00/lf)'
    );
  });

  it("prices a Product in its own Unit, never in feet by default", () => {
    expect(
      productPickerLabel({ ...product('Brackets', [material('Steel', 900)]), unit: 'qty' })
    ).toBe('Brackets (1 material · from $9.00/pc)');
    expect(
      productPickerLabel({ ...product('Steel Plate', [material('Steel', 511)]), unit: 'lbs' })
    ).toBe('Steel Plate (1 material · from $5.11/lb)');
  });

  it('says a Fixed Price Product is fixed rather than leaving its figure bare', () => {
    expect(
      productPickerLabel({ ...product('Installation', [material('Labour', 25000)]), unit: null })
    ).toBe('Installation (1 material · from $250.00 fixed)');
  });
});

describe('what each picker asks its column for', () => {
  it('takes the longest choice each picker can show', () => {
    const products = [
      product('Fascia', [material('Aluminum', 1200, [size(1, 5, 10)])], 1),
      product('Outlets (Membrane)', [material('Galvanized Steel', 64000, [size(2, 12, 24)])], 2),
    ];
    const colors = [color('Grey', 1), color('Charcoal Grey', 2)];

    expect(pickerWidthFloors(products, colors)).toEqual({
      product: 'Outlets (Membrane) (1 material · from $640.00/lf)',
      materialType: 'Galvanized Steel',
      size: `12" x 24'`,
      color: 'Charcoal Grey',
    });
  });

  it('measures a Size that records no Dimensions by the id its picker falls back to', () => {
    const products = [product('Fascia', [material('Aluminum', 1200, [size(123456, null, null)])])];

    expect(pickerWidthFloors(products, []).size).toBe('#123456');
  });

  it('asks for nothing where a picker offers nothing', () => {
    expect(pickerWidthFloors([], [])).toEqual({
      product: '',
      materialType: '',
      size: '',
      color: '',
    });
  });
});
