// The archive's Line has to hold every measure a Product sells in, and no measure at all for a
// Fixed Price Line, so its table is rebuilt once: `unit` accepts pounds and null, and the
// quantity column stops being called footage. What history it already holds must read back
// exactly as it was sold, whichever build wrote it.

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

function columnNames(database: Database.Database, table: string): string[] {
  return (database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
    (column) => column.name
  );
}

/** The table's stored definition, which is how a rebuild changes the shape a reader sees. */
function tableSql(database: Database.Database, table: string): string {
  const row = database
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table) as { sql: string } | undefined;
  return row?.sql ?? '';
}

/** One Line as a row writer hands it over, with a Unit or with none at all (a Fixed Price Line). */
function insertLine(
  database: Database.Database,
  quoteId: number,
  fields: {
    product_name: string;
    unit: string | null;
    quantity: number | null;
    price: number;
    lineTotal: number;
    parentItemId?: number | null;
  }
): number {
  const info = database
    .prepare(
      `INSERT INTO issued_quote_items (
         quote_id, product_name, color_name, color_hex, product_price_per_lf_cents,
         color_price_per_lf_cents, combined_price_per_lf_cents, quantity, unit,
         line_total_cents, parent_item_id
       ) VALUES (?, ?, 'Charcoal', '#333333', ?, 0, ?, ?, ?, ?, ?)`
    )
    .run(
      quoteId,
      fields.product_name,
      fields.price,
      fields.price,
      fields.quantity,
      fields.unit,
      fields.lineTotal,
      fields.parentItemId ?? null
    );
  return Number(info.lastInsertRowid);
}

function insertQuote(database: Database.Database, quoteNumber: string, date: string): number {
  const info = database
    .prepare(
      'INSERT INTO issued_quotes (quote_number, quote_date, customer_name, total_cents, created_at) VALUES (?, ?, ?, ?, ?)'
    )
    .run(quoteNumber, date, 'A Customer', 0, `${date}T00:00:00.000Z`);
  return Number(info.lastInsertRowid);
}

describe('the Line table a fresh database is born with', () => {
  it('calls the quantity what it is, and knows nothing of footage', () => {
    expect(columnNames(db, 'issued_quote_items')).toContain('quantity');
    expect(columnNames(db, 'issued_quote_items')).not.toContain('linear_feet');
  });

  it('takes a Line billed in feet, in pieces, in pounds, or in no Unit at all', () => {
    const quoteId = insertQuote(db, '2026-0091', '2026-12-04');
    insertLine(db, quoteId, { product_name: 'Bracket', unit: 'qty', quantity: 3, price: 500, lineTotal: 1_500 });
    insertLine(db, quoteId, { product_name: 'Weights', unit: 'lbs', quantity: 2.5, price: 200, lineTotal: 500 });
    insertLine(db, quoteId, {
      product_name: 'Install Kit',
      unit: null,
      quantity: null,
      price: 4_000,
      lineTotal: 4_000,
    });

    const rows = db
      .prepare(
        'SELECT product_name, unit, quantity, parent_item_id FROM issued_quote_items WHERE quote_id = ? ORDER BY id ASC'
      )
      .all(quoteId) as Array<Record<string, unknown>>;

    expect(rows).toEqual([
      { product_name: 'Bracket', unit: 'qty', quantity: 3, parent_item_id: null },
      { product_name: 'Weights', unit: 'lbs', quantity: 2.5, parent_item_id: null },
      { product_name: 'Install Kit', unit: null, quantity: null, parent_item_id: null },
    ]);
  });

  it('is closed to any other measure', () => {
    const quoteId = insertQuote(db, '2026-0092', '2026-12-04');
    expect(() =>
      insertLine(db, quoteId, { product_name: 'Fascia', unit: 'inches', quantity: 10, price: 500, lineTotal: 5_000 })
    ).toThrow(/CHECK/i);
  });

  it('starts a Line out of the price when nothing says it is charged', () => {
    // Any writer that forgets the column — a restore, a script, a new endpoint — must not add
    // money to a quote: a part is supplied with its Product and charged only when marked
    // (GLOSSARY: Include in Price).
    const quoteId = insertQuote(db, '2026-0093', '2026-12-04');
    const id = insertLine(db, quoteId, {
      product_name: 'Bracket',
      unit: 'qty',
      quantity: 2,
      price: 500,
      lineTotal: 1_000,
    });

    const row = db.prepare('SELECT in_total FROM issued_quote_items WHERE id = ?').get(id) as {
      in_total: number;
    };
    expect(row.in_total).toBe(0);
  });

  it('is not rebuilt when it is opened again', () => {
    const before = tableSql(db, 'issued_quote_items');
    initSchema(db);
    expect(tableSql(db, 'issued_quote_items')).toBe(before);
  });
});

