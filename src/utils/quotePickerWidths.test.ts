import { describe, expect, it } from 'vitest';
import type {
  MetalColor,
  MetalProduct,
  ProductMaterial,
  ProductMaterialSize,
  Service,
} from '../types';
import {
  pickerWidthFloors,
  productPickerLabel,
  servicePickerLabel,
  servicePickerWidthFloors,
} from './quotePickerWidths.ts';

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

/** A Service as the catalog returns it; every field the floors read is stated here. */
function service(over: Partial<Service> & Pick<Service, 'id' | 'name'>): Service {
  return {
    image_path: null,
    type: 'inclusive',
    unit: 'ea',
    price_cents: 25_000,
    is_available: 1,
    sort_order: 0,
    created_at: '',
    charges: [],
    ...over,
  };
}

/** A measure-charged Service, its Charges in schedule order. */
function measuredService(
  id: number,
  name: string,
  unit: Service['unit'],
  charges: Array<{ ceiling: number; price: number }>
): Service {
  return service({
    id,
    name,
    unit,
    price_cents: null,
    charges: charges.map((charge, index) => ({
      id: index + 1,
      service_id: id,
      ceiling_qty: charge.ceiling,
      price_cents: charge.price,
      sort_order: index,
      created_at: '',
    })),
  });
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

describe("a Service's line in its picker", () => {
  it('names it with the one Price an Each Service charges', () => {
    expect(servicePickerLabel(service({ id: 1, name: 'Wall Washing' }))).toBe(
      'Wall Washing ($250.00/ea)'
    );
  });

  it('names the least a measure-charged Service asks', () => {
    expect(
      servicePickerLabel(
        measuredService(2, 'Power Wash', 'sf', [
          { ceiling: 1000, price: 15_000 },
          { ceiling: 1500, price: 28_000 },
        ])
      )
    ).toBe('Power Wash (from $150.00)');
  });
});

describe('what the Service table pickers ask their columns for', () => {
  it('takes the longest choice each picker can show', () => {
    const services = [
      service({ id: 1, name: 'Wall Washing' }),
      service({ id: 2, name: 'Gutter Cleaning', price_cents: 18_000 }),
      measuredService(3, 'Power Wash', 'sf', [
        { ceiling: 1000, price: 15_000 },
        { ceiling: 1500, price: 28_000 },
      ]),
    ];

    // The Charge picker lives in the Quantity column and states the range alone, with no amount
    // beside it (ADR-0027); an Each Service names no range and asks the column for nothing.
    expect(servicePickerWidthFloors(services)).toEqual({
      service: 'Gutter Cleaning ($180.00/ea)',
      quantity: '1000 – 1500 sf',
    });
  });

  it('asks for nothing where a picker offers nothing', () => {
    expect(servicePickerWidthFloors([])).toEqual({ service: '', quantity: '' });
  });
});
