// Integration test for the backup archive's filename: the day it carries is the workstation's
// local day, printed by the same todayIsoDate() the quote screen and the PDF read (ADR-0012).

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
});