describe('a database whose Line table charges a part by default', () => {
  it('is rebuilt on open, keeps every figure, and starts a new Line out of the price', () => {
    // The table as the build before this one left it: the Unit already takes pounds, and a Line
    // that names no `in_total` is recorded as charged.
    const oldDb = new Database(':memory:');
    oldDb.exec(`
      CREATE TABLE issued_quotes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        quote_number TEXT UNIQUE NOT NULL,
        quote_date TEXT NOT NULL,
        customer_name TEXT,
        seller_name TEXT,
        down_payment_pct INTEGER,
        senior_discount_pct INTEGER,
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
        quantity REAL,
        unit TEXT DEFAULT 'lf' CHECK (unit IN ('lf', 'qty', 'lbs')),
        line_total_cents INTEGER NOT NULL,
        parent_item_id INTEGER,
        in_total INTEGER NOT NULL DEFAULT 1 CHECK (in_total IN (0, 1)),
        note TEXT,
        FOREIGN KEY (quote_id) REFERENCES issued_quotes(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_quote_items_quote ON issued_quote_items(quote_id);
      INSERT INTO issued_quotes (quote_number, quote_date, customer_name, total_cents, created_at)
        VALUES ('2026-0005', '2026-11-21', 'Sold Customer', 7480, '2026-11-21T00:00:00.000Z');
      INSERT INTO issued_quote_items (
        quote_id, product_name, color_name, color_hex, product_price_per_lf_cents,
        color_price_per_lf_cents, combined_price_per_lf_cents, quantity, unit,
        line_total_cents, parent_item_id, in_total
      ) VALUES (1, 'Fascia', 'Charcoal', '#333333', 500, 0, 500, 10, 'lf', 5000, NULL, 1);
      INSERT INTO issued_quote_items (
        quote_id, product_name, color_name, color_hex, product_price_per_lf_cents,
        color_price_per_lf_cents, combined_price_per_lf_cents, quantity, unit,
        line_total_cents, parent_item_id, in_total
      ) VALUES (1, 'Bracket', 'Charcoal', '#333333', 310, 0, 310, 8, 'qty', 2480, 1, 0);
    `);

    initSchema(oldDb);

    // What each Line was sold as does not move: the charged part stays charged, the free one
    // stays free, and the tree is the one the archive records.
    const rows = oldDb
      .prepare(
        'SELECT product_name, quantity, parent_item_id, in_total FROM issued_quote_items ORDER BY id ASC'
      )
      .all();
    expect(rows).toEqual([
      { product_name: 'Fascia', quantity: 10, parent_item_id: null, in_total: 1 },
      { product_name: 'Bracket', quantity: 8, parent_item_id: 1, in_total: 0 },
    ]);

    // A Line written from now on without naming the column starts out of the price.
    oldDb
      .prepare(
        `INSERT INTO issued_quote_items (
           quote_id, product_name, color_name, color_hex, product_price_per_lf_cents,
           color_price_per_lf_cents, combined_price_per_lf_cents, quantity, unit, line_total_cents
         ) VALUES (1, 'Straps', 'Charcoal', '#333333', 100, 0, 100, 3, 'qty', 300)`
      )
      .run();
    const unwritten = oldDb
      .prepare("SELECT in_total FROM issued_quote_items WHERE product_name = 'Straps'")
      .get() as { in_total: number };
    expect(unwritten.in_total).toBe(0);

    // And it has had its turn: opening the database again changes nothing.
    const rebuilt = tableSql(oldDb, 'issued_quote_items');
    initSchema(oldDb);
    expect(tableSql(oldDb, 'issued_quote_items')).toBe(rebuilt);
  });
});

