// The first administrator is a bootstrap account, not a shipped credential. When the database has
// no users the app plants one, and the password is either the one the deployment named or one
// generated for this run — never a word someone could look up and sign in with.

import crypto from 'crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './routes/testServer.ts';

const { api, baseUrl, login, getDb } = await startTestApp({
  label: 'adelco-initial-admin-',
  routers: async () => [],
});

const { ensureInitialAdminUser, hashPasswordAsync, isVerifiablePasswordHash, reserveLoginAttempt } =
  await import('./auth.ts');

/**
 * One sign-in attempt, read down to the headers. The refusal's sentence and the wait it states are
 * part of what the route promises, so this asks with `fetch` rather than through the harness'
 * JSON-only `api`.
 */
async function signIn(
  username: string,
  password: string
): Promise<{ status: number; error?: string; retryAfter: string | null }> {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const body = await res.json().catch(() => null);
  return { status: res.status, error: body?.error, retryAfter: res.headers.get('retry-after') };
}

/** An account this file signs in as, written behind the API's back with a password it knows. */
async function seedAccount(username: string, password: string): Promise<void> {
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO users (username, display_name, password_hash, role, is_active,
         must_change_password, permissions_json, created_at, updated_at, last_login_at)
       VALUES (?, ?, ?, 'user', 1, 0, '{}', ?, ?, NULL)`
    )
    .run(username, username, await hashPasswordAsync(password), now, now);
}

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

// ---------------------------------------------------------------------------------------------
// A session's last seen time
//
// The throttle is a minute wide, and the server answering the requests runs in this process: the
// test does not wait for the minute, it ages the row behind the API's back and lets the next
// request be the one that must notice. The sign-in here is a real one and it gives its lockout
// attempt back, so it spends none of the address budget the block below counts out.
// ---------------------------------------------------------------------------------------------

describe("a signed-in session's last seen time", () => {
  const username = 'session-throttle';
  const password = 'their-password-123';
  let cookie: string;

  beforeAll(async () => {
    await seedAccount(username, password);
    cookie = await login(username, password);
  });

  /** The session row this account holds, read behind the API's back. */
  function lastSeenAt(): string {
    const row = getDb()
      .prepare(
        `SELECT s.last_seen_at AS last_seen_at
         FROM user_sessions s
         JOIN users u ON u.id = s.user_id
         WHERE u.username = ?`
      )
      .get(username) as { last_seen_at: string };
    return row.last_seen_at;
  }

  /** Ages the session by two minutes, so the next request is the one that must advance it. */
  function ageSessionByTwoMinutes(): string {
    const stale = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    getDb()
      .prepare(
        `UPDATE user_sessions SET last_seen_at = ?
         WHERE user_id = (SELECT id FROM users WHERE username = ?)`
      )
      .run(stale, username);
    return stale;
  }

  /** How many rows this connection has written since it opened — the writes a request commits. */
  function rowsWritten(): number {
    const counted = getDb().prepare('SELECT total_changes() AS written').get() as { written: number };
    return counted.written;
  }

  it('advances once a minute, not once a request', async () => {
    const stale = ageSessionByTwoMinutes();

    // The request that arrives after the minute advances it.
    expect((await api('/auth/me', { cookie })).status).toBe(200);
    const advanced = lastSeenAt();
    expect(Date.parse(advanced)).toBeGreaterThan(Date.parse(stale));

    // The request right after it, still inside that minute, leaves it where the first one put it —
    // and leaves the database untouched, which a rewrite carrying the same millisecond would not.
    const written = rowsWritten();
    expect((await api('/auth/me', { cookie })).status).toBe(200);
    expect(lastSeenAt()).toBe(advanced);
    expect(rowsWritten()).toBe(written);

    // Another minute gone, and the next request advances it again.
    const staleAgain = ageSessionByTwoMinutes();
    expect((await api('/auth/me', { cookie })).status).toBe(200);
    expect(Date.parse(lastSeenAt())).toBeGreaterThan(Date.parse(staleAgain));
  });

  it('answers with the account, not with the row it was read from', async () => {
    const me = await api('/auth/me', { cookie });

    expect(me.status).toBe(200);
    // The session columns the read needed to answer at all stay where they were read.
    expect(me.body.user).not.toHaveProperty('last_seen_at');
    expect(me.body.user).not.toHaveProperty('session_id');
    expect(me.body.user).not.toHaveProperty('session_expires_at');
    expect(me.body.user.username).toBe(username);
  });
});

// ---------------------------------------------------------------------------------------------
// A session's lifetime
//
// The span is 400 days — the longest a browser lets a persistent cookie live — so nothing here
// waits: the tests read the cookie a sign-in set and move the row's expiry behind the API's
// back, the same way the last-seen tests above age its `last_seen_at`. Every sign-in here
// succeeds and gives its attempt back, so none of the address budget the lockout tests below
// count out is spent.
// ---------------------------------------------------------------------------------------------

describe("a session's lifetime", () => {
  const password = 'their-password-123';

  /** Signs in a fresh account, returning its cookie and the whole Set-Cookie header. */
  async function signInFresh(username: string): Promise<{ cookie: string; setCookie: string }> {
    await seedAccount(username, password);
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    expect(res.status).toBe(200);
    const setCookie = res.headers.get('set-cookie') ?? '';
    return { cookie: setCookie.split(';')[0], setCookie };
  }

  /** The session row's expiry, read behind the API's back. */
  function expiryOf(username: string): string {
    const row = getDb()
      .prepare(
        `SELECT s.expires_at AS expires_at
         FROM user_sessions s
         JOIN users u ON u.id = s.user_id
         WHERE u.username = ?`
      )
      .get(username) as { expires_at: string };
    return row.expires_at;
  }

  /** Moves the session's expiry where the test needs it, behind the API's back. */
  function setExpiryOf(username: string, iso: string): void {
    getDb()
      .prepare(
        `UPDATE user_sessions SET expires_at = ?
         WHERE user_id = (SELECT id FROM users WHERE username = ?)`
      )
      .run(iso, username);
  }

  /** One authenticated request read down to its headers, for the Set-Cookie a renewal sets. */
  async function meRaw(cookie: string): Promise<{ status: number; setCookie: string | null }> {
    const res = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookie } });
    return { status: res.status, setCookie: res.headers.get('set-cookie') };
  }

  const FOUR_HUNDRED_DAYS_SEC = 400 * 24 * 60 * 60;

  it('sets a cookie that lives as long as a browser lets a cookie live', async () => {
    const { setCookie } = await signInFresh('lifetime-cookie');

    expect(/Max-Age=(\d+)/.exec(setCookie)?.[1]).toBe(String(FOUR_HUNDRED_DAYS_SEC));
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain('SameSite=Lax');
  });

  it('stores the same span on the session row', async () => {
    await signInFresh('lifetime-row');

    const remaining = Date.parse(expiryOf('lifetime-row')) - Date.now();
    expect(remaining).toBeGreaterThan(399 * 24 * 60 * 60 * 1000);
    expect(remaining).toBeLessThanOrEqual(400 * 24 * 60 * 60 * 1000);
  });

  it('refuses a session whose row has expired, clears the cookie and deletes the row', async () => {
    const { cookie } = await signInFresh('lifetime-expired');
    setExpiryOf('lifetime-expired', new Date(Date.now() - 1000).toISOString());

    const me = await api('/auth/me', { cookie });
    expect(me.status).toBe(401);
    // The refusal clears the cookie — the empty first segment of a Max-Age=0 Set-Cookie.
    expect(me.cookie).toBe('adelco_session=');
    const left = getDb()
      .prepare(
        `SELECT COUNT(*) AS cnt FROM user_sessions s
         JOIN users u ON u.id = s.user_id WHERE u.username = ?`
      )
      .get('lifetime-expired') as { cnt: number };
    expect(left.cnt).toBe(0);
  });

  it('renews a session whose remaining life has fallen under half its span', async () => {
    const { cookie } = await signInFresh('lifetime-renewed');
    // 100 days remaining — under the 200-day line the renewal turns on.
    setExpiryOf('lifetime-renewed', new Date(Date.now() + 100 * 24 * 60 * 60 * 1000).toISOString());

    const me = await meRaw(cookie);
    expect(me.status).toBe(200);
    // The response carries the session cookie again, with a fresh Max-Age…
    expect(me.setCookie).toBeTruthy();
    expect(/Max-Age=(\d+)/.exec(me.setCookie!)?.[1]).toBe(String(FOUR_HUNDRED_DAYS_SEC));
    // …and the row's expiry has moved a full span out.
    const remaining = Date.parse(expiryOf('lifetime-renewed')) - Date.now();
    expect(remaining).toBeGreaterThan(399 * 24 * 60 * 60 * 1000);
  });

  it('leaves a session with most of its span remaining untouched', async () => {
    const { cookie } = await signInFresh('lifetime-fresh');
    const before = expiryOf('lifetime-fresh');

    const me = await meRaw(cookie);
    expect(me.status).toBe(200);
    // No Set-Cookie at all: a fresh session is nowhere near the renewal line.
    expect(me.setCookie).toBeNull();
    expect(expiryOf('lifetime-fresh')).toBe(before);
  });
});

// ---------------------------------------------------------------------------------------------
// The sign-in lockout
//
// Every request in this file reaches the app from one client address, and the limiter's counts live
// in one process's memory: 127.0.0.1 may spend twenty attempts in fifteen minutes. The bootstrap
// above spends one, each door's lockout spends five, and the window a right password still fits in
// spends four — all twenty. The tests are ordered to keep to that, and the flood, which fills both
// maps with addresses nobody has used, comes last because it makes the limiter give records back.
// ---------------------------------------------------------------------------------------------

describe('thirty wrong passwords arriving together', () => {
  it('are five attempts, not thirty', async () => {
    // A ceiling on guesses is a ceiling only if an attempt is counted where it starts. These
    // arrive inside the ~60 ms of scrypt each one needs, so every one of them used to read the
    // same pre-limit count and pass.
    const answers = await Promise.all(
      Array.from({ length: 30 }, () => signIn('lockout-parallel', 'not-the-password'))
    );

    const counted = answers.filter((answer) => answer.status === 401);
    const refused = answers.filter((answer) => answer.status === 429);

    expect(counted.length).toBeLessThanOrEqual(5);
    expect(refused.length).toBe(30 - counted.length);
    expect(refused.every((answer) => Number(answer.retryAfter) > 0)).toBe(true);
  });
});

describe('eight wrong passwords one at a time', () => {
  it('are five attempts and three refusals, each stating how long to wait', async () => {
    const answers = [];
    for (let attempt = 0; attempt < 8; attempt += 1) {
      answers.push(await signIn('lockout-sequential', 'not-the-password'));
    }

    expect(answers.map((answer) => answer.status)).toEqual([401, 401, 401, 401, 401, 429, 429, 429]);

    // The wrong password is refused with one sentence, and the lockout with another: the second is
    // the one that states the wait, in the body and in the header, and it is unchanged.
    expect(answers[0].error).toBe('Invalid username or password.');
    for (const refusal of answers.filter((answer) => answer.status === 429)) {
      expect(refusal.error).toBe(
        'Too many failed sign-in attempts. Please wait 15 minute(s) and try again.'
      );
      expect(Number(refusal.retryAfter)).toBeGreaterThan(14 * 60);
      expect(Number(refusal.retryAfter)).toBeLessThanOrEqual(15 * 60);
    }
  });
});

describe('a correct password inside the window', () => {
  it('signs in, and gives back the attempt it was counted as', async () => {
    const username = 'lockout-correct';
    const password = 'the-right-password-123';
    await seedAccount(username, password);

    for (let attempt = 0; attempt < 4; attempt += 1) {
      expect((await signIn(username, 'not-the-password')).status).toBe(401);
    }

    // Four counted, so the fifth attempt is still the account's to spend.
    expect((await signIn(username, password)).status).toBe(200);

    // And the sign-in gave its own attempt back: a success that kept its slot leaves five counted,
    // which would refuse this one.
    expect((await signIn(username, password)).status).toBe(200);
  });
});

describe('twenty successful sign-ins from one address', () => {
  it('do not lock that address out', async () => {
    // A reservation touches both counts. A success that gave back only its name's slot would raise
    // the address's count once per sign-in, and an office of one address would block itself.
    const address = '198.51.100.20';
    for (let desk = 0; desk < 20; desk += 1) {
      const counted = reserveLoginAttempt(address, `desk-${desk}`);
      if (!counted.allowed) throw new Error(`sign-in ${desk + 1} from ${address} was refused`);
      counted.reservation.release();
    }

    const next = reserveLoginAttempt(address, 'someone-else');
    if (!next.allowed) throw new Error(`${address} is locked out after twenty sign-ins`);
    next.reservation.release();
  });
});

describe('thirty wrong current passwords arriving together', () => {
  it('count five attempts, not thirty', async () => {
    // The current password is a second place a password can be guessed at, so it is the same
    // counter and it has to hold under the same concurrency.
    const username = 'lockout-profile';
    const password = 'their-password-123';
    await seedAccount(username, password);
    const session = await login(username, password);

    const answers = await Promise.all(
      Array.from({ length: 30 }, () =>
        api('/auth/profile', {
          method: 'PUT',
          cookie: session,
          body: { current_password: 'not-the-password', display_name: 'Somebody Else' },
        })
      )
    );

    const counted = answers.filter((answer) => answer.status === 401);
    const refused = answers.filter((answer) => answer.status === 429);

    expect(counted.length).toBeLessThanOrEqual(5);
    expect(refused.length).toBe(30 - counted.length);
    expect(counted[0].body.error).toBe('Current password is incorrect.');
    expect(refused[0].body.error).toBe(
      'Too many incorrect password attempts. Please wait and try again.'
    );
  });
});

// Last, because it fills both maps with addresses nobody has used: it is the only test here that
// makes the limiter give records back, and every count above has already been spent.
describe('a flood of failures from addresses nobody has used before', () => {
  it('does not release a lockout that is already in force', async () => {
    const address = '203.0.113.200';
    const name = 'flooded-account';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const counted = reserveLoginAttempt(address, name);
      expect(counted.allowed).toBe(true);
    }

    const locked = reserveLoginAttempt(address, name);
    expect(locked.allowed).toBe(false);
    if (locked.allowed) throw new Error('the lockout never came into force');
    expect(locked.retryAfterSec).toBeGreaterThan(14 * 60);

    // More distinct keys than either map keeps, all from addresses that have never been seen. A map
    // that empties itself when it fills would hand back the lockout above along with the stale keys.
    for (let probe = 0; probe < 5200; probe += 1) {
      const unseen = `10.${Math.floor(probe / 65536)}.${Math.floor(probe / 256) % 256}.${probe % 256}`;
      const counted = reserveLoginAttempt(unseen, 'probe');
      expect(counted.allowed).toBe(true);
    }

    const still = reserveLoginAttempt(address, name);
    expect(still.allowed).toBe(false);
    if (still.allowed) throw new Error('the flood released a lockout that was in force');
    expect(still.retryAfterSec).toBeGreaterThan(14 * 60);
  });
});
