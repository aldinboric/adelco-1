// Integration test for a restore that lands whole or not at all: the database and `data/images/`
// both come from the archive, or the catalog is left exactly as it was.
//
// What the seller sees is what these tests read — the answer's status and sentence, the Colors
// and photos the running app still serves, and the bytes on disk before and after a request that
// failed. A disk failure is injected with a spy, never with `chmod`: in a container that runs as
// root the folder stays writable, and the test would pass without testing anything.

import AdmZip from 'adm-zip';
import Database from 'better-sqlite3';
import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { startTestApp } from './testServer.ts';

const { api, apiBuffer, login, getDb, dataDir } = await startTestApp({
  label: 'adelco-restore-atomicity-',
  routers: async () => {
    const { createBackupRouter } = await import('./backupRoutes.ts');
    const { createCatalogRouter } = await import('./catalogRoutes.ts');
    return [createCatalogRouter(), createBackupRouter()];
  },
});

/**
 * The one sentence a server fault answers with. Written out here rather than imported: it is a
 * promise made to the person reading the dialog, and a test that read it back from the code could
 * not notice the code changing it.
 */
const RESTORE_FAILED = 'Restore failed; the catalog was left exactly as it was.';

const LIVE_DB = path.join(dataDir, 'adelco.db');
const IMAGES = path.join(dataDir, 'images');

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

async function colorNames(cookie: string): Promise<string[]> {
  const res = await api('/colors', { cookie });
  expect(res.status).toBe(200);
  return (res.body as Array<{ name: string }>).map((color) => color.name);
}

async function markLiveCatalog(cookie: string, name: string): Promise<void> {
  const saved = await api('/colors', {
    method: 'POST',
    cookie,
    body: { name, hex_code: '#0a0b0c' },
  });
  expect(saved.status).toBe(201);
}

/** A PNG the panel accepts, since what is stored beside the row is a thumbnail of it. */
async function pngBytes(): Promise<Buffer> {
  return sharp({
    create: { width: 600, height: 400, channels: 3, background: { r: 8, g: 64, b: 145 } },
  })
    .png()
    .toBuffer();
}

/** A Product with one Material Type and one Size, saved with a photo, as the panel saves one. */
async function saveProduct(
  cookie: string,
  name: string,
  photo?: Buffer
): Promise<{ imagePath: string | null }> {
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
  if (photo) {
    form.append('image', new Blob([new Uint8Array(photo)], { type: 'image/png' }), 'photo.png');
  }
  const saved = await api('/products', { method: 'POST', form, cookie });
  expect(saved.status, JSON.stringify(saved.body)).toBe(201);
  return { imagePath: saved.body.image_path as string | null };
}

/** Every photo stored under `data/images/`, by the path a row carries, with its bytes. */
function storedPhotos(): Map<string, Buffer> {
  const photos = new Map<string, Buffer>();
  const walk = (dir: string, prefix: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, name);
      else photos.set(name, fs.readFileSync(full));
    }
  };
  if (fs.existsSync(IMAGES)) walk(IMAGES, '');
  return photos;
}

/**
 * The catalog as the bytes of one canonical image of it.
 *
 * `VACUUM INTO` writes the whole database out again, page for page, in one order — so two images
 * of the same catalog are the same bytes, however each live file came to hold them. The live file
 * itself is no measure: it is a working file, and any request rewrites a page of it (a
 * checkpoint, a session's `last_seen_at`) without the catalog changing at all. Those session rows
 * are the one thing the app writes by itself as it is read, so the image is normalised without
 * them: what is compared, byte for byte, is the catalog and the accounts in it.
 */
