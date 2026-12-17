// `PUT /admin/users/:id` is a patch. A body that names only a display name changes nothing else:
// not the role, not the permissions, not whether the account is active, and it leaves the person's
// sessions alone. Authority is set by a `role` the caller states or by `permissions` the caller
// states, never by what a partial body leaves unsaid.

import { describe, expect, it } from 'vitest';
import { ALL_PERMISSIONS, DEFAULT_USER_PERMISSIONS, EMPTY_USER_PERMISSIONS } from '../../shared/permissions.ts';
import { startTestApp } from './testServer.ts';

const { api, login } = await startTestApp({
  label: 'adelco-admin-users-',
  routers: async () => {
    const { createCatalogRouter } = await import('./catalogRoutes.ts');
    return [createCatalogRouter()];
  },
});

/** Creates an account through the endpoint the Admin screen uses, returning it as the answer read. */
async function createUser(
  adminCookie: string,
  fields: {
    username: string;
    display_name: string;
    password: string;
    role: 'admin' | 'user';
    permissions?: Record<string, boolean>;
  }
): Promise<{ id: number; role: string; permissions: Record<string, boolean> }> {
  const created = await api('/admin/users', { method: 'POST', cookie: adminCookie, body: fields });
  expect(created.status).toBe(201);
  return created.body;
}

/** The account's permissions as the administrator's list reads them. */
async function permissionsOf(
  adminCookie: string,
  id: number
): Promise<Record<string, boolean>> {
  const listed = await api('/admin/users', { cookie: adminCookie });
  expect(listed.status).toBe(200);
  return listed.body.find((user: { id: number }) => user.id === id).permissions;
}

describe('a rename is a patch', () => {
  it('leaves a second administrator their role, their session and their reach', async () => {
    const adminCookie = await login('admin', 'admin');
    const second = await createUser(adminCookie, {
      username: 'admin-two',
      display_name: 'Admin Two',
      password: 'admin-two-password-123',
      role: 'admin',
    });
    expect(second.role).toBe('admin');

    const secondCookie = await login('admin-two', 'admin-two-password-123');

    const renamed = await api(`/admin/users/${second.id}`, {
      method: 'PUT',
      cookie: adminCookie,
      body: { display_name: 'Admin Two Renamed' },
    });

    expect(renamed.status).toBe(200);
    expect(renamed.body).toMatchObject({
      id: second.id,
      display_name: 'Admin Two Renamed',
      role: 'admin',
      is_active: true,
    });
    // The same cookie still answers, so the rename revoked nothing.
    expect((await api('/admin/users', { cookie: secondCookie })).status).toBe(200);
  });

  it('leaves a clerk the only permission they were granted', async () => {
    const adminCookie = await login('admin', 'admin');
    const onlyQuoting = { ...EMPTY_USER_PERMISSIONS, customer_quote: true };
    const clerk = await createUser(adminCookie, {
      username: 'clerk',
      display_name: 'Clerk',
      password: 'clerk-password-123',
      role: 'user',
      permissions: onlyQuoting,
    });
    expect(clerk.permissions).toEqual(onlyQuoting);

    const clerkCookie = await login('clerk', 'clerk-password-123');
    const aColor = { name: 'Audit Green', hex_code: '#00A06A' };
    const writeColor = () => api('/colors', { method: 'POST', cookie: clerkCookie, body: aColor });
    expect((await writeColor()).status).toBe(403);
    expect((await api('/products', { cookie: clerkCookie })).status).toBe(200);
    expect((await api('/products/export/pdf', { cookie: clerkCookie })).status).toBe(403);

    const renamed = await api(`/admin/users/${clerk.id}`, {
      method: 'PUT',
      cookie: adminCookie,
      body: { display_name: 'Clerk' },
    });

    expect(renamed.status).toBe(200);
    expect(renamed.body).toMatchObject({ role: 'user', is_active: true, permissions: onlyQuoting });
    // Nothing was revoked, and nothing was granted: the clerk still reads and still cannot write.
    expect((await api('/products', { cookie: clerkCookie })).status).toBe(200);
    expect((await writeColor()).status).toBe(403);
    expect((await api('/products/export/pdf', { cookie: clerkCookie })).status).toBe(403);
    expect(await permissionsOf(adminCookie, clerk.id)).toEqual(onlyQuoting);
  });
});