describe('a database the current build left behind', () => {
  it('is rebuilt on open, and every Line reads back with its Unit, quantity and total intact', () => {
    // The table exactly as the build before this one created it: footage by name, two Units,
    // a Component hanging off the Line that carried it.
    const oldDb = new Database(':memory:');
    oldDb.exec(`
      CREATE TABLE issued_quotes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        quote_number TEXT UNIQUE NOT NULL,
        quote_date TEXT NOT NULL,
        customer_name TEXT,
        seller_name TEXT,
        down_payment_pct INTEGER,
        senior_discount_pct INTEGER,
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
        unit TEXT NOT NULL DEFAULT 'lf' CHECK (unit IN ('lf', 'qty')),
        line_total_cents INTEGER NOT NULL,
        parent_item_id INTEGER,
        in_total INTEGER NOT NULL DEFAULT 1 CHECK (in_total IN (0, 1)),
        note TEXT,
        FOREIGN KEY (quote_id) REFERENCES issued_quotes(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_quote_items_quote ON issued_quote_items(quote_id);
      INSERT INTO issued_quotes (quote_number, quote_date, customer_name, total_cents, created_at)
        VALUES ('2026-0004', '2026-11-20', 'Sold Customer', 7480, '2026-11-20T00:00:00.000Z');
      INSERT INTO issued_quote_items (
        quote_id, product_name, color_name, color_hex, product_price_per_lf_cents,
        color_price_per_lf_cents, combined_price_per_lf_cents, linear_feet, unit,
        line_total_cents, parent_item_id, in_total, note
      ) VALUES (1, 'Fascia', 'Charcoal', '#333333', 500, 0, 500, 10, 'lf', 5000, NULL, 1, 'Match the shed');
      INSERT INTO issued_quote_items (
        quote_id, product_name, color_name, color_hex, product_price_per_lf_cents,
        color_price_per_lf_cents, combined_price_per_lf_cents, linear_feet, unit,
        line_total_cents, parent_item_id, in_total
      ) VALUES (1, 'Bracket', 'Charcoal', '#333333', 310, 0, 310, 8, 'qty', 2480, 1, 1);
    `);

    initSchema(oldDb);

    // The names say what the columns hold now, and the old ones are gone.
    expect(columnNames(oldDb, 'issued_quote_items')).toContain('quantity');
    expect(columnNames(oldDb, 'issued_quote_items')).not.toContain('linear_feet');

    // Nothing the quote was sold as has moved: same ids, same tree, same figures, same notes.
    const rows = oldDb
      .prepare(
        'SELECT id, product_name, unit, quantity, line_total_cents, parent_item_id, note FROM issued_quote_items ORDER BY id ASC'
      )
      .all();
    expect(rows).toEqual([
      {
        id: 1,
        product_name: 'Fascia',
        unit: 'lf',
        quantity: 10,
        line_total_cents: 5000,
        parent_item_id: null,
        note: 'Match the shed',
      },
      {
        id: 2,
        product_name: 'Bracket',
        unit: 'qty',
        quantity: 8,
        line_total_cents: 2480,
        parent_item_id: 1,
        note: null,
      },
    ]);

    // The rebuilt archive takes the measures it was rebuilt for, and no Unit at all.
    const productLineId = insertLine(oldDb, 1, {
      product_name: 'Hangers',
      unit: 'lbs',
      quantity: 1.25,
      price: 400,
      lineTotal: 500,
      parentItemId: 1,
    });
    insertLine(oldDb, 1, {
      product_name: 'Install Kit',
      unit: null,
      quantity: null,
      price: 4_000,
      lineTotal: 4_000,
      parentItemId: 1,
    });
    expect(productLineId).toBe(3);

    oldDb.close();
  });

  it('is rebuilt once: a database that already took pounds is left alone when opened again', () => {
    const oldDb = new Database(':memory:');
    oldDb.exec(`
      CREATE TABLE issued_quotes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        quote_number TEXT UNIQUE NOT NULL,
        quote_date TEXT NOT NULL,
        customer_name TEXT,
        total_cents INTEGER NOT NULL,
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
        quantity REAL,
        unit TEXT DEFAULT 'lf' CHECK (unit IN ('lf', 'qty', 'lbs')),
        line_total_cents INTEGER NOT NULL,
        parent_item_id INTEGER,
        in_total INTEGER NOT NULL DEFAULT 1 CHECK (in_total IN (0, 1))
      );
      INSERT INTO issued_quotes (quote_number, quote_date, total_cents, created_at)
        VALUES ('2026-0005', '2026-12-01', 500, '2026-12-01T00:00:00.000Z');
      INSERT INTO issued_quote_items (
        quote_id, product_name, color_name, color_hex, product_price_per_lf_cents,
        color_price_per_lf_cents, combined_price_per_lf_cents, quantity, unit, line_total_cents
      ) VALUES (1, 'Fasteners', 'Charcoal', '#333333', 200, 0, 200, NULL, NULL, 200);
    `);

    initSchema(oldDb);
    const opened = tableSql(oldDb, 'issued_quote_items');
    initSchema(oldDb);

    // The second open neither rebuilds the table nor moves the Fixed Price Line inside it.
    expect(tableSql(oldDb, 'issued_quote_items')).toBe(opened);
    expect(oldDb.prepare('SELECT unit, quantity FROM issued_quote_items WHERE id = 1').get()).toEqual({
      unit: null,
      quantity: null,
    });

    oldDb.close();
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
    // The Unit arrived with its default, and nothing the old build recorded has moved.
    expect(row.unit).toBe('lf');
    expect(row.quantity).toBe(10);
    expect(row.combined_price_per_lf_cents).toBe(600);
    expect(row.line_total_cents).toBe(6000);

    // The migrated database takes a pieces Line from here on.
    oldDb.prepare('UPDATE issued_quote_items SET unit = ? WHERE id = 1').run('qty');
    expect(oldDb.prepare('SELECT unit FROM issued_quote_items WHERE id = 1').get()).toEqual({
      unit: 'qty',
    });

    oldDb.close();
  });
});

