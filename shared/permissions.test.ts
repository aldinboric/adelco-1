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
});

describe('summarizePermissions', () => {
  it('names the whole catalogue a fully granted user holds — ten of ten, not nine', () => {
    expect(summarizePermissions('user', ALL_PERMISSIONS)).toBe('All Modules (10/10)');
  });

  it('names none enabled without claiming a total it did not count', () => {
    expect(summarizePermissions('user', EMPTY_USER_PERMISSIONS)).toBe('No Modules Enabled (0/10)');
  });

  it('counts what is on out of what the set holds', () => {
    const half: UserPermissions = { ...EMPTY_USER_PERMISSIONS, customer_quote: true, exports: true };
    expect(summarizePermissions('user', half)).toBe('2/10 Permissions Enabled');
  });

  it('gives an admin the one sentence it needs, whatever its permissions say', () => {
    expect(summarizePermissions('admin', EMPTY_USER_PERMISSIONS)).toBe('Full Administrator Access');
  });
});
