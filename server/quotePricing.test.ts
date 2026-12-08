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
let bracketsId: number;
let bracketSizeId: number;
let weightedId: number;
let fixedPriceId: number;
let fixedPriceSizeId: number;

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

  // Brackets: a Product marked as a Component, sold on its own too, with its own Material
  // Type and a Size priced apart from the Type's general Price. The Fascia declares it, so
  // it is the one part a quote may attach to a Fascia Line (ADR-0005).
  bracketsId = Number(
    db
      .prepare(
        'INSERT INTO metal_products (name, image_path, price_per_lf_cents, is_available, is_component, sort_order, created_at, unit) VALUES (?, NULL, ?, 1, 1, 3, ?, ?)'
      )
      .run('Brackets', 0, now, 'qty').lastInsertRowid
  );
  const bracketMaterialId = Number(
    db
      .prepare(
        `INSERT INTO product_materials (product_id, name, price_per_lf_cents, sort_order, created_at)
         VALUES (?, 'Steel', 100, 0, ?)`
      )
      .run(bracketsId, now).lastInsertRowid
  );
  bracketSizeId = Number(
    db
      .prepare(
        `INSERT INTO product_material_sizes (material_id, price_per_lf_cents, width_in, gauge, length_ft, sort_order, created_at)
         VALUES (?, 125, 3, '24', NULL, 0, ?)`
      )
      .run(bracketMaterialId, now).lastInsertRowid
  );
  db.prepare(
    'INSERT INTO product_components (parent_product_id, component_product_id, sort_order, created_at) VALUES (?, ?, 0, ?)'
  ).run(fasciaWithMaterialId, bracketsId, now);

  // A Product sold by the pound: its Price is read per lb, so a Line of it is a weight.
  weightedId = Number(
    db
      .prepare(
        'INSERT INTO metal_products (name, image_path, price_per_lf_cents, is_available, sort_order, created_at, unit) VALUES (?, NULL, ?, 1, 5, ?, ?)'
      )
      .run('Steel Plate', 0, now, 'lbs').lastInsertRowid
  );
  db.prepare(
    `INSERT INTO product_materials (product_id, name, price_per_lf_cents, sort_order, created_at)
     VALUES (?, 'Steel', 250, 0, ?)`
  ).run(weightedId, now);

  // A Product sold at a flat amount: it declares no Unit at all, which is what Fixed Price is
  // (ADR-0011). Its Material Types carry the Prices, one of them with a Size of its own, so the
  // ladder still decides the figure — the difference is that the figure is the whole total. It
  // is declared as a Component too, since a Component is a Product and may be Fixed Price.
  fixedPriceId = Number(
    db
      .prepare(
        'INSERT INTO metal_products (name, image_path, unit, price_per_lf_cents, is_available, is_component, sort_order, created_at) VALUES (?, NULL, NULL, ?, 1, 1, 4, ?)'
      )
      .run('Installation', 0, now).lastInsertRowid
  );
  db.prepare(
    `INSERT INTO product_materials (product_id, name, price_per_lf_cents, sort_order, created_at)
     VALUES (?, 'Callout', 12000, 0, ?)`
  ).run(fixedPriceId, now);
  // A second Material Type carrying a Size at a Price of its own, so the ladder is exercised
  // on a Fixed Price Product exactly as it is on any other.
  const installationSizedId = Number(
    db
      .prepare(
        `INSERT INTO product_materials (product_id, name, price_per_lf_cents, sort_order, created_at)
         VALUES (?, 'Sized', 12000, 1, ?)`
      )
      .run(fixedPriceId, now).lastInsertRowid
  );
  fixedPriceSizeId = Number(
    db
      .prepare(
        `INSERT INTO product_material_sizes (material_id, price_per_lf_cents, width_in, gauge, length_ft, sort_order, created_at)
         VALUES (?, 15000, 1, NULL, NULL, 0, ?)`
      )
      .run(installationSizedId, now).lastInsertRowid
  );
  db.prepare(
    'INSERT INTO product_components (parent_product_id, component_product_id, sort_order, created_at) VALUES (?, ?, 1, ?)'
  ).run(fasciaWithMaterialId, fixedPriceId, now);
});

