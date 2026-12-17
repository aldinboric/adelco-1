import { describe, expect, it } from 'vitest';
import {
  ALL_PERMISSIONS,
  EMPTY_USER_PERMISSIONS,
  type UserPermissions,
  sanitizePermissions,
  statedActive,
  statedRole,
  summarizePermissions,
} from './permissions.ts';

describe('sanitizePermissions', () => {
  it('gives a regular user the catalog and quoting modules but not the backup module', () => {
    const permissions = sanitizePermissions({});
    expect(permissions.customer_quote).toBe(true);
    expect(permissions.backup_settings).toBe(false);
  });

  it('gives a regular user the Services card, to view and to manage', () => {
    // Work sits beside goods: the Services modules default on exactly as the Products ones do.
    const permissions = sanitizePermissions({});
    expect(permissions.services_view).toBe(true);
    expect(permissions.services_manage).toBe(true);
  });

  it('turns Services Manage into View, so no account edits work it cannot see', () => {
    const permissions = sanitizePermissions({ services_manage: true, services_view: false });
    expect(permissions.services_view).toBe(true);
  });
});

describe('summarizePermissions', () => {
  it('names the whole catalogue a fully granted user holds — twelve of twelve, not eleven', () => {
    expect(summarizePermissions('user', ALL_PERMISSIONS)).toBe('All Modules (12/12)');
  });

  it('names none enabled without claiming a total it did not count', () => {
    expect(summarizePermissions('user', EMPTY_USER_PERMISSIONS)).toBe('No Modules Enabled (0/12)');
  });

  it('counts what is on out of what the set holds', () => {
    const half: UserPermissions = { ...EMPTY_USER_PERMISSIONS, customer_quote: true, exports: true };
    expect(summarizePermissions('user', half)).toBe('2/12 Permissions Enabled');
  });

  it('gives an admin the one sentence it needs, whatever its permissions say', () => {
    expect(summarizePermissions('admin', EMPTY_USER_PERMISSIONS)).toBe('Full Administrator Access');
  });
});

describe('statedRole', () => {
  it('reads the two roles the app knows and swallows nothing else', () => {
    expect(statedRole('admin')).toBe('admin');
    expect(statedRole('user')).toBe('user');
  });

  it('tells a body that named no role from one that named a role it does not know', () => {
    // An absence is the caller's to interpret; a refusal is the caller's to answer.
    expect(statedRole(undefined)).toBeUndefined();
    expect(statedRole(null)).toBeNull();
    expect(statedRole('Admin')).toBeNull();
    expect(statedRole(' admin')).toBeNull();
    expect(statedRole(true)).toBeNull();
    expect(statedRole(1)).toBeNull();
  });
});

describe('statedActive', () => {
  it('reads the two states a body can name, and reads them as themselves', () => {
    expect(statedActive(true)).toBe(true);
    expect(statedActive(false)).toBe(false);
  });

  it('tells a body that named no state from one that named a state it cannot carry', () => {
    // An absence is the caller's to interpret — "active" on a creation, "keep" on a patch. A
    // refusal is the caller's to answer: nothing here is coerced, because the reading that says
    // `"false"` means on and `0` means nothing is the bug this parser exists to remove.
    expect(statedActive(undefined)).toBeUndefined();
    for (const value of [null, 0, 1, 'false', 'true', 'no', '']) {
      expect(statedActive(value), `is_active ${JSON.stringify(value)}`).toBeNull();
    }
  });
});
