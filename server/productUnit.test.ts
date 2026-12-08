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
    for (const unit of ['lf', 'qty', 'lbs']) {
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
