// Two administrators, each the other's only alibi. The last-admin guard has to hold when the two
// requests arrive together, not only when they arrive one at a time: a count taken before an
// `await` is a count of a world another request has since changed.
//
// Its own file, because a race that goes wrong leaves the database with nobody who can administer
// it. Pointed at the shared suite's database, that would take every test after it down as well.

import { describe, expect, it } from 'vitest';
import { startTestApp } from './testServer.ts';

const { api, login } = await startTestApp({
  label: 'adelco-admin-race-',
  routers: async () => [],
});

/** A session that can administer, carried from one test to the next. */
let administrator = await login('admin', 'admin');

/** The sentence demoting or disabling the last administrator is refused with. */
const LAST_ADMIN_REFUSED = 'Cannot disable or demote the last active administrator.';

interface ListedUser {
  id: number;
  username: string;
  role: string;
  is_active: boolean;
}

/** The accounts as the administrator's list reads them. */
async function listUsers(cookie: string): Promise<ListedUser[]> {
  const listed = await api('/admin/users', { cookie });
  expect(listed.status, JSON.stringify(listed.body)).toBe(200);
  return listed.body;
}

/** The accounts that answer for the workstation: the ones the guard protects. */
function activeAdminsOf(users: ListedUser[]): ListedUser[] {
  return users.filter((user) => user.role === 'admin' && user.is_active);
}

/** The active administrators, as an administrator's list reads them. */
async function activeAdmins(cookie: string): Promise<ListedUser[]> {
  return activeAdminsOf(await listUsers(cookie));
}

/**
 * The active administrators, read through the first of these sessions that still administers, and
 * left as the session the next test starts from. Finding none is the state the guard exists to
 * prevent, so it fails here, with a name, rather than in some later test's setup.
 */
async function survivorsAmong(...cookies: string[]): Promise<ListedUser[]> {
  for (const cookie of cookies) {
    const listed = await api('/admin/users', { cookie });
    if (listed.status !== 200) continue;
    administrator = cookie;
    return activeAdminsOf(listed.body);
  }
  throw new Error('the workstation has no administrator left: none of these sessions administers it');
}

interface Racer {
  id: number;
  username: string;
  password: string;
}

/** Creates an administrator through the endpoint the Admin screen uses. */
async function createAdmin(acting: string, username: string, password: string): Promise<number> {
  const created = await api('/admin/users', {
    method: 'POST',
    cookie: acting,
    body: { username, display_name: username, password, role: 'admin' },
  });
  expect(created.status, `creating ${username}: ${JSON.stringify(created.body)}`).toBe(201);
  return created.body.id;
}

/**
 * Two administrators and nobody else. Every other administrator steps aside first, so either of
 * the two is one demotion away from being the last one the guard protects.
 */
async function twoSoleAdmins(
  prefix: string
): Promise<{ a: Racer; b: Racer; aCookie: string; bCookie: string }> {
  const a: Racer = { id: 0, username: `${prefix}-a`, password: `${prefix}-a-password-123` };
  const b: Racer = { id: 0, username: `${prefix}-b`, password: `${prefix}-b-password-123` };
  a.id = await createAdmin(administrator, a.username, a.password);
  b.id = await createAdmin(administrator, b.username, b.password);

  const aCookie = await login(a.username, a.password);
  const bCookie = await login(b.username, b.password);

  // One of the two steps everyone else aside, using a session the stepping cannot itself demote.
  for (const other of await activeAdmins(aCookie)) {
    if (other.id === a.id || other.id === b.id) continue;
    const stepped = await api(`/admin/users/${other.id}`, {
      method: 'PUT',
      cookie: aCookie,
      body: { role: 'user' },
    });
    expect(stepped.status, JSON.stringify(stepped.body)).toBe(200);
  }

  expect((await activeAdmins(aCookie)).map((user) => user.id).sort()).toEqual([a.id, b.id].sort());
  return { a, b, aCookie, bCookie };
}

