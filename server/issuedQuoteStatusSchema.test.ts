// The Status column an Issued Quote carries: a fresh database is born with it, and a
// workstation whose archive predates it opens on this build with the column added and every
// quote it already holds reading Pending — the one state that says no answer was recorded.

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
  it('is born into a fresh database, and refuses a state outside the three', () => {
    const database = new Database(':memory:');
    initSchema(database);

    expect(columnNames(database, 'issued_quotes')).toContain('status');
    insertQuote(database, 'A1B2C');
    const row = database.prepare('SELECT status FROM issued_quotes').get() as { status: string };
    // A quote is issued awaiting the customer's answer.
    expect(row.status).toBe('pending');

    for (const status of ['accepted', 'pending', 'declined']) {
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
    expect(columnNames(database, 'issued_quotes')).not.toContain('status');
    insertQuote(database, 'X7Y2K');
    insertQuote(database, 'M4N8Q');

    // The workstation opens on this build: the column arrives, and nothing already recorded
    // is rewritten but the state that says no answer was ever written down.
    initSchema(database);
    expect(columnNames(database, 'issued_quotes')).toContain('status');
    const rows = database
      .prepare('SELECT quote_number, status FROM issued_quotes ORDER BY quote_number')
      .all() as Array<{ quote_number: string; status: string }>;
    expect(rows).toEqual([
      { quote_number: 'M4N8Q', status: 'pending' },
      { quote_number: 'X7Y2K', status: 'pending' },
    ]);
    // And the added column carries the same CHECK a fresh table does.
    expect(() => database.prepare("UPDATE issued_quotes SET status = 'rejected'").run()).toThrow();
    database.close();
  });
});
