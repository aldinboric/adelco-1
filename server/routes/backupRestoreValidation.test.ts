// Integration test for the validation a restored archive must pass: an archive that leaves nobody
// able to sign in is refused, and the catalog the seller already had stays live.

import AdmZip from 'adm-zip';
import Database from 'better-sqlite3';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { startTestApp } from './testServer.ts';

const { api, apiBuffer, login } = await startTestApp({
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

/** The same archive with every account disabled, so no administrator could sign in after it. */
function archiveWithoutActiveAdmin(zipBuffer: Buffer): Buffer {
  const zip = new AdmZip(zipBuffer);
  const entry = zip.getEntry('adelco.db');
  expect(entry).not.toBeNull();

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adelco-no-admin-'));
  const dbPath = path.join(tmp, 'adelco.db');
  try {
    fs.writeFileSync(dbPath, entry!.getData());
    const db = new Database(dbPath);
    db.prepare('UPDATE users SET is_active = 0').run();
    db.close();

    const out = new AdmZip();
    out.addLocalFile(dbPath, '', 'adelco.db');
    return out.toBuffer();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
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
});