describe('a stated role carries what that role means', () => {
  it('demotes an administrator to a plain user with the permissions a plain user starts from', async () => {
    const adminCookie = await login('admin', 'admin');
    const third = await createUser(adminCookie, {
      username: 'admin-three',
      display_name: 'Admin Three',
      password: 'admin-three-password-123',
      role: 'admin',
    });
    const thirdCookie = await login('admin-three', 'admin-three-password-123');

    const demoted = await api(`/admin/users/${third.id}`, {
      method: 'PUT',
      cookie: adminCookie,
      body: { role: 'user' },
    });

    expect(demoted.status).toBe(200);
    expect(demoted.body.role).toBe('user');
    // A demotion must not carry ALL_PERMISSIONS along with it.
    expect(demoted.body.permissions).toEqual(DEFAULT_USER_PERMISSIONS);

    // A role change revokes the sessions it outgrew.
    expect((await api('/admin/users', { cookie: thirdCookie })).status).toBe(401);
  });

  it('restates a plain user as a plain user without widening what they hold', async () => {
    const adminCookie = await login('admin', 'admin');
    const narrow = { ...EMPTY_USER_PERMISSIONS, customer_quote: true };
    const narrowUser = await createUser(adminCookie, {
      username: 'narrow',
      display_name: 'Narrow',
      password: 'narrow-password-123',
      role: 'user',
      permissions: narrow,
    });

    const restated = await api(`/admin/users/${narrowUser.id}`, {
      method: 'PUT',
      cookie: adminCookie,
      body: { role: 'user' },
    });

    expect(restated.status).toBe(200);
    // The same role means the same set: a plain user's absent permissions are their own, read back.
    expect(restated.body.permissions).toEqual(narrow);
  });

  it('promotes a plain user to administrator with the whole catalogue', async () => {
    const adminCookie = await login('admin', 'admin');
    const operator = await createUser(adminCookie, {
      username: 'new-admin',
      display_name: 'New Admin',
      password: 'new-admin-password-123',
      role: 'user',
      permissions: { ...EMPTY_USER_PERMISSIONS, customer_quote: true },
    });

    const promoted = await api(`/admin/users/${operator.id}`, {
      method: 'PUT',
      cookie: adminCookie,
      body: { role: 'admin' },
    });

    expect(promoted.status).toBe(200);
    expect(promoted.body.role).toBe('admin');
    expect(promoted.body.permissions).toEqual(ALL_PERMISSIONS);

    const promotedCookie = await login('new-admin', 'new-admin-password-123');
    expect((await api('/admin/users', { cookie: promotedCookie })).status).toBe(200);
  });
});

describe('a stated set of permissions', () => {
  it('is applied as sent, with Manage pulling View along', async () => {
    const adminCookie = await login('admin', 'admin');
    const editor = await createUser(adminCookie, {
      username: 'catalog-editor',
      display_name: 'Catalog Editor',
      password: 'editor-password-123',
      role: 'user',
      permissions: { ...EMPTY_USER_PERMISSIONS, customer_quote: true },
    });

    const changed = await api(`/admin/users/${editor.id}`, {
      method: 'PUT',
      cookie: adminCookie,
      body: { permissions: { ...EMPTY_USER_PERMISSIONS, products_manage: true } },
    });

    expect(changed.status).toBe(200);
    expect(changed.body.role).toBe('user');
    expect(changed.body.permissions).toEqual({
      ...EMPTY_USER_PERMISSIONS,
      products_manage: true,
      products_view: true,
    });
  });
});

describe('a role the app does not know', () => {
  it('is a refusal, and leaves the account exactly as it was', async () => {
    const adminCookie = await login('admin', 'admin');
    const untouched = await createUser(adminCookie, {
      username: 'untouched',
      display_name: 'Untouched',
      password: 'untouched-password-123',
      role: 'user',
      permissions: { ...EMPTY_USER_PERMISSIONS, customer_quote: true },
    });

    for (const role of ['Admin', ' admin', true, null]) {
      const refused = await api(`/admin/users/${untouched.id}`, {
        method: 'PUT',
        cookie: adminCookie,
        body: { role, display_name: 'Never Written' },
      });

      expect(refused.status, `role ${JSON.stringify(role)}`).toBe(400);
      expect(refused.body.error).toMatch(/role/i);
    }

    const listed = await api('/admin/users', { cookie: adminCookie });
    expect(listed.body.find((user: { id: number }) => user.id === untouched.id)).toMatchObject({
      display_name: 'Untouched',
      role: 'user',
      permissions: { ...EMPTY_USER_PERMISSIONS, customer_quote: true },
    });
  });
});

