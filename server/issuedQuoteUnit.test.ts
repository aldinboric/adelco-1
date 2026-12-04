// The Unit column arrives on databases that already hold issued quotes, so the migration is
// the part with history behind it: an older build's rows have no Unit at all, and they must
// read back as the footage they were sold as once the column is added.

import Database from 'better-sqlite3';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let db: Database.Database;
let closeDb: typeof import('./db.ts').closeDb;
let initSchema: typeof import('./db.ts').initSchema;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adelco-unit-migration-'));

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

function columnNames(table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
    (column) => column.name
  );
}

describe('the Unit column on issued Lines', () => {
  it('is closed to anything but the two Units a Line bills in', () => {
    expect(columnNames('issued_quote_items')).toContain('unit');
    expect(() =>
      db
        .prepare(
          `INSERT INTO issued_quote_items (
             quote_id, product_name, color_name, color_hex, product_price_per_lf_cents,
             color_price_per_lf_cents, combined_price_per_lf_cents, linear_feet, unit, line_total_cents
           ) VALUES (1, 'Fascia', 'Charcoal', '#333333', 500, 0, 500, 10, 'inches', 5000)`
        )
        .run()
    ).toThrow(/CHECK/i);
  });

  it('writes on every new issued Line, and defaults to footage when a row names none', () => {
    const quoteId = Number(
      db
        .prepare(
          'INSERT INTO issued_quotes (quote_number, quote_date, customer_name, total_cents, created_at) VALUES (?, ?, ?, ?, ?)'
        )
        .run('2026-0001', '2026-12-04', 'Pieces Customer', 4_000, new Date().toISOString())
        .lastInsertRowid
    );

    const insertWithoutUnit = db.prepare(
      `INSERT INTO issued_quote_items (
         quote_id, product_name, color_name, color_hex, product_price_per_lf_cents,
         color_price_per_lf_cents, combined_price_per_lf_cents, linear_feet, line_total_cents
       ) VALUES (?, ?, 'Charcoal', '#333333', 500, 0, 500, ?, ?)`
    );
    insertWithoutUnit.run(quoteId, 'Fascia', 12, 6_000);
    insertWithoutUnit.run(quoteId, 'Bracket', 3, 1_500);

    const rows = db
      .prepare('SELECT product_name, unit, linear_feet FROM issued_quote_items WHERE quote_id = ? ORDER BY id ASC')
      .all(quoteId) as Array<{ product_name: string; unit: string; linear_feet: number }>;

    // A row written without a Unit was footage, which is what the column default makes of it.
    expect(rows).toEqual([
      { product_name: 'Fascia', unit: 'lf', linear_feet: 12 },
      { product_name: 'Bracket', unit: 'lf', linear_feet: 3 },
    ]);
  });
});

describe('a database that predates the Unit', () => {
  it('gives its issued Lines the column, and they read back as the footage they were sold as', () => {
    // A file an older build left behind: an issued quote whose Line has no Unit to speak of.
    const oldDb = new Database(':memory:');
    oldDb.exec(`
      CREATE TABLE issued_quotes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        quote_number TEXT UNIQUE NOT NULL,
        quote_date TEXT NOT NULL,
        customer_name TEXT,
        total_cents INTEGER NOT NULL,
        created_by TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE issued_quote_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        quote_id INTEGER NOT NULL,
        source_product_id INTEGER,
        source_color_id INTEGER,
        product_name TEXT NOT NULL,
        product_image_path TEXT,
        material_type TEXT,
        width_in REAL,
        gauge TEXT,
        length_ft REAL,
        color_name TEXT NOT NULL,
        color_hex TEXT NOT NULL,
        product_price_per_lf_cents INTEGER NOT NULL,
        color_price_per_lf_cents INTEGER NOT NULL,
        combined_price_per_lf_cents INTEGER NOT NULL,
        linear_feet REAL NOT NULL,
        additional_costs_cents INTEGER NOT NULL DEFAULT 0,
        additional_costs_description TEXT,
        note TEXT,
        line_total_cents INTEGER NOT NULL,
        FOREIGN KEY (quote_id) REFERENCES issued_quotes(id) ON DELETE CASCADE
      );
      INSERT INTO issued_quotes (quote_number, quote_date, customer_name, total_cents, created_at)
        VALUES ('2019-0007', '2019-04-01', 'Old Customer', 6000, '2019-04-01T00:00:00.000Z');
      INSERT INTO issued_quote_items (
        quote_id, product_name, color_name, color_hex, product_price_per_lf_cents,
        color_price_per_lf_cents, combined_price_per_lf_cents, linear_feet, line_total_cents
      ) VALUES (1, 'Fascia', 'Charcoal', '#333333', 500, 100, 600, 10, 6000);
    `);

    initSchema(oldDb);

    const row = oldDb.prepare('SELECT * FROM issued_quote_items WHERE id = 1').get() as Record<
      string,
      unknown
    >;
    // The Unit is added with its default, and nothing the old build recorded has moved.
    expect(row.unit).toBe('lf');
    expect(row.linear_feet).toBe(10);
    expect(row.combined_price_per_lf_cents).toBe(600);
    expect(row.line_total_cents).toBe(6000);

    // The migrated database takes a pieces Line from here on.
    oldDb
      .prepare('UPDATE issued_quote_items SET unit = ? WHERE id = 1')
      .run('qty');
    expect(oldDb.prepare('SELECT unit FROM issued_quote_items WHERE id = 1').get()).toEqual({
      unit: 'qty',
    });

    oldDb.close();
  });
});
