// Integration test for the backup archive's filename: the day it carries is the workstation's
// local day, printed by the same todayIsoDate() the quote screen and the PDF read (ADR-0012).
//
// The archive and the restore carry the users table, so they belong to the administrator alone.
// The permission module `backup_settings` still grants the workstation settings on the same
// screen; it does not grant the archive.

import fs from 'fs';
import os from 'os';
import { describe, expect, it } from 'vitest';
import { startTestApp } from './testServer.ts';

const { api, apiBuffer, login, baseUrl } = await startTestApp({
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
    // Other suites download too, so the check is the copies this request left behind, not the
    // absolute count: a concurrent worker's copy coming or going must not decide this test.
    const before = new Set(copies());
    const leaked = () => copies().filter((name) => !before.has(name));

    const res = await fetch(`${baseUrl}/api/backup/download`, { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
    await res.arrayBuffer();

    // The handler deletes the copy before it returns, but the body reaches the client first.
    for (let waited = 0; waited < 1000 && leaked().length > 0; waited += 25) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(leaked()).toHaveLength(0);
  });
});

/** A regular user granted the settings module, signed in once for this suite. */
let settingsUserCookie: string | null = null;
async function settingsUser(): Promise<string> {
  if (settingsUserCookie) return settingsUserCookie;
  const adminCookie = await login('admin', 'admin');
  const created = await api('/admin/users', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      username: 'settings-keeper',
      display_name: 'Settings Keeper',
      password: 'keeper-password-123',
      role: 'user',
      permissions: { backup_settings: true },
    },
  });
  expect(created.status).toBe(201);
  expect(created.body.role).toBe('user');
  expect(created.body.permissions.backup_settings).toBe(true);
  settingsUserCookie = await login('settings-keeper', 'keeper-password-123');
  return settingsUserCookie;
}

describe('backup archive access', () => {
  it('refuses the archive to a non-administrator granted the settings module', async () => {
    const cookie = await settingsUser();
    const res = await fetch(`${baseUrl}/api/backup/download`, { headers: { Cookie: cookie } });
    expect(res.status).toBe(403);
    // Drain the body so the socket closes before the suite takes the server down.
    await res.arrayBuffer();
  });

  it('refuses a restore to a non-administrator granted the settings module', async () => {
    const adminCookie = await login('admin', 'admin');
    const archive = await apiBuffer('/backup/download', adminCookie);
    expect(archive.status).toBe(200);

    const form = new FormData();
    form.append(
      'backup',
      new Blob([new Uint8Array(archive.buf)], { type: 'application/zip' }),
      'backup.zip'
    );
    const res = await api('/backup/restore', {
      method: 'POST',
      form,
      cookie: await settingsUser(),
    });
    expect(res.status).toBe(403);
  });

  it('still lets that user read and write the workstation settings', async () => {
    const cookie = await settingsUser();
    const read = await api('/settings', { cookie });
    expect(read.status).toBe(200);
    const written = await api('/settings', {
      method: 'PUT',
      cookie,
      body: { component_nesting_allowed: true },
    });
    expect(written.status).toBe(200);
    expect(written.body.component_nesting_allowed).toBe(true);
  });
});