function catalogImage(): Buffer {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adelco-catalog-image-'));
  try {
    const imagePath = path.join(dir, 'catalog.db');
    getDb().exec(`VACUUM INTO '${imagePath}'`);
    const image = new Database(imagePath);
    try {
      image.prepare('DELETE FROM user_sessions').run();
      image.exec('VACUUM');
    } finally {
      image.close();
    }
    return fs.readFileSync(imagePath);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The catalog on disk: the database, and every photo the rows point at. */
interface Snapshot {
  db: Buffer;
  photos: Map<string, Buffer>;
}

function snapshot(): Snapshot {
  return { db: catalogImage(), photos: storedPhotos() };
}

/** The offset of the first byte two files disagree on, or -1 when they are the same bytes. */
function firstDifference(a: Buffer, b: Buffer): number {
  const shared = Math.min(a.length, b.length);
  for (let at = 0; at < shared; at += 1) {
    if (a[at] !== b[at]) return at;
  }
  return a.length === b.length ? -1 : shared;
}

/** Says the two snapshots are the same catalog, byte for byte. */
function expectSameCatalog(before: Snapshot, after: Snapshot): void {
  expect([...after.photos.keys()].sort(), 'the photos on disk').toEqual(
    [...before.photos.keys()].sort()
  );
  for (const [name, bytes] of before.photos) {
    expect(after.photos.get(name)?.equals(bytes), `the bytes of ${name}`).toBe(true);
  }
  expect(
    after.db.equals(before.db),
    `the catalog database (${before.db.length} → ${after.db.length} bytes, first difference at ${firstDifference(before.db, after.db)})`
  ).toBe(true);
}

/** The halves a restore stages and sets aside, and the marker it stands while they move. */
function leftovers(): string[] {
  return fs
    .readdirSync(dataDir)
    .filter(
      (name) =>
        name.endsWith('.restore-new') ||
        name.endsWith('.restore-old') ||
        // The marker a swap stands while it moves the live halves (server/restoreSettle.ts): it is
        // debris too, and a failed restore that left it would undo a catalog on the next boot.
        name === 'restore-in-progress'
    );
}

/** The same archive with every photo entry dropped, as one made by an install that held none. */
function archiveWithoutPhotos(zip: Buffer): Buffer {
  const source = new AdmZip(zip);
  const out = new AdmZip();
  for (const entry of source.getEntries()) {
    if (entry.entryName === 'adelco.db') out.addFile('adelco.db', entry.getData());
  }
  return out.toBuffer();
}

describe('POST /api/backup/restore atomicity', () => {
  it('leaves the catalog untouched when staging the photos fails', async () => {
    const cookie = await login('admin', 'admin');
    const product = await saveProduct(cookie, 'Fascia', await pngBytes());
    expect(product.imagePath).toBeTruthy();
    const zip = await backupZip(cookie);

    // Written after the archive was taken, so a restore that landed would drop it: the Color is
    // the marker that says which of the two catalogs the seller is left holding.
    await markLiveCatalog(cookie, 'Only In The Live Catalog');
    const before = snapshot();

    const cp = vi.spyOn(fs, 'cpSync').mockImplementation(() => {
      throw new Error('ENOSPC: no space left on device');
    });
    let failed;
    try {
      failed = await restore(cookie, zip);
    } finally {
      cp.mockRestore();
    }

    expect(failed.status, JSON.stringify(failed.body)).toBe(500);
    expect(failed.body.error).toBe(RESTORE_FAILED);
    expect(failed.body.error).not.toContain(dataDir);

    expectSameCatalog(before, snapshot());
    expect(await colorNames(cookie)).toContain('Only In The Live Catalog');
    const served = await apiBuffer(`/images/${product.imagePath}`, cookie);
    expect(served.status).toBe(200);
    expect(leftovers()).toEqual([]);
  });

  it('calls a full disk in the staging folder a server fault, not a bad archive', async () => {
    const cookie = await login('admin', 'admin');
    const product = await saveProduct(cookie, 'Gutter Guard', await pngBytes());
    expect(product.imagePath).toBeTruthy();
    const zip = await backupZip(cookie);
    await markLiveCatalog(cookie, 'Survives A Full Disk');
    const before = snapshot();

    // Unpacking the archive is where a restore first writes anything. A full disk there is the
    // workstation's fault, not the seller's: it must not be answered as an invalid backup, and
    // the sentence must not carry the folder it happened in.
    const write = vi.spyOn(fs, 'writeFileSync').mockImplementation(() => {
      throw Object.assign(new Error('ENOSPC: no space left on device, write'), {
        code: 'ENOSPC',
      });
    });
    let failed;
    try {
      failed = await restore(cookie, zip);
    } finally {
      write.mockRestore();
    }

    expect(failed.status, JSON.stringify(failed.body)).toBe(500);
    expect(failed.body.error).toBe(RESTORE_FAILED);
    expect(failed.body.error).not.toContain(dataDir);

    expectSameCatalog(before, snapshot());
    expect(await colorNames(cookie)).toContain('Survives A Full Disk');
    expect(leftovers()).toEqual([]);
  });

  it("puts the seller's photos back when the archive's folder cannot take their place", async () => {
    const cookie = await login('admin', 'admin');
    const product = await saveProduct(cookie, 'Downpipes', await pngBytes());
    expect(product.imagePath).toBeTruthy();
    const zip = await backupZip(cookie);
    await markLiveCatalog(cookie, 'Survives A Failed Photo Swap');
    const before = snapshot();

    // The second of the two photo renames — the folder going back into its own name. The first
    // one has already moved the seller's photos aside, so they are returned by a rename of their
    // own rather than found where they were left. It fails once: the swap that could not happen
    // is the swap, and putting the folder back is what the route then has to manage.
    const realRenameSync = fs.renameSync;
    let refusedSwap = false;
    const rename = vi.spyOn(fs, 'renameSync').mockImplementation(((
      from: fs.PathLike,
      to: fs.PathLike
    ) => {
      if (String(to) === IMAGES && !refusedSwap) {
        refusedSwap = true;
        throw new Error('EBUSY: resource busy or locked');
      }
      realRenameSync(from, to);
    }) as typeof fs.renameSync);
    let failed;
    try {
      failed = await restore(cookie, zip);
    } finally {
      rename.mockRestore();
    }

    expect(failed.status, JSON.stringify(failed.body)).toBe(500);
    expect(failed.body.error).toBe(RESTORE_FAILED);
    expect(failed.body.error).not.toContain(dataDir);

    expectSameCatalog(before, snapshot());
    expect(await colorNames(cookie)).toContain('Survives A Failed Photo Swap');
    const served = await apiBuffer(`/images/${product.imagePath}`, cookie);
    expect(served.status).toBe(200);
    expect(leftovers()).toEqual([]);
  });

  it('puts both halves back when the database cannot take the archived one', async () => {
    const cookie = await login('admin', 'admin');
    const product = await saveProduct(cookie, 'Standing Seam', await pngBytes());
    expect(product.imagePath).toBeTruthy();
    const zip = await backupZip(cookie);
    await markLiveCatalog(cookie, 'Survives A Failed Database Swap');
    const before = snapshot();

    // The database's own rename, the last of the swap: by then the archive's photos are live and
    // have to be put back too, or the seller would keep one half of each snapshot. It fails once,
    // so the copy set aside can still take the name back.
    const realRenameSync = fs.renameSync;
    let refusedSwap = false;
    const rename = vi.spyOn(fs, 'renameSync').mockImplementation(((
      from: fs.PathLike,
      to: fs.PathLike
    ) => {
      if (String(to) === LIVE_DB && !refusedSwap) {
        refusedSwap = true;
        throw new Error('EACCES: permission denied');
      }
      realRenameSync(from, to);
    }) as typeof fs.renameSync);
    let failed;
    try {
      failed = await restore(cookie, zip);
    } finally {
      rename.mockRestore();
    }

    expect(failed.status, JSON.stringify(failed.body)).toBe(500);
    expect(failed.body.error).toBe(RESTORE_FAILED);
    expect(failed.body.error).not.toContain(dataDir);

    expectSameCatalog(before, snapshot());
    expect(await colorNames(cookie)).toContain('Survives A Failed Database Swap');
    const served = await apiBuffer(`/images/${product.imagePath}`, cookie);
    expect(served.status).toBe(200);
    expect(leftovers()).toEqual([]);
  });

  it('brings the database and the photos from the archive together', async () => {
    const cookie = await login('admin', 'admin');
    const archived = await saveProduct(cookie, 'Soffit', await pngBytes());
    expect(archived.imagePath).toBeTruthy();
    const zip = await backupZip(cookie);

    // Both written after the archive was taken: a restore that landed takes the Color and the
    // second Product's photo away, and brings the first Product's photo back.
    await markLiveCatalog(cookie, 'Written After Backup');
    const later = await saveProduct(cookie, 'Added After Backup', await pngBytes());
    expect(later.imagePath).toBeTruthy();

    const restored = await restore(cookie, zip);

    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    expect(restored.body).toEqual({ restored: true });
    // A restore signs every session out, so what follows is read with a session made after it.
    const afterRestore = await login('admin', 'admin');
    expect(await colorNames(afterRestore)).not.toContain('Written After Backup');
    const archivedPhoto = await apiBuffer(`/images/${archived.imagePath}`, afterRestore);
    expect(archivedPhoto.status).toBe(200);
    const laterPhoto = await apiBuffer(`/images/${later.imagePath}`, afterRestore);
    expect(laterPhoto.status).toBe(404);
    expect(leftovers()).toEqual([]);
  });

  it('restores an archive carrying no photos as an empty folder', async () => {
    const cookie = await login('admin', 'admin');
    await saveProduct(cookie, 'Ridge Cap', await pngBytes());
    const zip = await backupZip(cookie);
    // A photo taken after the archive was: the archive holds none, so the restored catalog holds
    // none either. Keeping the seller's would leave one snapshot's rows beside another's photos.
    const later = await saveProduct(cookie, 'Photographed Later', await pngBytes());
    expect(later.imagePath).toBeTruthy();

    const restored = await restore(cookie, archiveWithoutPhotos(zip));

    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    expect(restored.body).toEqual({ restored: true });
    expect(fs.existsSync(IMAGES), 'the photo folder the catalog writes into').toBe(true);
    expect([...storedPhotos().keys()]).toEqual([]);
    // Signed out with the swap, so the photo is asked for with a session made after it.
    const afterRestore = await login('admin', 'admin');
    const laterPhoto = await apiBuffer(`/images/${later.imagePath}`, afterRestore);
    expect(laterPhoto.status).toBe(404);
    expect(leftovers()).toEqual([]);
  });
});