describe('two demotions landing together', () => {
  it('leave exactly one administrator, and the second request is refused', async () => {
    const { a, b, aCookie, bCookie } = await twoSoleAdmins('mutual');

    // Each request demotes the other, and each carries a password: the hash is the wait the old
    // guard was read before, so both used to count the other and both used to write.
    const [onA, onB] = await Promise.all([
      api(`/admin/users/${a.id}`, {
        method: 'PUT',
        cookie: bCookie,
        body: { role: 'user', password: `${a.username}-changed-123` },
      }),
      api(`/admin/users/${b.id}`, {
        method: 'PUT',
        cookie: aCookie,
        body: { role: 'user', password: `${b.username}-changed-123` },
      }),
    ]);

    expect([onA.status, onB.status].sort((x, y) => x - y)).toEqual([200, 400]);

    const refused = onA.status === 400 ? onA : onB;
    expect(refused.body.error).toBe(LAST_ADMIN_REFUSED);

    // Whoever won still administers the workstation, and is the only one who does.
    const survivor = onA.status === 200 ? b : a;
    const admins = await survivorsAmong(aCookie, bCookie);
    expect(admins.map((user) => user.id)).toEqual([survivor.id]);
  });
});

describe('a demotion and a delete landing together', () => {
  it('leave exactly one administrator', async () => {
    const { a, b, aCookie, bCookie } = await twoSoleAdmins('deletion');

    // One request demotes the other administrator; the other deletes the first. Whichever the
    // database sees first, the second has to be refused: they cannot both be carried out.
    const [demotion, deletion] = await Promise.all([
      api(`/admin/users/${a.id}`, {
        method: 'PUT',
        cookie: bCookie,
        body: { role: 'user', password: `${a.username}-changed-123` },
      }),
      api(`/admin/users/${b.id}`, { method: 'DELETE', cookie: aCookie }),
    ]);

    expect([demotion, deletion].filter((answer) => answer.status === 200)).toHaveLength(1);

    // The refusal is the guard's sentence when it was the count that stopped it, or an
    // authentication refusal when the delete had already taken the account the session named.
    const refused = demotion.status === 200 ? deletion : demotion;
    expect([400, 401, 403]).toContain(refused.status);
    if (refused.status === 400) {
      expect(refused.body.error).toMatch(/last active administrator/i);
    }

    expect(await survivorsAmong(aCookie, bCookie)).toHaveLength(1);
  });
});

describe('a demotion and a disable landing together', () => {
  it('leave exactly one administrator', async () => {
    const { a, b, aCookie, bCookie } = await twoSoleAdmins('mixed');

    // One request demotes an administrator, the other disables the remaining one. Each carries a
    // password, so both are past their guard's read while the other is still deciding.
    const [demotion, disable] = await Promise.all([
      api(`/admin/users/${a.id}`, {
        method: 'PUT',
        cookie: bCookie,
        body: { role: 'user', password: `${a.username}-changed-123` },
      }),
      api(`/admin/users/${b.id}`, {
        method: 'PUT',
        cookie: aCookie,
        body: { is_active: false, password: `${b.username}-changed-123` },
      }),
    ]);

    expect([demotion.status, disable.status].sort((x, y) => x - y)).toEqual([200, 400]);
    const refused = demotion.status === 400 ? demotion : disable;
    expect(refused.body.error).toBe(LAST_ADMIN_REFUSED);

    expect(await survivorsAmong(aCookie, bCookie)).toHaveLength(1);
  });
});

describe('a demotion that also sets a password', () => {
  it('is carried out when it is not the last administrator, and ends the sessions it replaced', async () => {
    const { a, b, aCookie, bCookie } = await twoSoleAdmins('passworded');
    // A third administrator, so the demotion below is not the one the guard protects.
    await createAdmin(aCookie, 'passworded-c', 'passworded-c-password-123');

    const demoted = await api(`/admin/users/${b.id}`, {
      method: 'PUT',
      cookie: aCookie,
      body: { role: 'user', password: 'a-fresh-password-456' },
    });

    expect(demoted.status).toBe(200);
    expect(demoted.body).toMatchObject({ id: b.id, role: 'user', is_active: true });

    // The session the old password opened is gone, and the new password signs in.
    expect((await api('/admin/users', { cookie: bCookie })).status).toBe(401);
    expect(await login(b.username, 'a-fresh-password-456')).toBeTruthy();

    administrator = aCookie;
  });
});
