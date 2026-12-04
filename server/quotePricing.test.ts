import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// A throwaway data directory: the modules under test read it on first import, and the
// database it holds is opened and dropped like any other deployment's would be.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adelco-quote-'));
process.env.ADELCO_DATA_DIR = dataDir;

let db: import('better-sqlite3').Database;
let validateAndBuildQuoteLines: typeof import('./validation.ts').validateAndBuildQuoteLines;
let closeDb: typeof import('./db.ts').closeDb;
let colorId: number;
let fasciaWithMaterialId: number;
let aluminumMaterialId: number;
let size5x5Id: number;
let size5x10Id: number;
let downpipesWithGeneralPriceId: number;
let panelWithoutMaterialsId: number;

beforeAll(async () => {
  const dbModule = await import('./db.ts');
  const validation = await import('./validation.ts');
  validateAndBuildQuoteLines = validation.validateAndBuildQuoteLines;
  closeDb = dbModule.closeDb;
  db = dbModule.getDb();

  const now = new Date().toISOString();
  // A Color carries no price, and the column is written as zero (ADR-0007).
  colorId = Number(
    db
      .prepare(
        'INSERT INTO metal_colors (name, hex_code, price_per_lf_cents, is_available, sort_order, created_at) VALUES (?, ?, ?, 1, 0, ?)'
      )
      .run('Charcoal', '#333333', 0, now).lastInsertRowid
  );

  // Fascia with an Aluminum Material Type carrying two Sizes at different Prices.
  fasciaWithMaterialId = Number(
    db
      .prepare(
        'INSERT INTO metal_products (name, image_path, price_per_lf_cents, is_available, sort_order, created_at) VALUES (?, NULL, ?, 1, 0, ?)'
      )
      .run('Fascia', 1200, now).lastInsertRowid
  );
  aluminumMaterialId = Number(
    db
      .prepare(
        `INSERT INTO product_materials (product_id, name, price_per_lf_cents, width_in, gauge, length_ft, sort_order, created_at)
         VALUES (?, 'Aluminum', 500, 5, '26', 5, 0, ?)`
      )
      .run(fasciaWithMaterialId, now).lastInsertRowid
  );
  size5x5Id = Number(
    db
      .prepare(
        `INSERT INTO product_material_sizes (material_id, price_per_lf_cents, width_in, gauge, length_ft, sort_order, created_at)
         VALUES (?, 500, 5, '26', 5, 0, ?)`
      )
      .run(aluminumMaterialId, now).lastInsertRowid
  );
  size5x10Id = Number(
    db
      .prepare(
        `INSERT INTO product_material_sizes (material_id, price_per_lf_cents, width_in, gauge, length_ft, sort_order, created_at)
         VALUES (?, 700, 5, '26', 10, 1, ?)`
      )
      .run(aluminumMaterialId, now).lastInsertRowid
  );

  // A Material Type without Sizes quotes at its own general Price.
  downpipesWithGeneralPriceId = Number(
    db
      .prepare(
        'INSERT INTO metal_products (name, image_path, price_per_lf_cents, is_available, sort_order, created_at) VALUES (?, NULL, ?, 1, 1, ?)'
      )
      .run('Downpipes', 0, now).lastInsertRowid
  );
  db.prepare(
    `INSERT INTO product_materials (product_id, name, price_per_lf_cents, sort_order, created_at)
     VALUES (?, 'Metal', 900, 0, ?)`
  ).run(downpipesWithGeneralPriceId, now);

  // A product with no Material Types at all: a Preview, saved but not sellable.
  panelWithoutMaterialsId = Number(
    db
      .prepare(
        'INSERT INTO metal_products (name, image_path, price_per_lf_cents, is_available, sort_order, created_at) VALUES (?, NULL, ?, 1, 2, ?)'
      )
      .run('Ribbed Roof Panel', 425, now).lastInsertRowid
  );
});