describe('the sessions a change ends', () => {
  it('disabling a user ends the sessions the account was holding', async () => {
    const adminCookie = await login('admin', 'admin');
    const worker = await createUser(adminCookie, {
      username: 'temp-worker',
      display_name: 'Temp Worker',
      password: 'worker-password-123',
      role: 'user',
    });
    const workerCookie = await login('temp-worker', 'worker-password-123');
    expect((await api('/products', { cookie: workerCookie })).status).toBe(200);

    const disabled = await api(`/admin/users/${worker.id}`, {
      method: 'PUT',
      cookie: adminCookie,
      body: { is_active: false },
    });

    expect(disabled.status).toBe(200);
    expect(disabled.body).toMatchObject({ role: 'user', is_active: false });
    expect((await api('/products', { cookie: workerCookie })).status).toBe(401);
  });

  it('resetting a password ends the sessions the old password opened', async () => {
    const adminCookie = await login('admin', 'admin');
    const worker = await createUser(adminCookie, {
      username: 'reset-worker',
      display_name: 'Reset Worker',
      password: 'worker-password-123',
      role: 'user',
    });
    const workerCookie = await login('reset-worker', 'worker-password-123');

    const reset = await api(`/admin/users/${worker.id}`, {
      method: 'PUT',
      cookie: adminCookie,
      body: { password: 'a-fresh-password-456' },
    });

    expect(reset.status).toBe(200);
    expect(reset.body).toMatchObject({ role: 'user', is_active: true });
    expect((await api('/products', { cookie: workerCookie })).status).toBe(401);
    expect(await login('reset-worker', 'a-fresh-password-456')).toBeTruthy();
  });
});

describe('creating a user', () => {
  const newAccount = {
    username: 'phantom',
    display_name: 'Phantom',
    password: 'phantom-password-123',
  };

  it('refuses a role the app does not know, and creates nothing', async () => {
    const adminCookie = await login('admin', 'admin');

    for (const role of ['Admin', ' admin', true, null]) {
      const refused = await api('/admin/users', {
        method: 'POST',
        cookie: adminCookie,
        body: { ...newAccount, role },
      });

      expect(refused.status, `role ${JSON.stringify(role)}`).toBe(400);
      expect(refused.body.error).toMatch(/role/i);
    }

    const listed = await api('/admin/users', { cookie: adminCookie });
    expect(listed.body.map((user: { username: string }) => user.username)).not.toContain('phantom');
  });

  it('makes a plain user when the body states no role at all', async () => {
    const adminCookie = await login('admin', 'admin');

    const created = await api('/admin/users', {
      method: 'POST',
      cookie: adminCookie,
      body: { ...newAccount, username: 'defaulted' },
    });

    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ username: 'defaulted', role: 'user', is_active: true });
    expect(created.body.permissions).toEqual(DEFAULT_USER_PERMISSIONS);
  });
});

describe('an account that is not there', () => {
  it('is a 404', async () => {
    const adminCookie = await login('admin', 'admin');

    const missing = await api('/admin/users/9999', {
      method: 'PUT',
      cookie: adminCookie,
      body: { display_name: 'Ghost' },
    });

    expect(missing.status).toBe(404);
  });
});

describe('the last active administrator', () => {
  it('cannot be demoted or disabled', async () => {
    const adminCookie = await login('admin', 'admin');
    const users: { id: number; username: string; role: string; is_active: boolean }[] = (
      await api('/admin/users', { cookie: adminCookie })
    ).body;

    // Every other administrator steps aside first, so the account under test is genuinely the last.
    for (const other of users) {
      if (other.username !== 'admin' && other.role === 'admin' && other.is_active) {
        expect(
          (await api(`/admin/users/${other.id}`, { method: 'PUT', cookie: adminCookie, body: { role: 'user' } }))
            .status
        ).toBe(200);
      }
    }

    const soleAdmin = users.find((user) => user.username === 'admin')!;

    const demoted = await api(`/admin/users/${soleAdmin.id}`, {
      method: 'PUT',
      cookie: adminCookie,
      body: { role: 'user' },
    });
    expect(demoted.status).toBe(400);
    expect(demoted.body.error).toMatch(/last active administrator/i);

    const disabled = await api(`/admin/users/${soleAdmin.id}`, {
      method: 'PUT',
      cookie: adminCookie,
      body: { is_active: false },
    });
    expect(disabled.status).toBe(400);
    expect(disabled.body.error).toMatch(/last active administrator/i);
  });
});