afterAll(() => {
  closeDb();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function quoteLine(productId: number, extra: Record<string, unknown> = {}) {
  return {
    product_id: productId,
    color_id: colorId,
    quantity: 10,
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
          quantity: 10,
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

describe("a Line's Unit", () => {
  it("bills in its Product's Unit, whatever Unit the payload claims", () => {
    const { items, totalCents } = validateAndBuildQuoteLines(
      [
        quoteLine(bracketsId, {
          material_type: 'Steel',
          size_id: bracketSizeId,
          quantity: 3,
          // A screen that still offers a choice cannot overrule the catalog (ADR-0011).
          unit: 'lf',
        }),
      ],
      { requireAvailable: true }
    );

    // One catalog Price, read per piece: 3 brackets at $1.25 each is $3.75.
    expect(items[0].unit).toBe('qty');
    expect(items[0].quantity).toBe(3);
    expect(items[0].product_price_per_lf_cents).toBe(125);
    expect(items[0].line_total_cents).toBe(375);
    expect(totalCents).toBe(375);
  });

  it('bills a Product that records no Unit by the foot, exactly as before', () => {
    const { items, totalCents } = validateAndBuildQuoteLines(
      [quoteLine(fasciaWithMaterialId, { material_type: 'Aluminum', size_id: size5x5Id })],
      { requireAvailable: true }
    );

    // 10 lf at $5.00 is $50.00, and the Line says so.
    expect(items[0].unit).toBe('lf');
    expect(items[0].quantity).toBe(10);
    expect(items[0].line_total_cents).toBe(5_000);
    expect(totalCents).toBe(5_000);
  });

  it('bills a Product sold by the pound in pounds, at the weight a scale reads', () => {
    const { items, totalCents } = validateAndBuildQuoteLines(
      [quoteLine(weightedId, { material_type: 'Steel', quantity: 12.5 })],
      { requireAvailable: true }
    );

    // 12.5 lbs at $2.50 a pound is $31.25: a weight takes the decimals a scale shows.
    expect(items[0].unit).toBe('lbs');
    expect(items[0].quantity).toBe(12.5);
    expect(items[0].product_price_per_lf_cents).toBe(250);
    expect(items[0].line_total_cents).toBe(3_125);
    expect(totalCents).toBe(3_125);
  });

  it('reads a Unit the app does not sell in as nothing, since the Product answers for it', () => {
    const { items } = validateAndBuildQuoteLines(
      [
        quoteLine(fasciaWithMaterialId, {
          material_type: 'Aluminum',
          size_id: size5x5Id,
          unit: 'inches',
        }),
      ],
      { requireAvailable: true }
    );

    expect(items[0].unit).toBe('lf');
    expect(items[0].line_total_cents).toBe(5_000);
  });
});

describe('quoting a Fixed Price Product', () => {
  it('charges its Price once, with no quantity involved, and records none', () => {
    const { items, totalCents } = validateAndBuildQuoteLines(
      [quoteLine(fixedPriceId, { material_type: 'Callout', quantity: null })],
      { requireAvailable: true }
    );

    // $120.00 is the whole total of the Line, not a rate: nothing multiplies it.
    expect(items[0].unit).toBeNull();
    expect(items[0].quantity).toBeNull();
    expect(items[0].product_price_per_lf_cents).toBe(12_000);
    expect(items[0].line_total_cents).toBe(12_000);
    expect(totalCents).toBe(12_000);
  });

  it('ignores a quantity a screen sends, so a Copied Quote opens instead of failing', () => {
    // The Product changed how it sells since the quote was issued; the Line must still issue
    // rather than be refused for a quantity it no longer has anywhere to put.
    const { items, totalCents } = validateAndBuildQuoteLines(
      [quoteLine(fixedPriceId, { material_type: 'Callout', quantity: 4 })],
      { requireAvailable: true }
    );

    expect(items[0].quantity).toBeNull();
    expect(items[0].line_total_cents).toBe(12_000);
    expect(totalCents).toBe(12_000);
  });

  it("prices from the chosen Size's Price, exactly as a measured Product does", () => {
    const { items } = validateAndBuildQuoteLines(
      [quoteLine(fixedPriceId, { material_type: 'Sized', size_id: fixedPriceSizeId })],
      { requireAvailable: true }
    );

    // The Size's $150.00 wins over its Material Type's $120.00, read once rather than per foot.
    expect(items[0].product_price_per_lf_cents).toBe(15_000);
    expect(items[0].line_total_cents).toBe(15_000);
    expect(items[0].quantity).toBeNull();
  });

  it('lists a Fixed Price Component, and charges it only when it is Include in Price', () => {
    const component = {
      product_id: fixedPriceId,
      material_type: 'Callout',
      color_id: colorId,
    };
    const fascia = quoteLine(fasciaWithMaterialId, {
      material_type: 'Aluminum',
      size_id: size5x5Id,
      quantity: 10,
    });

    const excluded = validateAndBuildQuoteLines(
      [{ ...fascia, components: [{ ...component }] }],
      { requireAvailable: true }
    );
    // 10 lf of Fascia at $5.00 is $50.00; the installation is listed at its own flat Price
    // and stays out of the Grand Total, as every Component does until it is Include in Price.
    expect(excluded.items[0].components[0].unit).toBeNull();
    expect(excluded.items[0].components[0].quantity).toBeNull();
    expect(excluded.items[0].components[0].line_total_cents).toBe(12_000);
    expect(excluded.totalCents).toBe(5_000);

    const included = validateAndBuildQuoteLines(
      [{ ...fascia, components: [{ ...component, in_total: true }] }],
      { requireAvailable: true }
    );
    expect(included.totalCents).toBe(17_000);
  });
});

describe('a piece count is a count', () => {
  it('refuses a fraction of a piece, which is not something anyone buys', () => {
    expect(() =>
      validateAndBuildQuoteLines(
        [
          quoteLine(bracketsId, {
            material_type: 'Steel',
            size_id: bracketSizeId,
            quantity: 2.5,
          }),
        ],
        { requireAvailable: true }
      )
    ).toThrow('Every quote line billed in pieces must have a whole number of pieces.');
  });

  it('still bills a fraction of a foot, which is what a measuring tape reads', () => {
    const { items } = validateAndBuildQuoteLines(
      [quoteLine(fasciaWithMaterialId, { material_type: 'Aluminum', size_id: size5x5Id, quantity: 2.5 })],
      { requireAvailable: true }
    );
    expect(items[0].unit).toBe('lf');
    expect(items[0].quantity).toBe(2.5);
    expect(items[0].line_total_cents).toBe(1_250);
  });
});

describe('a Line with nothing to bill', () => {
  it('refuses zero and negatives, in whichever Unit its Product sells in', () => {
    const feet = { material_type: 'Aluminum', size_id: size5x5Id };
    const pieces = { material_type: 'Steel', size_id: bracketSizeId };
    const pounds = { material_type: 'Steel' };

    expect(() =>
      validateAndBuildQuoteLines([quoteLine(fasciaWithMaterialId, { ...feet, quantity: 0 })], {
        requireAvailable: true,
      })
    ).toThrow('Every quote line must have linear feet between 0 and 1000000.');
    expect(() =>
      validateAndBuildQuoteLines([quoteLine(bracketsId, { ...pieces, quantity: -3 })], {
        requireAvailable: true,
      })
    ).toThrow('Every quote line must have a piece count between 0 and 1000000.');
    // A weight has no more of a zero than a length does.
    expect(() =>
      validateAndBuildQuoteLines([quoteLine(weightedId, { ...pounds, quantity: 0 })], {
        requireAvailable: true,
      })
    ).toThrow('Every quote line must have a weight in pounds between 0 and 1000000.');
    expect(() =>
      validateAndBuildQuoteLines([quoteLine(weightedId, { ...pounds, quantity: -12.5 })], {
        requireAvailable: true,
      })
    ).toThrow('Every quote line must have a weight in pounds between 0 and 1000000.');
  });
});

describe('a Component on a quote', () => {
  it("prices the Component from its own Material Type and Size, never from the Product's", () => {
    const { items, totalCents } = validateAndBuildQuoteLines(
      [
        quoteLine(fasciaWithMaterialId, {
          material_type: 'Aluminum',
          size_id: size5x5Id,
          quantity: 10,
          components: [
            {
              product_id: bracketsId,
              material_type: 'Steel',
              size_id: bracketSizeId,
              color_id: colorId,
              unit: 'qty',
              quantity: 4,
              in_total: true,
            },
          ],
        }),
      ],
      { requireAvailable: true }
    );

    // The Fascia Line is 10 lf at $5.00, and its own Size never prices the Bracket.
    expect(items[0].line_total_cents).toBe(5_000);
    const component = items[0].components[0];
    expect(component.product_name).toBe('Brackets');
    expect(component.material_type).toBe('Steel');
    expect(component.unit).toBe('qty');
    expect(component.quantity).toBe(4);
    // 4 brackets at the Bracket Size's $1.25 each, billed in pieces.
    expect(component.product_price_per_lf_cents).toBe(125);
    expect(component.line_total_cents).toBe(500);
    expect(totalCents).toBe(5_500);
  });

  it('leaves the Grand Total exactly as it was when the Component is not In Total', () => {
    const component = {
      product_id: bracketsId,
      material_type: 'Steel',
      size_id: bracketSizeId,
      color_id: colorId,
      unit: 'qty' as const,
      quantity: 4,
    };
    const fascia = quoteLine(fasciaWithMaterialId, {
      material_type: 'Aluminum',
      size_id: size5x5Id,
      quantity: 10,
    });

    const productOnly = validateAndBuildQuoteLines([fascia], { requireAvailable: true });
    const withExcluded = validateAndBuildQuoteLines(
      [{ ...fascia, components: [{ ...component }] }],
      { requireAvailable: true }
    );

    // Every Component starts out of the total, so attaching parts never quietly raises a
    // price: the figure is the Product's alone, and the part is still listed.
    expect(withExcluded.items[0].components).toHaveLength(1);
    expect(withExcluded.items[0].components[0].in_total).toBe(false);
    expect(withExcluded.items[0].components[0].line_total_cents).toBe(500);
    expect(withExcluded.totalCents).toBe(productOnly.totalCents);
    expect(withExcluded.totalCents).toBe(5_000);
  });

  it('refuses a Component its Product does not declare, naming both', () => {
    expect(() =>
      validateAndBuildQuoteLines(
        [
          quoteLine(fasciaWithMaterialId, {
            material_type: 'Aluminum',
            size_id: size5x5Id,
            components: [
              {
                product_id: downpipesWithGeneralPriceId,
                material_type: 'Metal',
                size_id: null,
                color_id: colorId,
                unit: 'qty',
                quantity: 1,
              },
            ],
          }),
        ],
        { requireAvailable: true }
      )
    ).toThrow('Product "Fascia" does not declare "Downpipes" as a Component');
  });

  it('refuses a Component of a Component, which is a level deeper than a quote goes', () => {
    expect(() =>
      validateAndBuildQuoteLines(
        [
          quoteLine(fasciaWithMaterialId, {
            material_type: 'Aluminum',
            size_id: size5x5Id,
            components: [
              {
                product_id: bracketsId,
                material_type: 'Steel',
                size_id: bracketSizeId,
                color_id: colorId,
                unit: 'qty',
                quantity: 4,
                components: [
                  {
                    product_id: bracketsId,
                    material_type: 'Steel',
                    size_id: bracketSizeId,
                    color_id: colorId,
                    unit: 'qty',
                    quantity: 2,
                  },
                ],
              },
            ],
          }),
        ],
        { requireAvailable: true }
      )
    ).toThrow('Component "Brackets" cannot carry Components of its own');
  });

  it('refuses a note on a Component, which prints beside a Product and never beside a part', () => {
    expect(() =>
      validateAndBuildQuoteLines(
        [
          quoteLine(fasciaWithMaterialId, {
            material_type: 'Aluminum',
            size_id: size5x5Id,
            components: [
              {
                product_id: bracketsId,
                material_type: 'Steel',
                size_id: bracketSizeId,
                color_id: colorId,
                unit: 'qty',
                quantity: 4,
                note: 'left on site',
              },
            ],
          }),
        ],
        { requireAvailable: true }
      )
    ).toThrow('Component "Brackets" cannot carry a note');
  });

  it('refuses the same part twice, and allows it again with a different Size', () => {
    const bracket = {
      product_id: bracketsId,
      material_type: 'Steel',
      size_id: bracketSizeId,
      color_id: colorId,
      unit: 'qty' as const,
      quantity: 4,
    };
    const fascia = quoteLine(fasciaWithMaterialId, {
      material_type: 'Aluminum',
      size_id: size5x5Id,
    });

    expect(() =>
      validateAndBuildQuoteLines(
        [{ ...fascia, components: [bracket, { ...bracket }] }],
        { requireAvailable: true }
      )
    ).toThrow('Component row 2 (Brackets) repeats an earlier row');

    // The same part in another Size is a different part: two sizes of bracket on one job.
    const anotherSizeId = Number(
      db
        .prepare(
          `INSERT INTO product_material_sizes (material_id, price_per_lf_cents, width_in, gauge, length_ft, sort_order, created_at)
           VALUES ((SELECT id FROM product_materials WHERE product_id = ?), 175, 4, '24', NULL, 1, ?)`
        )
        .run(bracketsId, new Date().toISOString()).lastInsertRowid
    );
    const { items } = validateAndBuildQuoteLines(
      [{ ...fascia, components: [bracket, { ...bracket, size_id: anotherSizeId }] }],
      { requireAvailable: true }
    );

    expect(items[0].components.map((c) => c.product_price_per_lf_cents)).toEqual([125, 175]);
  });
});

describe('the Colors a Product offers (ADR-0009)', () => {
  let bronzeColorId: number;
  let charcoalOnlyProductId: number;
  let noColorProductId: number;

  beforeAll(() => {
    const now = new Date().toISOString();
    bronzeColorId = Number(
      db
        .prepare(
          'INSERT INTO metal_colors (name, hex_code, price_per_lf_cents, is_available, sort_order, created_at) VALUES (?, ?, 0, 1, 1, ?)'
        )
        .run('Bronze', '#8c7853', now).lastInsertRowid
    );

    // A Product that offers Charcoal only: Bronze is sold in the catalog, not on this Product.
    charcoalOnlyProductId = Number(
      db
        .prepare(
          'INSERT INTO metal_products (name, image_path, price_per_lf_cents, is_available, all_colors, sort_order, created_at) VALUES (?, NULL, ?, 1, 0, 2, ?)'
        )
        .run('Soffit', 0, now).lastInsertRowid
    );
    db.prepare(
      `INSERT INTO product_materials (product_id, name, price_per_lf_cents, sort_order, created_at)
       VALUES (?, 'Aluminum', 600, 0, ?)`
    ).run(charcoalOnlyProductId, now);
    db.prepare(
      'INSERT INTO product_colors (product_id, color_id, sort_order, created_at) VALUES (?, ?, 0, ?)'
    ).run(charcoalOnlyProductId, colorId, now);

    // A Product that offers no Colors at all: its Lines carry none.
    noColorProductId = Number(
      db
        .prepare(
          'INSERT INTO metal_products (name, image_path, price_per_lf_cents, is_available, all_colors, sort_order, created_at) VALUES (?, NULL, ?, 1, 0, 3, ?)'
        )
        .run('Trim', 0, now).lastInsertRowid
    );
    db.prepare(
      `INSERT INTO product_materials (product_id, name, price_per_lf_cents, sort_order, created_at)
       VALUES (?, 'Metal', 800, 0, ?)`
    ).run(noColorProductId, now);
  });

  it('refuses a Color the Product does not offer, naming both', () => {
    expect(() =>
      validateAndBuildQuoteLines(
        [quoteLine(charcoalOnlyProductId, { material_type: 'Aluminum', color_id: bronzeColorId })],
        { requireAvailable: true }
      )
    ).toThrow('Color "Bronze" is not offered for product "Soffit".');
  });

  it('refuses a Line with no Color while the Product offers one', () => {
    expect(() =>
      validateAndBuildQuoteLines(
        [quoteLine(charcoalOnlyProductId, { material_type: 'Aluminum', color_id: null })],
        { requireAvailable: true }
      )
    ).toThrow('Every quote line for "Soffit" must have a Color selected.');
  });

  it('issues a Line whose Product offers no Colors without one, and records none', () => {
    const { items } = validateAndBuildQuoteLines(
      [quoteLine(noColorProductId, { material_type: 'Metal', color_id: null })],
      { requireAvailable: true }
    );

    expect(items[0].source_color_id).toBeNull();
    expect(items[0].color_name).toBe('');
    expect(items[0].color_hex).toBe('');
    expect(items[0].line_total_cents).toBe(8000);
  });

  it('refuses a Color on a Line whose Product offers none', () => {
    expect(() =>
      validateAndBuildQuoteLines(
        [quoteLine(noColorProductId, { material_type: 'Metal', color_id: colorId })],
        { requireAvailable: true }
      )
    ).toThrow('Product "Trim" offers no colors, so its line cannot carry one.');
  });
});
