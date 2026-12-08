// The first administrator is a bootstrap account, not a shipped credential. When the database has
// no users the app plants one, and the password is either the one the deployment named or one
// generated for this run — never a word someone could look up and sign in with.

import { describe, expect, it } from 'vitest';
import { startTestApp } from './routes/testServer.ts';

const { api, login, getDb } = await startTestApp({
  label: 'adelco-initial-admin-',
  routers: async () => [],
});

const { ensureInitialAdminUser } = await import('./auth.ts');

/** Clears the users table so the next call is a bootstrap again. */
function emptyUsers(): void {
  getDb().prepare('DELETE FROM users').run();
}

describe('the initial administrator', () => {
  it('signs in with the password the deployment names, and reports nothing to print', async () => {
    emptyUsers();
    process.env.ADELCO_INITIAL_ADMIN_PASSWORD = 'deployment-chosen-password';

    const seeded = ensureInitialAdminUser();

    expect(seeded.created).toBe(true);
    expect(seeded.initialPassword).toBeUndefined();
    expect(await login('admin', 'deployment-chosen-password')).toBeTruthy();
  });

  it('generates a one-time password when the deployment names none', async () => {
    emptyUsers();
    delete process.env.ADELCO_INITIAL_ADMIN_PASSWORD;

    const seeded = ensureInitialAdminUser();

    expect(seeded.created).toBe(true);
    expect(seeded.initialPassword).toBeTruthy();
    expect(seeded.initialPassword!.length).toBeGreaterThanOrEqual(20);
    expect(await login('admin', seeded.initialPassword!)).toBeTruthy();

    // The password everyone knew about before is not a way in any more.
    const stale = await api('/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'admin' },
    });
    expect(stale.status).toBe(401);
  });

  it('leaves an existing administrator alone', () => {
    const existing = getDb().prepare('SELECT id FROM users WHERE username = ?').get('admin');
    expect(existing).toBeTruthy();

    expect(ensureInitialAdminUser()).toEqual({ created: false });
  });
});
