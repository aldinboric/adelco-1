// A Product says how it is sold, and the catalog records it. Every Product the catalog already
// held was sold by the foot, so the column arrives carrying that: nothing in the catalog starts
// behaving differently until someone opens a Product and chooses otherwise (ADR-0011).

import Database from 'better-sqlite3';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let db: Database.Database;
let closeDb: typeof import('./db.ts').closeDb;
let initSchema: typeof import('./db.ts').initSchema;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adelco-product-unit-'));

beforeAll(async () => {
  // The database module reads the data directory once, at import.
  process.env.ADELCO_DATA_DIR = dataDir;
  const dbModule = await import('./db.ts');
  closeDb = dbModule.closeDb;
  initSchema = dbModule.initSchema;
  db = dbModule.getDb();
});

afterAll(() => {
  closeDb();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function columnNames(database: Database.Database, table: string): string[] {
  return (database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
    (column) => column.name
  );
}

/** A table's own DDL: how the rebuild's having-a-turn is read back, not how it is drawn. */
function tableSql(database: Database.Database, table: string): string {
  return (
    (database
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(table) as { sql: string } | undefined)?.sql ?? ''
  );
}

/** The `metal_products` table exactly as the build before the Unit created it. */
const PRODUCTS_BEFORE_UNIT = `
  CREATE TABLE metal_products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    image_path TEXT,
    material_type TEXT,
    price_per_lf_cents INTEGER NOT NULL CHECK (price_per_lf_cents >= 0),
    is_available INTEGER NOT NULL DEFAULT 1,
    is_component INTEGER NOT NULL DEFAULT 0,
    all_colors INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );`;

/** The `metal_products` table exactly as the build before square feet created it. */
function productsTableBeforeSquareFeet(table: string): string {
  return `
  CREATE TABLE ${table} (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    image_path TEXT,
    unit TEXT DEFAULT 'lf' CHECK (unit IN ('lf', 'qty', 'lbs')),
    material_type TEXT,
    price_per_lf_cents INTEGER NOT NULL CHECK (price_per_lf_cents >= 0),
    is_available INTEGER NOT NULL DEFAULT 1,
    is_component INTEGER NOT NULL DEFAULT 0,
    all_colors INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );`;
}

describe('the Unit a fresh catalog is born able to hold', () => {
  it('gives every Product a Unit, defaulting to the foot it has always been sold by', () => {
    expect(columnNames(db, 'metal_products')).toContain('unit');
    const now = new Date().toISOString();
    expect(() =>
      db
        .prepare(
          'INSERT INTO metal_products (name, price_per_lf_cents, is_available, sort_order, created_at) VALUES (?, 0, 1, 0, ?)'
        )
        .run('Unstated Unit', now)
    ).not.toThrow();
    expect(db.prepare("SELECT unit FROM metal_products WHERE name = 'Unstated Unit'").get()).toEqual({
      unit: 'lf',
    });
  });

  it('takes the measures a Product can be sold in, and no other', () => {
    const insert = db.prepare(
      'INSERT INTO metal_products (name, price_per_lf_cents, is_available, sort_order, created_at, unit) VALUES (?, 0, 1, 0, ?, ?)'
    );
    const now = new Date().toISOString();
    for (const unit of ['lf', 'sf', 'qty', 'lbs']) {
      expect(() => insert.run(`Sold in ${unit}`, now, unit), `unit ${unit}`).not.toThrow();
    }
    expect(() => insert.run('Sold by the inch', now, 'inches')).toThrow(/CHECK/i);
  });
});

describe('a catalog the previous build left behind', () => {
  it('gives every Product the foot it was sold by, and leaves the rest of its row alone', () => {
    const oldDb = new Database(':memory:');
    oldDb.exec(`${PRODUCTS_BEFORE_UNIT}
      INSERT INTO metal_products (name, material_type, price_per_lf_cents, is_available, is_component, all_colors, sort_order, created_at)
        VALUES ('Fascia', 'Aluminum', 500, 1, 0, 1, 0, '2026-11-20T00:00:00.000Z');
      INSERT INTO metal_products (name, material_type, price_per_lf_cents, is_available, is_component, all_colors, sort_order, created_at)
        VALUES ('Bracket', 'Steel', 310, 1, 1, 0, 1, '2026-11-21T00:00:00.000Z');
    `);

    initSchema(oldDb);

    expect(oldDb.prepare('SELECT name, unit, price_per_lf_cents, is_component FROM metal_products ORDER BY id ASC').all())
      .toEqual([
        { name: 'Fascia', unit: 'lf', price_per_lf_cents: 500, is_component: 0 },
        { name: 'Bracket', unit: 'lf', price_per_lf_cents: 310, is_component: 1 },
      ]);

    oldDb.close();
  });

  it('is brought up to date once, and opening it again changes nothing', () => {
    const oldDb = new Database(':memory:');
    oldDb.exec(`${PRODUCTS_BEFORE_UNIT}
      INSERT INTO metal_products (name, price_per_lf_cents, is_available, sort_order, created_at)
        VALUES ('Downpipes', 0, 1, 0, '2026-11-22T00:00:00.000Z');
    `);

    initSchema(oldDb);
    // A Product that chose Pieces keeps its choice when the database is opened again.
    oldDb.prepare("UPDATE metal_products SET unit = 'qty' WHERE name = 'Downpipes'").run();
    initSchema(oldDb);

    expect(columnNames(oldDb, 'metal_products').filter((name) => name === 'unit')).toHaveLength(1);
    expect(oldDb.prepare("SELECT unit FROM metal_products WHERE name = 'Downpipes'").get()).toEqual({
      unit: 'qty',
    });

    oldDb.close();
  });
});

describe('a catalog written before a Product could be sold by the square foot', () => {
  it('takes the area, and carries every Product, color and part it was holding', () => {
    const oldDb = new Database(':memory:');
    // The catalog as this build writes it, so the families around a Product are the ones a
    // database really has, with one row of each kind hanging off it.
    initSchema(oldDb);
    oldDb.exec(`
      INSERT INTO metal_colors (name, hex_code, price_per_lf_cents, is_available, sort_order, created_at)
        VALUES ('Charcoal', '#333333', 100, 1, 0, '2026-11-23T00:00:00.000Z');
      INSERT INTO metal_products (name, unit, price_per_lf_cents, is_available, is_component, all_colors, sort_order, created_at)
        VALUES ('Fascia', 'lf', 500, 1, 0, 0, 0, '2026-11-23T00:00:00.000Z');
      INSERT INTO metal_products (name, unit, price_per_lf_cents, is_available, is_component, all_colors, sort_order, created_at)
        VALUES ('Bracket', 'qty', 310, 1, 1, 1, 1, '2026-11-23T00:00:00.000Z');
      INSERT INTO product_colors (product_id, color_id, sort_order, created_at)
        VALUES (1, 1, 0, '2026-11-23T00:00:00.000Z');
      INSERT INTO product_materials (product_id, name, price_per_lf_cents, sort_order, created_at)
        VALUES (1, 'Aluminum', 500, 0, '2026-11-23T00:00:00.000Z');
      INSERT INTO product_material_sizes (material_id, price_per_lf_cents, width_in, gauge, sort_order, created_at)
        VALUES (1, 620, 12, '24', 0, '2026-11-23T00:00:00.000Z');
      INSERT INTO product_components (parent_product_id, component_product_id, sort_order, created_at)
        VALUES (1, 2, 0, '2026-11-23T00:00:00.000Z');
    `);

    // Then hand the Product table back the shape that build left it in: the same rows, under a
    // CHECK that refuses an area.
    oldDb.pragma('foreign_keys = OFF');
    oldDb.exec(productsTableBeforeSquareFeet('metal_products_previous'));
    oldDb.exec(`
      INSERT INTO metal_products_previous (id, name, unit, price_per_lf_cents, is_available, is_component, all_colors, sort_order, created_at)
        SELECT id, name, unit, price_per_lf_cents, is_available, is_component, all_colors, sort_order, created_at FROM metal_products;
      DROP TABLE metal_products;
      ALTER TABLE metal_products_previous RENAME TO metal_products;
    `);
    expect(() =>
      oldDb.prepare("UPDATE metal_products SET unit = 'sf' WHERE name = 'Fascia'").run()
    ).toThrow(/CHECK/i);

    // Opened the way the app opens a catalog, with foreign keys on: the rebuild has to keep the
    // children through its own drop of this table, which a cascade would take with it.
    oldDb.pragma('foreign_keys = ON');
    initSchema(oldDb);

    // Opening it widens the CHECK to the area, and nothing it held moved: the Unit each
    // Product was declared in, the color it offers, its Material Type with its Size, and the
    // part it carries.
    expect(() =>
      oldDb.prepare("UPDATE metal_products SET unit = 'sf' WHERE name = 'Fascia'").run()
    ).not.toThrow();
    expect(oldDb.prepare('SELECT name, unit, is_component FROM metal_products ORDER BY id ASC').all())
      .toEqual([
        { name: 'Fascia', unit: 'sf', is_component: 0 },
        { name: 'Bracket', unit: 'qty', is_component: 1 },
      ]);
    expect(oldDb.prepare('SELECT COUNT(*) AS held FROM product_colors').get()).toEqual({ held: 1 });
    expect(oldDb.prepare('SELECT name FROM product_materials ORDER BY id ASC').all()).toEqual([
      { name: 'Aluminum' },
    ]);
    expect(oldDb.prepare('SELECT COUNT(*) AS held FROM product_material_sizes').get()).toEqual({
      held: 1,
    });
    expect(
      oldDb.prepare('SELECT parent_product_id, component_product_id FROM product_components').all()
    ).toEqual([{ parent_product_id: 1, component_product_id: 2 }]);

    // The setting the app opens with is the one the rebuild leaves behind.
    expect(oldDb.pragma('foreign_keys', { simple: true })).toBe(1);

    // And it has had its turn: opening the database again changes nothing.
    const rebuilt = tableSql(oldDb, 'metal_products');
    initSchema(oldDb);
    expect(tableSql(oldDb, 'metal_products')).toBe(rebuilt);

    oldDb.close();
  });
});
