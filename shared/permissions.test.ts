import { describe, expect, it } from 'vitest';
import {
  ALL_PERMISSIONS,
  EMPTY_USER_PERMISSIONS,
  type UserPermissions,
  sanitizePermissions,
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
