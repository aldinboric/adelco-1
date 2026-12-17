// The first administrator is a bootstrap account, not a shipped credential. When the database has
// no users the app plants one, and the password is either the one the deployment named or one
// generated for this run — never a word someone could look up and sign in with.

import crypto from 'crypto';
import { describe, expect, it } from 'vitest';
import { startTestApp } from './routes/testServer.ts';

const { api, login, getDb } = await startTestApp({
  label: 'adelco-initial-admin-',
  routers: async () => [],
});

const { ensureInitialAdminUser, hashPasswordAsync, isVerifiablePasswordHash } = await import(
  './auth.ts'
);

/** Clears the users table so the next call is a bootstrap again. */
function emptyUsers(): void {
  getDb().prepare('DELETE FROM users').run();
}

/** A hash in the older format the archives taken before `s2:` carry: `salt:hex`, scrypt N=16384. */
function legacyHash(password: string): string {
  const salt = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
  return `${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`;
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

// Which stored hashes a password could be checked against at all. A restore asks this of the
// accounts an archive carries before it trades one catalog for another, so a hash that reads as a
// hash and checks nothing is the case that matters.
describe('a stored password hash', () => {
  it('is verifiable in the format this app writes today', async () => {
    expect(isVerifiablePasswordHash(await hashPasswordAsync('a password'))).toBe(true);
  });

  it('is verifiable in the older salt:hex format an early archive carries', () => {
    expect(isVerifiablePasswordHash(legacyHash('a password'))).toBe(true);
  });

  it('is not verifiable when it carries no digest at all', () => {
    expect(isVerifiablePasswordHash('lost-hash')).toBe(false);
    expect(isVerifiablePasswordHash('')).toBe(false);
  });

  it('is not verifiable when its digest decodes to no bytes', () => {
    // It parses — a salt and a digest — and the digest is not one scrypt ever derived.
    expect(isVerifiablePasswordHash('abcd:zz')).toBe(false);
    expect(isVerifiablePasswordHash(`abcd:${'ab'.repeat(63)}`)).toBe(false);
  });

  it('is not verifiable when there is no hash to read', () => {
    expect(isVerifiablePasswordHash(null)).toBe(false);
    expect(isVerifiablePasswordHash(undefined)).toBe(false);
  });

  it('reads a digest of the right length as one a password may have written', () => {
    // As far as a hash is judged with no password to try: no 64 bytes are distinguishable from a
    // real digest, so this is the limit of what the archive can be asked, not a gap in the rule.
    expect(isVerifiablePasswordHash(`abcd:${'ab'.repeat(64)}`)).toBe(true);
  });
});
