// The Status column an Issued Quote carries: a fresh database is born with it, and a
// workstation whose archive predates it opens on this build with the column added and every
// quote it already holds reading Pending — the one state that says no answer was recorded.
// The Completed Date rides beside it, null until a quote is marked Finished.

import Database from 'better-sqlite3';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { beforeAll, describe, expect, it } from 'vitest';

let initSchema: typeof import('./db.ts').initSchema;

beforeAll(async () => {
  // The database module reads the data directory once, at import; this suite never opens it —
  // every database here is in-memory — but it is loaded late all the same, as every suite loads it.
  process.env.ADELCO_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'adelco-quote-status-schema-'));
  const dbModule = await import('./db.ts');
  initSchema = dbModule.initSchema;
});

function columnNames(database: Database.Database, table: string): string[] {
  return (database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
    (column) => column.name
  );
}

/** One quote row, written with only the columns every shape of the table has always had. */
function insertQuote(database: Database.Database, quoteNumber: string): void {
  database
    .prepare(
      'INSERT INTO issued_quotes (quote_number, quote_date, total_cents, created_at) VALUES (?, ?, ?, ?)'
    )
    .run(quoteNumber, '2026-03-15', 10_000, '2026-03-15T12:00:00.000Z');
}

describe("an Issued Quote's Status column", () => {
  it('is born into a fresh database, and refuses a state outside the four', () => {
    const database = new Database(':memory:');
    initSchema(database);

    expect(columnNames(database, 'issued_quotes')).toContain('status');
    expect(columnNames(database, 'issued_quotes')).toContain('finished_date');
    insertQuote(database, 'A1B2C');
    const row = database
      .prepare('SELECT status, finished_date FROM issued_quotes')
      .get() as { status: string; finished_date: string | null };
    // A quote is issued awaiting the customer's answer, and no work has been done yet.
    expect(row.status).toBe('pending');
    expect(row.finished_date).toBeNull();

    for (const status of ['accepted', 'pending', 'declined', 'finished']) {
      database.prepare('UPDATE issued_quotes SET status = ?').run(status);
      expect(
        (database.prepare('SELECT status FROM issued_quotes').get() as { status: string }).status
      ).toBe(status);
    }
    // The CHECK carries the model rather than the routes: a state the vocabulary does not
    // know cannot be written even by a hand behind the API's back.
    expect(() => database.prepare("UPDATE issued_quotes SET status = 'done'").run()).toThrow();
    database.close();
  });

  it('is added to an archive that predates it, its quotes reading Pending', () => {
    const database = new Database(':memory:');
    initSchema(database);
    // The table as the build before the Status left it: the same shape, less the column.
    database.exec('ALTER TABLE issued_quotes DROP COLUMN status;');
    database.exec('ALTER TABLE issued_quotes DROP COLUMN finished_date;');
    expect(columnNames(database, 'issued_quotes')).not.toContain('status');
    insertQuote(database, 'X7Y2K');
    insertQuote(database, 'M4N8Q');

    // The workstation opens on this build: the column arrives, and nothing already recorded
    // is rewritten but the state that says no answer was ever written down.
    initSchema(database);
    expect(columnNames(database, 'issued_quotes')).toContain('status');
    expect(columnNames(database, 'issued_quotes')).toContain('finished_date');
    const rows = database
      .prepare('SELECT quote_number, status, finished_date FROM issued_quotes ORDER BY quote_number')
      .all() as Array<{ quote_number: string; status: string; finished_date: string | null }>;
    expect(rows).toEqual([
      { quote_number: 'M4N8Q', status: 'pending', finished_date: null },
      { quote_number: 'X7Y2K', status: 'pending', finished_date: null },
    ]);
    // And the added column carries the same CHECK a fresh table does.
    expect(() => database.prepare("UPDATE issued_quotes SET status = 'rejected'").run()).toThrow();
    database.close();
  });

  it('widens an archive whose CHECK predates Finished, keeping every row and Line', () => {
    const database = new Database(':memory:');
    initSchema(database);

    // Rewind the quote table to the shape the build before Finished left: the same columns
    // less the Completed Date, and a Status CHECK naming only the three original outcomes.
    database.pragma('foreign_keys = OFF');
    database.exec(`
      CREATE TABLE issued_quotes_rewound (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        quote_number TEXT UNIQUE NOT NULL,
        quote_date TEXT NOT NULL,
        customer_name TEXT,
        customer_address TEXT,
        seller_name TEXT,
        down_payment_pct INTEGER,
        senior_discount_pct INTEGER,
        total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('accepted', 'pending', 'declined')),
        created_by TEXT,
        created_at TEXT NOT NULL
      );
      INSERT INTO issued_quotes_rewound (id, quote_number, quote_date, customer_name, customer_address, seller_name, down_payment_pct, senior_discount_pct, total_cents, status, created_by, created_at)
        SELECT id, quote_number, quote_date, customer_name, customer_address, seller_name, down_payment_pct, senior_discount_pct, total_cents, status, created_by, created_at FROM issued_quotes;
      DROP TABLE issued_quotes;
      ALTER TABLE issued_quotes_rewound RENAME TO issued_quotes;
    `);
    database.pragma('foreign_keys = ON');

    insertQuote(database, 'B2C3D');
    database.prepare("UPDATE issued_quotes SET status = 'accepted'").run();
    // A Line hanging off the quote: dropping the old table with foreign keys on would take
    // it down through the cascade, which is exactly what the rebuild must not do.
    database
      .prepare(
        `INSERT INTO issued_quote_items (quote_id, product_name, color_name, color_hex, product_price_per_lf_cents, color_price_per_lf_cents, combined_price_per_lf_cents, line_total_cents)
         VALUES ((SELECT id FROM issued_quotes WHERE quote_number = 'B2C3D'), 'Panel', 'Blue', '#084091', 100, 0, 100, 1000)`
      )
      .run();

    // The old CHECK refuses Finished, as the previous build's table did.
    expect(() => database.prepare("UPDATE issued_quotes SET status = 'finished'").run()).toThrow();

    // The workstation opens on this build: the CHECK is widened around the rows it holds.
    initSchema(database);

    const quote = database
      .prepare('SELECT status, finished_date, total_cents FROM issued_quotes')
      .get() as { status: string; finished_date: string | null; total_cents: number };
    expect(quote).toEqual({ status: 'accepted', finished_date: null, total_cents: 10_000 });
    // The Lines survived the rebuild, still hanging off the same quote.
    const lines = database
      .prepare('SELECT product_name, line_total_cents FROM issued_quote_items')
      .all() as Array<{ product_name: string; line_total_cents: number }>;
    expect(lines).toEqual([{ product_name: 'Panel', line_total_cents: 1000 }]);
    // The date index the old table took down with it is back.
    const index = database
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_issued_quotes_date'")
      .get();
    expect(index).toBeTruthy();

    // The widened CHECK now takes Finished, and a second open leaves everything as it was.
    database
      .prepare("UPDATE issued_quotes SET status = 'finished', finished_date = '2026-03-20'")
      .run();
    initSchema(database);
    const after = database
      .prepare('SELECT status, finished_date FROM issued_quotes')
      .get() as { status: string; finished_date: string | null };
    expect(after).toEqual({ status: 'finished', finished_date: '2026-03-20' });
    expect(
      (database.prepare('SELECT COUNT(*) AS n FROM issued_quote_items').get() as { n: number }).n
    ).toBe(1);
    database.close();
  });
});
