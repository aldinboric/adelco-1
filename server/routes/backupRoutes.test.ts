// Integration test for the backup archive's filename: the day it carries is the workstation's
// local day, printed by the same todayIsoDate() the quote screen and the PDF read (ADR-0012).

import fs from 'fs';
import os from 'os';
import { describe, expect, it } from 'vitest';
import { startTestApp } from './testServer.ts';

const { login, baseUrl } = await startTestApp({
  label: 'adelco-backup-route-',
  routers: async () => {
    const { createBackupRouter } = await import('./backupRoutes.ts');
    return [createBackupRouter()];
  },
});

const { todayIsoDate } = await import('../../shared/format.ts');

describe('GET /api/backup/download', () => {
  it("names the archive with the workstation's day", async () => {
    const cookie = await login('admin', 'admin');
    const res = await fetch(`${baseUrl}/api/backup/download`, { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/zip');
    expect(res.headers.get('content-disposition')).toContain(
      `AdelCo-Backup-${todayIsoDate()}.zip`
    );
    // Drain the body so the socket closes before the suite takes the server down.
    await res.arrayBuffer();
  });

  it('leaves no copy of the database in the temporary directory', async () => {
    const cookie = await login('admin', 'admin');
    // The suite's own throwaway directory carries the -route- label, so only the copies the
    // download route makes are counted, and before/after rather than an absolute number: debris
    // from an earlier run cannot decide this test.
    const copies = () =>
      fs
        .readdirSync(os.tmpdir())
        .filter(
          (name) => name.startsWith('adelco-backup-') && !name.startsWith('adelco-backup-route-')
        );
    const before = copies().length;

    const res = await fetch(`${baseUrl}/api/backup/download`, { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
    await res.arrayBuffer();

    // The handler deletes the copy before it returns, but the body reaches the client first.
    for (let waited = 0; waited < 1000 && copies().length > before; waited += 25) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(copies()).toHaveLength(before);
  });
});
