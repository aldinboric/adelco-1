// The catalog gains two tables, both new: `services`, and the `service_charges` the Charges
// ticket fills. A workstation already holding a catalog must open on this build with its
// Products, Colors, Material Types and issued quotes exactly as they were — no table rebuilt,
// no column altered — and with the two new tables in place (ADR-0018, ADR-0020).

import Database from 'better-sqlite3';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let closeDb: typeof import('./db.ts').closeDb;
let initSchema: typeof import('./db.ts').initSchema;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adelco-services-schema-'));

beforeAll(async () => {
  // The database module reads the data directory once, at import.
  process.env.ADELCO_DATA_DIR = dataDir;
  const dbModule = await import('./db.ts');
  closeDb = dbModule.closeDb;
  initSchema = dbModule.initSchema;
});

afterAll(() => {
  closeDb();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function tableNames(database: Database.Database): string[] {
  return (
    database
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as Array<{ name: string }>
  ).map((row) => row.name);
}

/** Every table's stored definition, which is what a rebuild changes. */
function tableDefinitions(database: Database.Database): Record<string, string> {
  const rows = database
    .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all() as Array<{ name: string; sql: string }>;
  return Object.fromEntries(rows.map((row) => [row.name, row.sql]));
}

function columnNames(database: Database.Database, table: string): string[] {
  return (database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
    (column) => column.name
  );
}

/** A workstation's database as the build before Services left it: this schema, less the two. */
function catalogFromBeforeServices(): Database.Database {
  const database = new Database(':memory:');
  initSchema(database);
  database.exec('DROP TABLE IF EXISTS service_charges;');
  database.exec('DROP TABLE IF EXISTS services;');

  database
    .prepare(
      'INSERT INTO metal_products (name, unit, price_per_lf_cents, is_available, sort_order, created_at) VALUES (?, ?, ?, 1, 0, ?)'
    )
    .run('Fascia', 'lf', 500, '2026-01-01T00:00:00.000Z');
  database
    .prepare(
      'INSERT INTO product_materials (product_id, name, price_per_lf_cents, sort_order, created_at) VALUES (1, ?, 500, 0, ?)'
    )
    .run('Aluminum', '2026-01-01T00:00:00.000Z');
  return database;
}

describe('a catalog written before Services existed', () => {
  it('gains both tables, and no table it already had is altered or rebuilt', () => {
    const db = catalogFromBeforeServices();
    const before = tableDefinitions(db);
    expect(tableNames(db)).not.toContain('services');
    expect(tableNames(db)).not.toContain('service_charges');

    initSchema(db);

    expect(tableNames(db)).toContain('services');
    expect(tableNames(db)).toContain('service_charges');
    // Every table that was there is the same table, character for character: nothing rebuilt.
    const after = tableDefinitions(db);
    for (const [table, definition] of Object.entries(before)) {
      expect(after[table], table).toBe(definition);
    }

    // And what the catalog held reads back untouched.
    expect(
      db.prepare('SELECT name, price_per_lf_cents FROM metal_products').all()
    ).toEqual([{ name: 'Fascia', price_per_lf_cents: 500 }]);
    expect(db.prepare('SELECT name FROM product_materials').all()).toEqual([{ name: 'Aluminum' }]);
  });

  it('takes the Services columns the panel reads', () => {
    const db = catalogFromBeforeServices();
    initSchema(db);

    expect(columnNames(db, 'services')).toEqual([
      'id',
      'name',
      'image_path',
      'type',
      'unit',
      'price_cents',
      'is_available',
      'sort_order',
      'created_at',
    ]);
    expect(columnNames(db, 'service_charges')).toEqual([
      'id',
      'service_id',
      'ceiling_qty',
      'price_cents',
      'sort_order',
      'created_at',
    ]);
  });
});

describe('what the Services tables refuse', () => {
  function freshDb(): Database.Database {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    initSchema(db);
    return db;
  }

  function insertService(
    db: Database.Database,
    fields: Partial<Record<'type' | 'unit', string>> & { price_cents?: number | null } = {}
  ): number {
    const info = db
      .prepare(
        'INSERT INTO services (name, type, unit, price_cents, sort_order, created_at) VALUES (?, ?, ?, ?, 0, ?)'
      )
      .run(
        'Garden Cleanup',
        fields.type ?? 'inclusive',
        fields.unit ?? 'ea',
        fields.price_cents === undefined ? 6000 : fields.price_cents,
        '2026-01-01T00:00:00.000Z'
      );
    return Number(info.lastInsertRowid);
  }

  it('stores an Each service and a Labor service at the worker-hour', () => {
    const db = freshDb();
    expect(insertService(db, { type: 'inclusive', unit: 'ea' })).toBe(1);
    expect(insertService(db, { type: 'labor', unit: 'wh', price_cents: null })).toBe(2);
  });

  it('refuses a Labor service at a measure of goods, and an All-inclusive one at the hour', () => {
    const db = freshDb();
    expect(() => insertService(db, { type: 'labor', unit: 'sf' })).toThrow();
    expect(() => insertService(db, { type: 'inclusive', unit: 'wh' })).toThrow();
  });

  it('refuses a measure the app does not know, and a type it does not have', () => {
    const db = freshDb();
    // A Product's measures are not a Service's: pieces and pounds are goods, not work.
    expect(() => insertService(db, { unit: 'qty' })).toThrow();
    expect(() => insertService(db, { unit: 'lbs' })).toThrow();
    expect(() => insertService(db, { unit: 'hour' })).toThrow();
    expect(() => insertService(db, { type: 'turnkey' })).toThrow();
  });

  it('refuses a negative amount, and takes zero as an amount like any other', () => {
    const db = freshDb();
    expect(() => insertService(db, { price_cents: -1 })).toThrow();
    expect(insertService(db, { price_cents: 0 })).toBe(1);
    expect(db.prepare('SELECT price_cents FROM services WHERE id = 1').get()).toEqual({
      price_cents: 0,
    });
  });

  it('holds the Charges of one Service, cascading with it and never sharing a ceiling', () => {
    const db = freshDb();
    const serviceId = insertService(db, { type: 'inclusive', unit: 'sf', price_cents: null });
    const insertCharge = db.prepare(
      'INSERT INTO service_charges (service_id, ceiling_qty, price_cents, sort_order, created_at) VALUES (?, ?, ?, ?, ?)'
    );
    insertCharge.run(serviceId, 1000, 15000, 0, '2026-01-01T00:00:00.000Z');
    insertCharge.run(serviceId, 1500, 28000, 1, '2026-01-01T00:00:00.000Z');

    // Two Charges of one Service may not share a ceiling...
    expect(() => insertCharge.run(serviceId, 1500, 30000, 2, '2026-01-01T00:00:00.000Z')).toThrow();
    // ...a ceiling is greater than zero...
    expect(() => insertCharge.run(serviceId, 0, 1000, 2, '2026-01-01T00:00:00.000Z')).toThrow();
    // ...and no amount is negative.
    expect(() => insertCharge.run(serviceId, 2000, -1, 2, '2026-01-01T00:00:00.000Z')).toThrow();

    expect(
      db.prepare('SELECT ceiling_qty, price_cents FROM service_charges ORDER BY sort_order').all()
    ).toEqual([
      { ceiling_qty: 1000, price_cents: 15000 },
      { ceiling_qty: 1500, price_cents: 28000 },
    ]);

    // A Service's Charges leave with it, since nothing else can price them.
    db.prepare('DELETE FROM services WHERE id = ?').run(serviceId);
    expect(db.prepare('SELECT COUNT(*) AS n FROM service_charges').get()).toEqual({ n: 0 });
  });
});
