// Integration test for the validation a restored archive must pass: an archive that leaves nobody
// able to sign in is refused, and the catalog the seller already had stays live.

import AdmZip from 'adm-zip';
import Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { startTestApp } from './testServer.ts';

const { api, apiBuffer, login, getDb } = await startTestApp({
  label: 'adelco-restore-validation-',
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

/**
 * The same archive, with its `users` table rewritten by `mutate` before it is zipped back up. Every
 * other entry — the photos included — is the one the download wrote.
 */
function archiveWithCraftedUsers(
  zipBuffer: Buffer,
  mutate: (db: Database.Database) => void
): Buffer {
  const zip = new AdmZip(zipBuffer);
  const entry = zip.getEntry('adelco.db');
  expect(entry).not.toBeNull();

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adelco-crafted-archive-'));
  const dbPath = path.join(tmp, 'adelco.db');
  try {
    fs.writeFileSync(dbPath, entry!.getData());
    const db = new Database(dbPath);
    mutate(db);
    db.close();

    zip.updateFile('adelco.db', fs.readFileSync(dbPath));
    return zip.toBuffer();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** The same archive with every account disabled, so no administrator could sign in after it. */
function archiveWithoutActiveAdmin(zipBuffer: Buffer): Buffer {
  return archiveWithCraftedUsers(zipBuffer, (db) => {
    db.prepare('UPDATE users SET is_active = 0').run();
  });
}

/** The same archive with its administrators' stored hashes replaced by `storedHash`. */
function archiveWithAdminHash(zipBuffer: Buffer, storedHash: string): Buffer {
  return archiveWithCraftedUsers(zipBuffer, (db) => {
    db.prepare("UPDATE users SET password_hash = ? WHERE role = 'admin' AND is_active = 1").run(
      storedHash
    );
  });
}

/**
 * A hash in the format archives taken before `s2:` carry: `salt:hex`, derived by scrypt at the
 * parameters those archives were written with (`parseStoredHash`'s fallback), and written here from
 * node's own scrypt rather than from the app's, so the format is tested rather than restated.
 */
function legacyHash(password: string): string {
  const salt = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
  return `${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`;
}

/**
 * The live catalog as one image of it — the measure the interrupted-restore suite compares
 * (`backupRestoreAtomicity.test.ts`). `VACUUM INTO` writes the whole database out again, page for
 * page, so two images of the same catalog are the same bytes however each live file came to hold
 * them.
 *
 * One column is normalised out: the app stamps a session's `last_seen_at` as that session is used
 * (throttled to a minute, `server/auth.ts`), so a request reading the catalog may rewrite one
 * without the catalog changing. Every other column of a session row is compared like any other row,
 * which is what makes this the accounts and the sessions and not merely the catalog.
 */
function liveCatalogImage(): Buffer {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adelco-refused-archive-image-'));
  try {
    const imagePath = path.join(dir, 'catalog.db');
    getDb().exec(`VACUUM INTO '${imagePath}'`);
    const image = new Database(imagePath);
    try {
      image.prepare("UPDATE user_sessions SET last_seen_at = ''").run();
      image.exec('VACUUM');
    } finally {
      image.close();
    }
    return fs.readFileSync(imagePath);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('POST /api/backup/restore validation', () => {
  it('refuses an archive with no active administrator and keeps the live catalog', async () => {
    const cookie = await login('admin', 'admin');
    const mine = await api('/colors', {
      method: 'POST',
      cookie,
      body: { name: 'Survives Refused Archive', hex_code: '#333333' },
    });
    expect(mine.status).toBe(201);

    const zip = await backupZip(cookie);
    const refused = await restore(cookie, archiveWithoutActiveAdmin(zip));

    expect(refused.status).toBe(400);
    expect(refused.body.error).toContain('no active administrator');
    expect(await colorNames(cookie)).toContain('Survives Refused Archive');
  });

  it('refuses an archive whose only administrator carries a hash nothing can verify', async () => {
    const cookie = await login('admin', 'admin');
    const mine = await api('/colors', {
      method: 'POST',
      cookie,
      body: { name: 'Survives Unsignable Administrator', hex_code: '#444444' },
    });
    expect(mine.status).toBe(201);

    const zip = await backupZip(cookie);
    const before = liveCatalogImage();

    const refused = await restore(cookie, archiveWithAdminHash(zip, 'lost-hash'));

    expect(refused.status).toBe(400);
    expect(refused.body.error).toContain('no active administrator');
    // Nothing live moved: not the catalog, not the accounts in it, not one page of the file.
    const after = liveCatalogImage();
    expect(after.length, 'the size of the live catalog').toBe(before.length);
    expect(after.equals(before), 'the live catalog, page for page').toBe(true);
    expect(await colorNames(cookie)).toContain('Survives Unsignable Administrator');
    expect(await login('admin', 'admin')).toBeTruthy();
  });

  it('refuses an archive whose administrator hash parses but carries no digest', async () => {
    // `abcd:zz` reads as a salt and a digest, and the digest decodes to no bytes at all: there is
    // no password it could ever be checked against.
    const cookie = await login('admin', 'admin');
    const zip = await backupZip(cookie);

    const refused = await restore(cookie, archiveWithAdminHash(zip, 'abcd:zz'));

    expect(refused.status).toBe(400);
    expect(refused.body.error).toContain('no active administrator');
    expect(await login('admin', 'admin')).toBeTruthy();
  });

  // Kept last: it is the one case whose archive lands, and it leaves nobody signed in — the
  // account the archive carries is signed in to from here, with the password it carried.
  it('accepts an archive whose administrator carries a legacy salt:hex hash', async () => {
    const cookie = await login('admin', 'admin');
    const zip = await backupZip(cookie);

    const restored = await restore(
      cookie,
      archiveWithAdminHash(zip, legacyHash('legacy-password'))
    );

    expect(restored.status).toBe(200);
    expect(restored.body).toEqual({ restored: true });
    // An older archive is not refused for its age: the account it carries is one that signs in.
    expect(await login('admin', 'legacy-password')).toBeTruthy();
  });
});
