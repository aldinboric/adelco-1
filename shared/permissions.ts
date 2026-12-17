// Single source of truth for roles & permissions, shared by frontend (src/) and backend (server/).

export type UserRole = 'admin' | 'user';

/**
 * The role a saved body states, read once for every verb that writes a user so the two cannot
 * disagree about what a role is. `undefined` means the body named none — what an absence means is
 * the caller's to decide (a rename keeps the account's role, a creation starts from a plain user).
 * `null` means it named one the app does not know, `null` in the body included: a field that was
 * sent is never read as an absent one, so the caller refuses it rather than coercing a role nobody
 * asked for.
 */
export function statedRole(value: unknown): UserRole | null | undefined {
  if (value === undefined) return undefined;
  return value === 'admin' || value === 'user' ? value : null;
}

/**
 * Whether a saved body says the account is active, read once for every verb that writes a user.
 * The same tri-state as `statedRole`, for the same reason: `undefined` means the body said nothing
 * — a creation starts active, a rename keeps the account's state — and `null` means it said
 * something `is_active` cannot be, `null` in the body included. Nothing here reads `"false"`, `0`
 * or `"no"` as either state: a field that was sent is either a boolean the caller meant or a
 * refusal, never a change quietly dropped or quietly inverted.
 */
export function statedActive(value: unknown): boolean | null | undefined {
  if (value === undefined) return undefined;
  return typeof value === 'boolean' ? value : null;
}

export interface UserPermissions {
  customer_quote: boolean;
  issued_quotes_view: boolean;
  issued_quotes_manage: boolean;
  products_view: boolean;
  products_manage: boolean;
  services_view: boolean;
  services_manage: boolean;
  colors_view: boolean;
  colors_manage: boolean;
  catalog_reorder: boolean;
  exports: boolean;
  backup_settings: boolean;
}

export type PermissionKey = keyof UserPermissions;

export const ALL_PERMISSIONS: UserPermissions = {
  customer_quote: true,
  issued_quotes_view: true,
  issued_quotes_manage: true,
  products_view: true,
  products_manage: true,
  services_view: true,
  services_manage: true,
  colors_view: true,
  colors_manage: true,
  catalog_reorder: true,
  exports: true,
  backup_settings: true,
};

// Regular users do NOT get catalog_reorder or backup_settings by default — only admin can grant
// them. The backup archive carries the users table, so the archive routes stay administrator-only
// (see backupRoutes.ts); backup_settings grants the workstation settings on the same screen.
export const DEFAULT_USER_PERMISSIONS: UserPermissions = {
  ...ALL_PERMISSIONS,
  catalog_reorder: false,
  backup_settings: false,
};

export const EMPTY_USER_PERMISSIONS: UserPermissions = Object.fromEntries(
  (Object.keys(ALL_PERMISSIONS) as PermissionKey[]).map((k) => [k, false])
) as unknown as UserPermissions;

export function sanitizePermissions(
  input: unknown,
  fallback: UserPermissions = DEFAULT_USER_PERMISSIONS
): UserPermissions {
  const src = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const result = {} as UserPermissions;
  for (const key of Object.keys(ALL_PERMISSIONS) as PermissionKey[]) {
    result[key] = typeof src[key] === 'boolean' ? src[key] : fallback[key];
  }

  // Enforce coherent dependency: manage implies view
  if (result.issued_quotes_manage) result.issued_quotes_view = true;
  if (result.products_manage) result.products_view = true;
  if (result.services_manage) result.services_view = true;
  if (result.colors_manage) result.colors_view = true;

  return result;
}

/** Single permission check shared by the backend (auth.ts) and frontend (App.tsx). */
export function roleHasPermission(
  role: UserRole,
  permissions: UserPermissions,
  key: PermissionKey
): boolean {
  if (role === 'admin') return true;
  return Boolean(permissions[key]);
}

/**
 * How a user's access reads in the Admin table: the whole catalogue, none of it, or a count of
 * what is on. The total is counted from the set rather than written down, so a permission added
 * to `ALL_PERMISSIONS` cannot leave the summary claiming a smaller catalogue than it has.
 */
export function summarizePermissions(role: UserRole, permissions: UserPermissions): string {
  if (role === 'admin') return 'Full Administrator Access';
  const keys = Object.keys(permissions) as PermissionKey[];
  const total = keys.length;
  const enabled = keys.filter((key) => permissions[key]).length;
  if (enabled === total) return `All Modules (${total}/${total})`;
  if (enabled === 0) return `No Modules Enabled (0/${total})`;
  return `${enabled}/${total} Permissions Enabled`;
}
