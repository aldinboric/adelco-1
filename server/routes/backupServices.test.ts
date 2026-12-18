// Integration test for the archive carrying the Services catalog — work, its Charges and its
// photos — beside the Products catalog it has always carried (ADR-0018).
//
// What a caller sees is what these tests read: the entries an archive holds, the services and
// photos a restore brings back, an archive from before the card existing restoring rather than
// being refused, and the catalog the running app answers with afterwards. The services tables
// travel inside `adelco.db`, so the archive's own copy is opened read-only to say what the
// download carried.

import AdmZip from 'adm-zip';
import Database from 'better-sqlite3';
import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { isServicePreview, type ServiceType } from '../../shared/service.ts';
import type { ServiceUnit } from '../../shared/unit.ts';
import { startTestApp } from './testServer.ts';

const { api, apiBuffer, login, getDb, dataDir } = await startTestApp({
  label: 'adelco-restore-services-',
  routers: async () => {
    const { createBackupRouter } = await import('./backupRoutes.ts');
    const { createCatalogRouter } = await import('./catalogRoutes.ts');
    const { createQuoteRouter } = await import('./quoteRoutes.ts');
    const { createServicesRouter } = await import('./servicesRoutes.ts');
    return [
      createCatalogRouter(),
      createServicesRouter(),
      createQuoteRouter(),
      createBackupRouter(),
    ];
  },
});

interface ServiceRow {
  id: number;
  name: string;
  image_path: string | null;
  type: ServiceType;
  unit: ServiceUnit;
  price_cents: number | null;
  charges: Array<{ ceiling_qty: number; price_cents: number }>;
}

async function backupZip(cookie: string): Promise<Buffer> {
  const res = await apiBuffer('/backup/download', cookie);
  expect(res.status).toBe(200);
  return res.buf;
}

function restore(cookie: string, zip: Buffer) {
  const form = new FormData();
  form.append('backup', new Blob([new Uint8Array(zip)], { type: 'application/zip' }), 'backup.zip');
  return api('/backup/restore', { method: 'POST', form, cookie });
}

/**
 * A database as the schema holds it: every table's stored definition and the counters the
 * AUTOINCREMENT tables keep. A table that is rebuilt is a table dropped and created again, so
 * both change — the definition text with the shape, the counter with the drop.
 */
function schemaSnapshot(db: Database.Database): {
  definitions: Record<string, string>;
  sequences: Array<{ name: string; seq: number }>;
} {
  const definitions = db
    .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all() as Array<{ name: string; sql: string }>;
  const sequences = db
    .prepare('SELECT name, seq FROM sqlite_sequence ORDER BY name')
    .all() as Array<{ name: string; seq: number }>;
  return {
    definitions: Object.fromEntries(definitions.map((row) => [row.name, row.sql])),
    sequences,
  };
}

/**
 * The database an archive carries, written to a temporary file of its own so it can be opened;
 * the copy is removed once `use` is done with it.
 */
