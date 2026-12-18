// Integration test for restoring a backup over the live database.
//
// Restoring replaces the file the app is running on, so the things that matter are that a failed
// swap leaves the catalog the seller already had, that a successful one brings the archived
// catalog back, and that it leaves nobody signed in on a session the archive happened to carry.
// Each is read through the real catalog route, because "the database is still there" only counts
// if the running app can still answer from it.

import AdmZip from 'adm-zip';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { startTestApp } from './testServer.ts';

const { api, apiBuffer, login, restoreBackup, dataDir } = await startTestApp({
  // Not prefixed `adelco-backup-`: the download suite counts temporary directories by that
  // prefix, and a second suite living under it would appear to that count as leaked debris.
  label: 'adelco-restore-route-',
  routers: async () => {
    const { createBackupRouter } = await import('./backupRoutes.ts');
    const { createCatalogRouter } = await import('./catalogRoutes.ts');
    return [createCatalogRouter(), createBackupRouter()];
  },
});

async function backupZip(cookie: string): Promise<Buffer> {
  const res = await apiBuffer('/backup/download', cookie);
  expect(res.status).toBe(200);
  return res.buf;
}

async function colorNames(cookie: string): Promise<string[]> {
  const res = await api('/colors', { cookie });
  expect(res.status).toBe(200);
  return (res.body as Array<{ name: string }>).map((color) => color.name);
}