describe('a database whose quotes say nothing of the Customer’s address', () => {
  it('lends the column on open, reads the row it holds and takes an address from here on', () => {
    const oldDb = new Database(':memory:');
    oldDb.exec(`
      CREATE TABLE issued_quotes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        quote_number TEXT UNIQUE NOT NULL,
        quote_date TEXT NOT NULL,
        customer_name TEXT,
        seller_name TEXT,
        down_payment_pct INTEGER,
        senior_discount_pct INTEGER,
        total_cents INTEGER NOT NULL,
        created_by TEXT,
        created_at TEXT NOT NULL
      );
      INSERT INTO issued_quotes (quote_number, quote_date, customer_name, total_cents, created_at)
        VALUES ('2026-0006', '2026-11-22', 'Unaddressed Customer', 5000, '2026-11-22T00:00:00.000Z');
    `);
    expect(columnNames(oldDb, 'issued_quotes')).not.toContain('customer_address');

    initSchema(oldDb);

    expect(columnNames(oldDb, 'issued_quotes')).toContain('customer_address');
    // A quote issued before the column existed names no address, and nothing it held moved.
    const row = oldDb.prepare('SELECT * FROM issued_quotes WHERE id = 1').get() as Record<
      string,
      unknown
    >;
    expect(row.customer_address).toBeNull();
    expect(row.customer_name).toBe('Unaddressed Customer');
    expect(row.total_cents).toBe(5000);

    // And the next quote keeps the address it is given.
    oldDb
      .prepare(
        "UPDATE issued_quotes SET customer_address = '1200 Commercial Dr, Vancouver, BC' WHERE id = 1"
      )
      .run();
    const addressed = oldDb
      .prepare('SELECT customer_address FROM issued_quotes WHERE id = 1')
      .get() as { customer_address: string };
    expect(addressed.customer_address).toBe('1200 Commercial Dr, Vancouver, BC');

    oldDb.close();
  });
});

