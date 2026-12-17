// Integration test for restoring a backup over the live database.
//
// Restoring replaces the file the app is running on, so the two things that matter are that a
// failed swap leaves the catalog the seller already had, and that a successful one brings the
// archived catalog back. Both are read through the real catalog route, because "the database is
// still there" only counts if the running app can still answer from it.

import fs from 'fs';
import path from 'path';
import { describe, expect, it, vi } from 'vitest';
import { startTestApp } from './testServer.ts';

const { api, apiBuffer, login, dataDir } = await startTestApp({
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
      failed = await restore(cookie, zip);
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

    const restored = await restore(cookie, zip);
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    expect(restored.body.restored).toBe(true);

    const names = await colorNames(cookie);
    expect(names).toContain('Kept In Backup');
    expect(names).not.toContain('Written After Backup');
  });
});