afterAll(() => {
  closeDb();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function quoteLine(productId: number, extra: Record<string, unknown> = {}) {
  return {
    product_id: productId,
    color_id: colorId,
    linear_feet: 10,
    ...extra,
  };
}

describe('quoting a line with a Size selected', () => {
  it("prices the line from the selected Size's Price and stores its Dimensions on the issued line", () => {
    const { items } = validateAndBuildQuoteLines(
      [quoteLine(fasciaWithMaterialId, { material_type: 'Aluminum', size_id: size5x5Id })],
      { requireAvailable: true }
    );

    expect(items[0].material_type).toBe('Aluminum');
    expect(items[0].product_price_per_lf_cents).toBe(500);
    expect(items[0].width_in).toBe(5);
    expect(items[0].gauge).toBe('26');
    expect(items[0].length_ft).toBe(5);
    expect(items[0].line_total_cents).toBe(5000);
  });

  it("prices a second Size of the same Material Type at that Size's own Price", () => {
    const { items } = validateAndBuildQuoteLines(
      [quoteLine(fasciaWithMaterialId, { material_type: 'Aluminum', size_id: size5x10Id })],
      { requireAvailable: true }
    );

    expect(items[0].product_price_per_lf_cents).toBe(700);
    expect(items[0].length_ft).toBe(10);
    expect(items[0].line_total_cents).toBe(7000);
  });

  it('still resolves the Size price when exporting an unissued Customer Quote', () => {
    const { items } = validateAndBuildQuoteLines(
      [quoteLine(fasciaWithMaterialId, { material_type: 'Aluminum', size_id: size5x10Id })],
      { requireAvailable: false }
    );

    expect(items[0].product_price_per_lf_cents).toBe(700);
  });

  it('refuses a line whose Material Type has Sizes but none is selected', () => {
    expect(() =>
      validateAndBuildQuoteLines(
        [quoteLine(fasciaWithMaterialId, { material_type: 'Aluminum', size_id: null })],
        { requireAvailable: true }
      )
    ).toThrow(/size/i);
  });

  it('refuses a Size that belongs to another Material Type', () => {
    db.prepare(
      `INSERT INTO product_materials (product_id, name, price_per_lf_cents, sort_order, created_at)
       VALUES (?, 'Steel', 600, 1, ?)`
    ).run(fasciaWithMaterialId, new Date().toISOString());
    const steelMaterialId = (
      db.prepare('SELECT id FROM product_materials WHERE product_id = ? AND name = ?').get(fasciaWithMaterialId, 'Steel') as { id: number }
    ).id;
    const foreignSizeId = Number(
      db
        .prepare(
          `INSERT INTO product_material_sizes (material_id, price_per_lf_cents, width_in, gauge, length_ft, sort_order, created_at)
           VALUES (?, 600, 4, '24', 8, 0, ?)`
        )
        .run(steelMaterialId, new Date().toISOString()).lastInsertRowid
    );

    expect(() =>
      validateAndBuildQuoteLines(
        [quoteLine(fasciaWithMaterialId, { material_type: 'Aluminum', size_id: foreignSizeId })],
        { requireAvailable: true }
      )
    ).toThrow(/size/i);
  });
});

describe('quoting a Material Type without Sizes', () => {
  it("prices the line from the Material Type's general Price and records no Dimensions", () => {
    const { items } = validateAndBuildQuoteLines(
      [quoteLine(downpipesWithGeneralPriceId, { material_type: 'Metal', size_id: null })],
      { requireAvailable: true }
    );

    expect(items[0].product_price_per_lf_cents).toBe(900);
    expect(items[0].width_in).toBeNull();
    expect(items[0].gauge).toBeNull();
    expect(items[0].length_ft).toBeNull();
    expect(items[0].line_total_cents).toBe(9000);
  });

  it('refuses a Size picked for a Material Type that has none', () => {
    expect(() =>
      validateAndBuildQuoteLines(
        [quoteLine(downpipesWithGeneralPriceId, { material_type: 'Metal', size_id: size5x5Id })],
        { requireAvailable: true }
      )
    ).toThrow(/no sizes/i);
  });
});

describe('a Color that still carries a price', () => {
  it('adds nothing to the Line, which records zero for the Color and the Product as its price', () => {
    // A colour written before Colors stopped carrying money: no Line adds it any more, and
    // the issued Line records zero for the colour and the Product's own figure as the
    // combined price, so old and new rows read through one code path (ADR-0007).
    const legacyColorId = Number(
      db
        .prepare(
          'INSERT INTO metal_colors (name, hex_code, price_per_lf_cents, is_available, sort_order, created_at) VALUES (?, ?, ?, 1, 0, ?)'
        )
        .run('Legacy Slate', '#444444', 250, new Date().toISOString()).lastInsertRowid
    );

    const { items, totalCents } = validateAndBuildQuoteLines(
      [
        {
          product_id: downpipesWithGeneralPriceId,
          color_id: legacyColorId,
          material_type: 'Metal',
          size_id: null,
          linear_feet: 10,
        },
      ],
      { requireAvailable: true }
    );

    expect(items[0].color_price_per_lf_cents).toBe(0);
    expect(items[0].product_price_per_lf_cents).toBe(900);
    expect(items[0].combined_price_per_lf_cents).toBe(900);
    expect(items[0].line_total_cents).toBe(9_000);
    expect(totalCents).toBe(9_000);
  });
});

describe('quoting a Preview product', () => {
  it('refuses a Product that has no Material Types', () => {
    expect(() =>
      validateAndBuildQuoteLines([quoteLine(panelWithoutMaterialsId)], { requireAvailable: true })
    ).toThrow(/no material types/i);
  });

  it('refuses it when exporting an unissued Customer Quote, where Unavailable products are allowed', () => {
    expect(() =>
      validateAndBuildQuoteLines([quoteLine(panelWithoutMaterialsId)], { requireAvailable: false })
    ).toThrow(/no material types/i);
  });
});

describe('a Line billed in pieces', () => {
  it('prices a piece count per piece from the same catalog Price, Additional Costs included', () => {
    const { items, totalCents } = validateAndBuildQuoteLines(
      [
        quoteLine(fasciaWithMaterialId, {
          material_type: 'Aluminum',
          size_id: size5x5Id,
          linear_feet: 3,
          unit: 'qty',
          additional_costs_cents: 2_500,
        }),
      ],
      { requireAvailable: true }
    );

    // One catalog Price, read per piece: 3 pieces at $5.00 is $15.00, and the Additional
    // Costs add $25.00 on top.
    expect(items[0].unit).toBe('qty');
    expect(items[0].linear_feet).toBe(3);
    expect(items[0].product_price_per_lf_cents).toBe(500);
    expect(items[0].line_total_cents).toBe(4_000);
    expect(totalCents).toBe(4_000);
  });

  it('bills a payload that names no Unit in linear feet, exactly as before', () => {
    const { items, totalCents } = validateAndBuildQuoteLines(
      [quoteLine(fasciaWithMaterialId, { material_type: 'Aluminum', size_id: size5x5Id })],
      { requireAvailable: true }
    );

    // 10 lf at $5.00 is $50.00, and the Line says so.
    expect(items[0].unit).toBe('lf');
    expect(items[0].linear_feet).toBe(10);
    expect(items[0].line_total_cents).toBe(5_000);
    expect(totalCents).toBe(5_000);
  });

  it('refuses a Unit the app does not bill in, rather than pricing it as feet', () => {
    expect(() =>
      validateAndBuildQuoteLines(
        [
          quoteLine(fasciaWithMaterialId, {
            material_type: 'Aluminum',
            size_id: size5x5Id,
            unit: 'inches',
          }),
        ],
        { requireAvailable: true }
      )
    ).toThrow('Every quote line must bill in linear feet or in pieces.');
  });
});

describe('a piece count is a count', () => {
  it('refuses a fraction of a piece, which is not something anyone buys', () => {
    expect(() =>
      validateAndBuildQuoteLines(
        [
          quoteLine(fasciaWithMaterialId, {
            material_type: 'Aluminum',
            size_id: size5x5Id,
            linear_feet: 2.5,
            unit: 'qty',
          }),
        ],
        { requireAvailable: true }
      )
    ).toThrow('Every quote line billed in pieces must have a whole number of pieces.');
  });

  it('still bills a fraction of a foot, which is what a measuring tape reads', () => {
    const { items } = validateAndBuildQuoteLines(
      [quoteLine(fasciaWithMaterialId, { material_type: 'Aluminum', size_id: size5x5Id, linear_feet: 2.5 })],
      { requireAvailable: true }
    );
    expect(items[0].unit).toBe('lf');
    expect(items[0].linear_feet).toBe(2.5);
    expect(items[0].line_total_cents).toBe(1_250);
  });
});