describe('the Line table a Service Quote is archived in', () => {
  /** One Service Line as the issue route writes it: a name, a Type, a Unit and its amount. */
  function insertServiceLine(
    database: Database.Database,
    quoteId: number,
    fields: { name: string; type: string; unit: string; quantity: number; price: number }
  ): number {
    const info = database
      .prepare(
        `INSERT INTO issued_quote_items (
           quote_id, kind, source_service_id, service_type, service_price_cents,
           product_name, color_name, color_hex,
           product_price_per_lf_cents, color_price_per_lf_cents, combined_price_per_lf_cents,
           unit, quantity, line_total_cents
         ) VALUES (?, 'service', 7, ?, ?, ?, '', '', 0, 0, 0, ?, ?, ?)`
      )
      .run(
        quoteId,
        fields.type,
        fields.price,
        fields.name,
        fields.unit,
        fields.quantity,
        Math.round(fields.quantity * fields.price)
      );
    return Number(info.lastInsertRowid);
  }

  it('takes a Line billed in Each, beside the Products the same job carries', () => {
    const quoteId = insertQuote(db, '2026-0094', '2026-12-17');
    insertServiceLine(db, quoteId, {
      name: 'Wall Washing',
      type: 'inclusive',
      unit: 'ea',
      quantity: 2,
      price: 25_000,
    });
    insertLine(db, quoteId, { product_name: 'Fascia', unit: 'lf', quantity: 10, price: 500, lineTotal: 5_000 });

    const rows = db
      .prepare(
        'SELECT kind, product_name, service_type, source_service_id, service_price_cents, product_price_per_lf_cents, unit, quantity, line_total_cents FROM issued_quote_items WHERE quote_id = ? ORDER BY id ASC'
      )
      .all(quoteId);
    expect(rows).toEqual([
      {
        kind: 'service',
        product_name: 'Wall Washing',
        service_type: 'inclusive',
        source_service_id: 7,
        service_price_cents: 25_000,
        // A Service's amount is its own: the Product's price columns hold none of it.
        product_price_per_lf_cents: 0,
        unit: 'ea',
        quantity: 2,
        line_total_cents: 50_000,
      },
      {
        kind: 'product',
        product_name: 'Fascia',
        service_type: null,
        source_service_id: null,
        service_price_cents: null,
        product_price_per_lf_cents: 500,
        unit: 'lf',
        quantity: 10,
        line_total_cents: 5_000,
      },
    ]);
  });

  it('reads a Line that names no kind as a Product’s, so an older archive reads as it always did', () => {
    // Every row written before kinds existed is a Product's Line, which is what the default says.
    const quoteId = insertQuote(db, '2026-0095', '2026-12-17');
    const id = insertLine(db, quoteId, {
      product_name: 'Fascia',
      unit: 'lf',
      quantity: 10,
      price: 500,
      lineTotal: 5_000,
    });
    const row = db.prepare('SELECT kind, service_type FROM issued_quote_items WHERE id = ?').get(id);
    expect(row).toEqual({ kind: 'product', service_type: null });
  });

  it('takes a Line billed in the Worker-hour, which a Service charges in', () => {
    const quoteId = insertQuote(db, '2026-0096', '2026-12-17');
    insertServiceLine(db, quoteId, {
      name: 'Crew Time',
      type: 'labor',
      unit: 'wh',
      quantity: 2,
      price: 34_000,
    });
    const row = db
      .prepare('SELECT unit, quantity FROM issued_quote_items WHERE quote_id = ?')
      .get(quoteId);
    expect(row).toEqual({ unit: 'wh', quantity: 2 });
  });

  it('keeps the Charge a Labor Line was sold at: its ceiling, its amount and its range in words', () => {
    const quoteId = insertQuote(db, '2026-0098', '2026-12-17');
    db.prepare(
      `INSERT INTO issued_quote_items (
         quote_id, kind, source_service_id, service_type, service_price_cents,
         service_ceiling_qty, service_range,
         product_name, color_name, color_hex,
         product_price_per_lf_cents, color_price_per_lf_cents, combined_price_per_lf_cents,
         unit, quantity, line_total_cents
       ) VALUES (?, 'service', 7, 'labor', 34000, 4, '3 – 4 wh', 'Crew Time', '', '', 0, 0, 0,
                 'wh', 2, 68000)`
    ).run(quoteId);

    // The archive states all three: the ceiling that names the Charge, the amount it was sold at,
    // and the range written out at issue, so an edited catalog cannot rewrite the invoice.
    const row = db
      .prepare(
        'SELECT service_ceiling_qty, service_range, service_price_cents, quantity, line_total_cents FROM issued_quote_items WHERE quote_id = ?'
      )
      .get(quoteId);
    expect(row).toEqual({
      service_ceiling_qty: 4,
      service_range: '3 – 4 wh',
      service_price_cents: 34_000,
      quantity: 2,
      line_total_cents: 68_000,
    });
  });

  it('holds no Charge for a Line priced in Each, whose amount is a Price per unit', () => {
    const quoteId = insertQuote(db, '2026-0099', '2026-12-17');
    insertServiceLine(db, quoteId, {
      name: 'Wall Washing',
      type: 'inclusive',
      unit: 'ea',
      quantity: 2,
      price: 25_000,
    });
    const row = db
      .prepare(
        'SELECT service_ceiling_qty, service_range FROM issued_quote_items WHERE quote_id = ?'
      )
      .get(quoteId);
    expect(row).toEqual({ service_ceiling_qty: null, service_range: null });
  });
});