function withArchivedDatabaseCopy<T>(zipBuffer: Buffer, use: (dbPath: string) => T): T {
  const entry = new AdmZip(zipBuffer).getEntry('adelco.db');
  expect(entry).not.toBeNull();

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adelco-archive-db-'));
  const dbPath = path.join(dir, 'adelco.db');
  try {
    fs.writeFileSync(dbPath, entry!.getData());
    return use(dbPath);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** What an archive carries, read from the database inside it. */
function readArchiveDb<T>(zipBuffer: Buffer, read: (db: Database.Database) => T): T {
  return withArchivedDatabaseCopy(zipBuffer, (dbPath) => {
    const db = new Database(dbPath, { readonly: true });
    try {
      return read(db);
    } finally {
      db.close();
    }
  });
}

/**
 * The same archive with its database changed first: what a catalog that never held the changes
 * states is built by writing the archive's own copy and zipping the entries back as they were.
 * The copy is a writer the way the live file is, so what it writes sits in a write-ahead file
 * until it is closed — the entries are read only after the close.
 */
function archiveWith(zipBuffer: Buffer, change: (db: Database.Database) => void): Buffer {
  const source = new AdmZip(zipBuffer);
  return withArchivedDatabaseCopy(zipBuffer, (dbPath) => {
    const db = new Database(dbPath);
    try {
      change(db);
    } finally {
      db.close();
    }
    const out = new AdmZip();
    for (const archived of source.getEntries()) {
      if (archived.entryName === 'adelco.db') out.addLocalFile(dbPath, '', 'adelco.db');
      else if (!archived.isDirectory) out.addFile(archived.entryName, archived.getData());
    }
    return out.toBuffer();
  });
}

/** A PNG the panel accepts, since what is stored beside it is a thumbnail of it. */
async function pngBytes(): Promise<Buffer> {
  return sharp({ create: { width: 600, height: 400, channels: 3, background: { r: 8, g: 64, b: 145 } } })
    .png()
    .toBuffer();
}

/** Saves a Service through the multipart endpoint the panel uses, with a photo if given. */
async function saveService(
  cookie: string,
  fields: Record<string, string>,
  photo?: Buffer
): Promise<ServiceRow> {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  if (photo) {
    form.append('image', new Blob([Uint8Array.from(photo)], { type: 'image/png' }), 'photo.png');
  }
  const saved = await api('/services', { method: 'POST', form, cookie });
  expect(saved.status, JSON.stringify(saved.body)).toBe(201);
  return saved.body as ServiceRow;
}

/** Every Service the card draws, as the API answers them. */
async function services(cookie: string): Promise<ServiceRow[]> {
  const res = await api('/services', { cookie });
  expect(res.status).toBe(200);
  return res.body as ServiceRow[];
}

/** The Colors catalog as the card reads it. */
async function colors(cookie: string): Promise<Array<{ id: number; name: string }>> {
  const res = await api('/colors', { cookie });
  expect(res.status).toBe(200);
  return res.body as Array<{ id: number; name: string }>;
}

/** A Color the catalog offers, saved through the endpoint the Colors card uses. */
async function saveColor(cookie: string, name: string): Promise<number> {
  const saved = await api('/colors', {
    method: 'POST',
    cookie,
    body: { name, hex_code: '#123456' },
  });
  expect(saved.status).toBe(201);
  return saved.body.id as number;
}

/** A Product with one Material Type and one Size, as the products panel saves one. */
async function saveProduct(cookie: string, name: string): Promise<{ id: number; sizeId: number }> {
  const form = new FormData();
  form.append('name', name);
  form.append(
    'materials',
    JSON.stringify([
      {
        name: 'Aluminum',
        sizes: [{ price_per_lf_cents: 500, gauge: '26', width_in: 5, length_ft: 5 }],
      },
    ])
  );
  const saved = await api('/products', { method: 'POST', form, cookie });
  expect(saved.status, JSON.stringify(saved.body)).toBe(201);
  return { id: saved.body.id, sizeId: saved.body.materials[0].sizes[0].id };
}

/** The thumbnail stored for a Service's photo, read from the folder the restore fills. */
function storedPhoto(imagePath: string): Buffer | null {
  const full = path.join(dataDir, 'images', imagePath);
  return fs.existsSync(full) ? fs.readFileSync(full) : null;
}

describe('restoring an archive that carries Services', () => {
  it("brings a Service's photo back with the row that carries it", async () => {
    const cookie = await login('admin', 'admin');
    const pressureWashing = await saveService(
      cookie,
      { name: 'Pressure Washing', type: 'inclusive', unit: 'ea', price_cents: '15000' },
      await pngBytes()
    );
    expect(pressureWashing.image_path).toBeTruthy();
    const photoPath = pressureWashing.image_path!;
    const stored = storedPhoto(photoPath);
    expect(stored).not.toBeNull();

    const zip = await backupZip(cookie);

    // The photo and the row that names it leave the workstation, so a restore that brings one
    // back without the other is a row pointing at a file nobody holds.
    const gone = await api(`/services/${pressureWashing.id}`, { method: 'DELETE', cookie });
    expect(gone.status).toBe(200);
    expect(storedPhoto(photoPath)).toBeNull();

    const restored = await restore(cookie, zip);
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);

    // A restore signs everybody out, so every read below is made with a session made after it.
    const afterRestore = await login('admin', 'admin');
    const rows = await services(afterRestore);
    const back = rows.find((row) => row.name === 'Pressure Washing');
    expect(back?.image_path).toBe(photoPath);

    const served = await apiBuffer(`/images/${photoPath}`, afterRestore);
    expect(served.status).toBe(200);
    expect(Buffer.compare(served.buf, stored!)).toBe(0);
  });

  it('restores an archive that predates the Services tables, and one with a Charge saves after', async () => {
    const cookie = await login('admin', 'admin');
    await saveService(cookie, {
      name: 'Window Cleaning',
      type: 'inclusive',
      unit: 'ea',
      price_cents: '9000',
    });
    const zip = await backupZip(cookie);

    // A catalog from before Services existed: the archive names no Services table at all. The card
    // arrived after the backup route did, so this archive is early, not broken.
    const fromBeforeServices = archiveWith(zip, (db) => {
      db.exec('DROP TABLE service_charges;');
      db.exec('DROP TABLE services;');
    });

    const restored = await restore(cookie, fromBeforeServices);
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);

    // A restore signs everybody out, so every read below is made with a session made after it.
    const afterRestore = await login('admin', 'admin');
    // Nothing in the archive billed as work, so the card draws the archive's Services catalog,
    // which is empty rather than absent.
    expect(await services(afterRestore)).toEqual([]);

    // Both tables were written by the schema that opened the restored file: a Service carrying a
    // Charge saves, and its schedule is read back with it.
    const pressureWashing = await saveService(afterRestore, {
      name: 'Pressure Washing',
      type: 'inclusive',
      unit: 'sf',
      charges: JSON.stringify([{ ceiling_qty: 1000, price_cents: 15000 }]),
    });
    expect(pressureWashing.charges).toMatchObject([{ ceiling_qty: 1000, price_cents: 15000 }]);
  });

  it('carries the Services table, their Charges, and the services image folder', async () => {
    const cookie = await login('admin', 'admin');
    const pressureWashing = await saveService(
      cookie,
      {
        name: 'Pressure Washing',
        type: 'inclusive',
        unit: 'sf',
        charges: JSON.stringify([
          { ceiling_qty: 1000, price_cents: 15000 },
          { ceiling_qty: 1500, price_cents: 28000 },
        ]),
      },
      await pngBytes()
    );

    const zip = await backupZip(cookie);

    // The photo lands in the folder the download carries, beside the row that names it.
    const entries = new AdmZip(zip).getEntries().map((entry) => entry.entryName);
    expect(entries).toContain('images/services/');
    expect(entries).toContain(`images/${pressureWashing.image_path}`);

    // And the archive's own database is the catalog, work included.
    readArchiveDb(zip, (db) => {
      const tables = (
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
          name: string;
        }>
      ).map((row) => row.name);
      expect(tables).toEqual(expect.arrayContaining(['services', 'service_charges']));

      expect(
        db
          .prepare('SELECT name, type, unit, price_cents FROM services WHERE id = ?')
          .get(pressureWashing.id)
      ).toEqual({ name: 'Pressure Washing', type: 'inclusive', unit: 'sf', price_cents: null });

      expect(
        db
          .prepare(
            'SELECT ceiling_qty, price_cents FROM service_charges WHERE service_id = ? ORDER BY sort_order'
          )
          .all(pressureWashing.id)
      ).toEqual([
        { ceiling_qty: 1000, price_cents: 15000 },
        { ceiling_qty: 1500, price_cents: 28000 },
      ]);
    });
  });

  it('puts Services back as saved, and leaves Products, their Colors and the quotes as they were', async () => {
    const cookie = await login('admin', 'admin');

    // The workstation as the seller saves it: a Color, a Product selling that Color, and a
    // quote issued from both — everything the archive has always carried.
    const carriedBlue = await saveColor(cookie, 'Carried Blue');
    const fascia = await saveProduct(cookie, 'Fascia');
    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: {
        quote_date: new Date().toISOString().slice(0, 10),
        customer_name: 'Archive Customer',
        items: [
          {
            product_id: fascia.id,
            material_type: 'Aluminum',
            size_id: fascia.sizeId,
            color_id: carriedBlue,
            quantity: 10,
          },
        ],
      },
    });
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    const quoteId = issued.body.quote.id as number;

    const pressureWashing = await saveService(
      cookie,
      {
        name: 'Pressure Washing',
        type: 'inclusive',
        unit: 'sf',
        charges: JSON.stringify([
          { ceiling_qty: 1000, price_cents: 15000 },
          { ceiling_qty: 1500, price_cents: 28000 },
        ]),
      },
      await pngBytes()
    );
    const photoPath = pressureWashing.image_path!;
    const stored = storedPhoto(photoPath);

    // What every card reads the moment the archive is taken.
    const saved = {
      services: await services(cookie),
      colors: await colors(cookie),
      products: (await api('/products', { cookie })).body,
      quote: (await api(`/quotes/${quoteId}`, { cookie })).body,
    };

    const zip = await backupZip(cookie);

    // Work done afterwards, which a restore has to drop: a second Color, a second Service,
    // and an edit that cuts the held Service's schedule to one Charge and removes its photo.
    await saveColor(cookie, 'Written After Backup');
    await saveService(cookie, {
      name: 'Written After Backup',
      type: 'inclusive',
      unit: 'ea',
      price_cents: '1000',
    });
    const cutShort = new FormData();
    cutShort.append('name', 'Pressure Washing');
    cutShort.append('type', 'inclusive');
    cutShort.append('unit', 'sf');
    cutShort.append('charges', JSON.stringify([{ ceiling_qty: 1000, price_cents: 15000 }]));
    cutShort.append('remove_image', 'true');
    const edited = await api(`/services/${pressureWashing.id}`, {
      method: 'PUT',
      form: cutShort,
      cookie,
    });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body.charges).toHaveLength(1);
    expect(edited.body.image_path).toBeNull();

    const restored = await restore(cookie, zip);
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);

    // Every Service back as saved — their Charges in the order they were written, their
    // photos with them — and the two written after the archive gone. Read with a session made
    // after the restore, which signed the one that ran it out like every other.
    const afterRestore = await login('admin', 'admin');
    expect(await services(afterRestore)).toEqual(saved.services);
    const served = await apiBuffer(`/images/${photoPath}`, afterRestore);
    expect(served.status).toBe(200);
    expect(Buffer.compare(served.buf, stored!)).toBe(0);

    // The Products card, the Colors it sells and the quote already issued: untouched, field by
    // field, since nothing about a restore reads a Service.
    expect(await colors(afterRestore)).toEqual(saved.colors);
    expect((await api('/products', { cookie: afterRestore })).body).toEqual(saved.products);
    expect((await api(`/quotes/${quoteId}`, { cookie: afterRestore })).body).toEqual(saved.quote);
  });

  it('restores an archive whose Charges table is empty, and reads those Services as Previews', async () => {
    const cookie = await login('admin', 'admin');
    // A Service with nothing to bill with, and one whose Price is its own: an empty Charges
    // table is a catalog that has not been filled in yet, not one that has lost anything.
    const skylight = await saveService(cookie, {
      name: 'Skylight Wash',
      type: 'inclusive',
      unit: 'sf',
      saveAsPreview: 'true',
    });
    const cleanup = await saveService(cookie, {
      name: 'Garden Cleanup',
      type: 'inclusive',
      unit: 'ea',
      price_cents: '6000',
    });

    const zip = await backupZip(cookie);
    const noCharges = archiveWith(zip, (db) => {
      db.exec('DELETE FROM service_charges;');
    });

    const restored = await restore(cookie, noCharges);
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);

    const afterRestore = await login('admin', 'admin');
    const rows = await services(afterRestore);
    const back = rows.find((row) => row.id === skylight.id);
    expect(back?.charges).toEqual([]);
    expect(back?.price_cents).toBeNull();
    // What the Services card reads to draw the badge: emptiness is a Preview, not a fault.
    expect(isServicePreview(back!)).toBe(true);

    expect(rows.find((row) => row.id === cleanup.id)?.price_cents).toBe(6000);
  });

  it('restores an archive taken before the catalog held a Charges table', async () => {
    const cookie = await login('admin', 'admin');
    const cleanup = await saveService(cookie, {
      name: 'Gutter Clearing',
      type: 'inclusive',
      unit: 'ea',
      price_cents: '4500',
    });

    const zip = await backupZip(cookie);
    // The Charges table is carried when present: a catalog that never held one is early,
    // not corrupt, and the schema puts the table back empty.
    const earlyArchive = archiveWith(zip, (db) => {
      db.exec('DROP TABLE service_charges;');
    });

    const restored = await restore(cookie, earlyArchive);
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);

    const afterRestore = await login('admin', 'admin');
    const rows = await services(afterRestore);
    expect(rows.find((row) => row.id === cleanup.id)?.charges).toEqual([]);
  });

  it('rebuilds no table, and serves the restored catalog without a restart', async () => {
    const cookie = await login('admin', 'admin');
    const pressureWashing = await saveService(cookie, {
      name: 'Pressure Washing',
      type: 'inclusive',
      unit: 'sf',
      charges: JSON.stringify([
        { ceiling_qty: 1000, price_cents: 15000 },
        { ceiling_qty: 1500, price_cents: 28000 },
      ]),
    });

    const zip = await backupZip(cookie);
    const archived = readArchiveDb(zip, schemaSnapshot);
    // The counter is what a dropped table loses, so the archive has to hold one for it to
    // mean anything: it stands at the id of the Service written above.
    expect(archived.sequences.find((row) => row.name === 'services')?.seq).toBe(
      pressureWashing.id
    );

    const restored = await restore(cookie, zip);
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);

    // The tables the archive carried are the tables the running app holds — the same shape,
    // with the counters that a drop would have taken — so no table was built over the file.
    // This is the suite's one assertion on the file rather than on a response: a table rebuilt
    // is a table dropped and created again, and nothing a caller sees tells that apart from a
    // table copied whole.
    expect(schemaSnapshot(getDb())).toEqual(archived);

    // A session made after the swap reads the restored catalog at once: there is nothing to
    // restart but the database handle.
    const afterRestore = await login('admin', 'admin');
    const rows = await services(afterRestore);
    expect(rows.find((row) => row.id === pressureWashing.id)?.name).toBe('Pressure Washing');
  });
});