describe('POST /api/backup/restore', () => {
  it('keeps the live catalog when the swap cannot happen', async () => {
    const cookie = await login('admin', 'admin');
    const mine = await api('/colors', {
      method: 'POST',
      cookie,
      body: { name: 'Restore Guard Blue', hex_code: '#123456' },
    });
    expect(mine.status).toBe(201);

    const zip = await backupZip(cookie);

    // The swap is the rename of the staged copy over the live file. Make it fail and check what
    // the seller is left with. The removals are watched too, by every call that could take the
    // live file away (unlink, rm): a swap that removes it before it replaces it would pass a "the
    // app still answers" check only by luck, and would lose the catalog whenever the rename then
    // failed.
    const liveDb = path.join(dataDir, 'adelco.db');
    const removed: string[] = [];
    const unlink = vi.spyOn(fs, 'unlinkSync').mockImplementation(((target: fs.PathLike) => {
      removed.push(String(target));
    }) as never);
    const realRmSync = fs.rmSync;
    const rm = vi.spyOn(fs, 'rmSync').mockImplementation(((
      target: fs.PathLike,
      options?: fs.RmOptions
    ) => {
      removed.push(String(target));
      realRmSync(target, options);
    }) as typeof fs.rmSync);
    const rename = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw new Error('disk full');
    });
    let failed;
    try {
      failed = await restoreBackup(cookie, zip);
    } finally {
      rename.mockRestore();
      rm.mockRestore();
      unlink.mockRestore();
    }

    expect(failed.status).toBe(500);
    // The answer is the one fixed sentence, not the errno and the folder the swap failed in: the
    // seller's dialog is no place to read a filesystem from.
    expect(failed.body.error).toBe('Restore failed; the catalog was left exactly as it was.');
    expect(failed.body.error).not.toContain(dataDir);
    expect(removed).not.toContain(liveDb);

    // The app is still answering from the database it had, mine included.
    expect(await colorNames(cookie)).toContain('Restore Guard Blue');
  });

  it('puts the archived catalog back when the swap succeeds', async () => {
    const cookie = await login('admin', 'admin');

    const kept = await api('/colors', {
      method: 'POST',
      cookie,
      body: { name: 'Kept In Backup', hex_code: '#111111' },
    });
    expect(kept.status).toBe(201);
    const zip = await backupZip(cookie);

    // Written after the backup was taken, so a restore has to drop it.
    const dropped = await api('/colors', {
      method: 'POST',
      cookie,
      body: { name: 'Written After Backup', hex_code: '#222222' },
    });
    expect(dropped.status).toBe(201);

    const restored = await restoreBackup(cookie, zip);
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    expect(restored.body.restored).toBe(true);

    // The restore signed the session that ran it out, like every other, so the catalog it brought
    // back is read with a session made after it.
    const names = await colorNames(await login('admin', 'admin'));
    expect(names).toContain('Kept In Backup');
    expect(names).not.toContain('Written After Backup');
  });

  // The invariant this route exists for, asked of a real download: a backup the app writes is a
  // backup the app can restore. The export writes one entry per quote photo, and restore used to
  // refuse an archive carrying more than a thousand of them — so a catalog of some 270 issued
  // quotes downloaded a file its own app would not read back, and nothing said so until the day
  // it mattered. The photos folder is this case's alone to fill; no other case here reads it.
  it('restores an archive carrying more photos than the app once refused', async () => {
    const cookie = await login('admin', 'admin');

    // The count restore refused at before `server/backupLimits.ts` owned the cap and set it above
    // what the upload cap can carry. Kept as a constant of this case alone, and deliberately not
    // read from that module: it is what the app used to answer, which the module is not the record
    // of.
    const entriesTheOldRestoreRefusedAt = 1000;

    // Photographs as the catalog stores them, written by the store itself: the folder an issued
    // quote keeps its own copy of each line's photo in (ADR-0023). One is put through
    // `processCatalogImage` and copied, so the archive below weighs what an archive of real photos
    // weighs — some 6 KB each, not the 300 bytes a flat square would.
    const { processCatalogImage } = await import('../catalogImage.ts');
    const quotesDir = path.join(dataDir, 'images', 'quotes');
    const source = Buffer.alloc(200 * 150 * 3);
    for (let y = 0, at = 0; y < 150; y += 1) {
      for (let x = 0; x < 200; x += 1) {
        source[at++] = Math.floor((x * 1.2) / 32) * 32;
        source[at++] = Math.min(255, Math.floor((y * 1.6) / 32) * 32);
        source[at++] = Math.min(255, Math.floor(((x + y) * 0.8) / 32) * 32);
      }
    }
    const stored = await processCatalogImage(
      await sharp(source, { raw: { width: 200, height: 150, channels: 3 } }).png().toBuffer(),
      quotesDir
    );
    const photo = fs.readFileSync(path.join(dataDir, 'images', stored));
    expect(photo.length, 'a stored photo weighs what a photograph weighs').toBeGreaterThan(4 * 1024);

    for (let index = 0; index < 1200; index += 1) {
      fs.writeFileSync(path.join(quotesDir, `quote-${index}.png`), photo);
    }

    const zip = await backupZip(cookie);
    // The archive in hand is above the count the old restore refused at, so this is the file that
    // used to download and then be turned away.
    expect(new AdmZip(zip).getEntries().length).toBeGreaterThan(entriesTheOldRestoreRefusedAt);

    const restored = await restoreBackup(cookie, zip);
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    expect(restored.body).toEqual({ restored: true });

    // The archive is the truth about the photos too: they are all here afterwards, in the folder
    // the catalog serves them from.
    expect(fs.readdirSync(path.join(dataDir, 'images', 'quotes'))).toHaveLength(1201);
  });

  // A quote issued before the store named its copies by content carries a timestamped name, and an
  // archive written then carries the file under that name. Restoring one is no migration: the path
  // is a string in the row, the file is a file, and the route serves it as it always did (ADR-0025).
  it("restores a quote's Photo under the name an older archive gave it", async () => {
    const cookie = await login('admin', 'admin');

    // A snapshot named as the store named them before content addressing: the millisecond it was
    // written, six random characters, the extension.
    const legacyName = 'quote-1766000000000-legacy1.png';
    const quotesDir = path.join(dataDir, 'images', 'quotes');
    fs.mkdirSync(quotesDir, { recursive: true });
    const photo = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 12, g: 96, b: 168 } },
    })
      .png()
      .toBuffer();
    fs.writeFileSync(path.join(quotesDir, legacyName), photo);

    // The archive names it exactly as the row does, and restore reads the archive, not the row.
    const zip = await backupZip(cookie);
    expect(new AdmZip(zip).getEntry(`images/quotes/${legacyName}`)).toBeTruthy();

    const restored = await restoreBackup(cookie, zip);
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);

    // Under the same name, byte for byte, and readable by the route that serves a quote's photos.
    expect(fs.readFileSync(path.join(quotesDir, legacyName)).equals(photo)).toBe(true);
    const served = await apiBuffer(`/images/quotes/${legacyName}`, await login('admin', 'admin'));
    expect(served.status).toBe(200);
    expect(served.buf.equals(photo)).toBe(true);
  });

  // The archive is a copy of the whole database, `user_sessions` with it, so a cookie revoked
  // after the archive was taken — signed out here, but the same for a password reset or a
  // deactivated account — is a row the archive still holds. A restore that left the table alone
  // would hand it back valid.
  it('leaves nobody signed in on a session the archive carried', async () => {
    const carried = await login('admin', 'admin');
    const kept = await api('/colors', {
      method: 'POST',
      cookie: carried,
      body: { name: 'Read With The New Cookie', hex_code: '#555555' },
    });
    expect(kept.status).toBe(201);
    const zip = await backupZip(carried);

    const out = await api('/auth/logout', { method: 'POST', cookie: carried });
    expect(out.status, JSON.stringify(out.body)).toBe(200);
    expect(
      (await api('/auth/me', { cookie: carried })).status,
      'the cookie, signed out before the restore'
    ).toBe(401);

    // A restore is a request like any other and it needs a session of its own. This one was made
    // after the archive was taken, so the archive holds no row of it at all — it dies with the
    // swap, and the session that ran the restore is not kept either.
    const restorer = await login('admin', 'admin');
    const restored = await restoreBackup(restorer, zip);
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    expect(restored.body.restored).toBe(true);

    expect(
      (await api('/auth/me', { cookie: carried })).status,
      'the cookie the archive carried'
    ).toBe(401);
    expect(
      (await api('/auth/me', { cookie: restorer })).status,
      'the cookie that ran the restore'
    ).toBe(401);

    // The password the archive was taken with still opens the door, and the new cookie reads the
    // catalog the restore brought back.
    const afterRestore = await login('admin', 'admin');
    const me = await api('/auth/me', { cookie: afterRestore });
    expect(me.status, JSON.stringify(me.body)).toBe(200);
    expect(me.body.user.username).toBe('admin');
    expect(await colorNames(afterRestore)).toContain('Read With The New Cookie');
  });
});