describe('a database whose Line table predates the measures a Service bills in', () => {
  it('is rebuilt on open, keeps every row, and takes a Service Line from then on', () => {
    // The table exactly as the build before this one created it: the Unit takes a Product's four
    // measures, and nothing says which kind of Line a row is.
    const oldDb = new Database(':memory:');
    oldDb.exec(`
      CREATE TABLE issued_quotes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        quote_number TEXT UNIQUE NOT NULL,
        quote_date TEXT NOT NULL,
        customer_name TEXT,
        customer_address TEXT,
        seller_name TEXT,
        down_payment_pct INTEGER,
        senior_discount_pct INTEGER,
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
        quantity REAL,
        unit TEXT DEFAULT 'lf' CHECK (unit IN ('lf', 'sf', 'qty', 'lbs')),
        line_total_cents INTEGER NOT NULL,
        parent_item_id INTEGER,
        in_total INTEGER NOT NULL DEFAULT 0 CHECK (in_total IN (0, 1)),
        note TEXT,
        FOREIGN KEY (quote_id) REFERENCES issued_quotes(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_quote_items_quote ON issued_quote_items(quote_id);
      INSERT INTO issued_quotes (quote_number, quote_date, customer_name, total_cents, created_at)
        VALUES ('2026-0097', '2026-12-01', 'Sold Customer', 6750, '2026-12-01T00:00:00.000Z');
      INSERT INTO issued_quote_items (
        quote_id, product_name, color_name, color_hex, product_price_per_lf_cents,
        color_price_per_lf_cents, combined_price_per_lf_cents, quantity, unit,
        line_total_cents, parent_item_id, in_total, note
      ) VALUES (1, 'Fascia', 'Charcoal', '#333333', 500, 0, 500, 10, 'lf', 5000, NULL, 1, 'Match the shed');
      INSERT INTO issued_quote_items (
        quote_id, product_name, color_name, color_hex, product_price_per_lf_cents,
        color_price_per_lf_cents, combined_price_per_lf_cents, quantity, unit,
        line_total_cents, parent_item_id, in_total
      ) VALUES (1, 'Bracket', 'Charcoal', '#333333', 350, 0, 350, 5, 'qty', 1750, 1, 1);
    `);

    initSchema(oldDb);

    // Every row keeps its id, its tree and its figures, and reads back as the Product's it was.
    const rows = oldDb
      .prepare(
        'SELECT id, kind, product_name, unit, quantity, line_total_cents, parent_item_id, note FROM issued_quote_items ORDER BY id ASC'
      )
      .all() as Array<{ id: number }>;
    expect(rows).toEqual([
      {
        id: 1,
        kind: 'product',
        product_name: 'Fascia',
        unit: 'lf',
        quantity: 10,
        line_total_cents: 5000,
        parent_item_id: null,
        note: 'Match the shed',
      },
      {
        id: 2,
        kind: 'product',
        product_name: 'Bracket',
        unit: 'qty',
        quantity: 5,
        line_total_cents: 1750,
        parent_item_id: 1,
        note: null,
      },
    ]);

    // Every row written before a Service billed by a Charge holds none, rather than a range the
    // rebuild invented for it.
    for (const row of rows) {
      const charge = oldDb
        .prepare('SELECT service_ceiling_qty, service_range FROM issued_quote_items WHERE id = ?')
        .get(row.id);
      expect(charge).toEqual({ service_ceiling_qty: null, service_range: null });
    }

    // The rebuilt table takes the measures a Service bills in, records the kind of row, and keeps
    // the Charge a measure-charged Line was sold at (ADR-0022).
    const serviceInfo = oldDb
      .prepare(
        `INSERT INTO issued_quote_items (
           quote_id, kind, source_service_id, service_type, service_price_cents,
           service_ceiling_qty, service_range,
           product_name, color_name, color_hex,
           product_price_per_lf_cents, color_price_per_lf_cents, combined_price_per_lf_cents,
           unit, quantity, line_total_cents
         ) VALUES (1, 'service', 3, 'labor', 34000, 4, '3 – 4 wh', 'Crew Time', '', '', 0, 0, 0,
                   'wh', 2, 68000)`
      )
      .run();
    expect(Number(serviceInfo.lastInsertRowid)).toBe(3);

    // And it is rebuilt once: the shape is the one every build since reads.
    const reshaped = tableSql(oldDb, 'issued_quote_items');
    initSchema(oldDb);
    expect(tableSql(oldDb, 'issued_quote_items')).toBe(reshaped);

    oldDb.close();
  });
});
