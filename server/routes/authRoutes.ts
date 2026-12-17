import { type Request, type Response, Router } from 'express';
import {
  ALL_PERMISSIONS,
  type AuthenticatedRequest,
  clearSessionCookie,
  createUserSession,
  DEFAULT_USER_PERMISSIONS,
  extractSessionTokenFromRequest,
  getClientIp,
  hashPassword,
  hashPasswordAsync,
  normalizeUsername,
  parseUserPermissions,
  requireAdmin,
  requireAuth,
  reserveLoginAttempt,
  revokeSessionByRawToken,
  revokeUserSessions,
  sanitizePermissions,
  setSessionCookie,
  statedActive,
  statedRole,
  toPublicAuthUser,
  type UserRole,
  validatePasswordStrength,
  verifyPasswordAsync,
} from '../auth.ts';
import { getDb, type UserRow } from '../db.ts';
import { parsePositiveInt } from '../validation.ts';

/** The one sentence a body naming a role the app does not know is refused with. */
const ROLE_REFUSED = 'Role must be "admin" or "user".';

/** The one sentence a body naming an `is_active` that is not a boolean is refused with. */
const ACTIVE_REFUSED = 'is_active must be true or false.';

/**
 * A write to an account that will not be carried out: an id that names nobody, a username already
 * taken, or the last active administrator stepping aside. Thrown from inside the transaction so a
 * refusal rolls back with the write it refused, and answered by the handler that caught it.
 */
class UserRefused extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'UserRefused';
    this.status = status;
  }
}

/**
 * How many other accounts can administer the workstation — every active administrator except the
 * one named. This is the count the last-administrator guard turns on, and it has to be taken in the
 * same transaction as the write that changes it.
 */
function countOtherActiveAdmins(db: ReturnType<typeof getDb>, id: number): number {
  return (
    db
      .prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'admin' AND is_active = 1 AND id != ?")
      .get(id) as { cnt: number }
  ).cnt;
}

/**
 * Answer an attempt the limiter refused. Both doors answer it the same way — the same status, the
 * same `Retry-After` — so the wait is stated once and cannot drift apart between them.
 */
function refuseTooManyAttempts(res: Response, retryAfterSec: number, error: string): void {
  res.setHeader('Retry-After', String(retryAfterSec));
  res.status(429).json({ error });
}

export function createAuthRouter(): Router {
  const router = Router();
  const DUMMY_PASSWORD_HASH = hashPassword('adelco-dummy-timing-guard-2026');

  router.post('/auth/login', async (req: Request, res: Response) => {
    const rawUsername =
      typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    const rawPassword = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!rawUsername || !rawPassword) {
      res.status(400).json({ error: 'Username and password are required.' });
      return;
    }

    // The attempt is counted here, before the ~60 ms of scrypt below it: a ceiling on guesses is a
    // ceiling only if attempts that arrive together each see what the one before them counted.
    const clientIp = getClientIp(req);
    const attempt = reserveLoginAttempt(clientIp, rawUsername);
    if (!attempt.allowed) {
      refuseTooManyAttempts(
        res,
        attempt.retryAfterSec,
        `Too many failed sign-in attempts. Please wait ${Math.ceil(attempt.retryAfterSec / 60)} minute(s) and try again.`
      );
      return;
    }

    const db = getDb();
    const userRow = db.prepare('SELECT * FROM users WHERE username = ?').get(rawUsername) as
      | UserRow
      | undefined;

    // Every refusal below leaves the attempt counted: a name that exists and a name that does not,
    // a wrong password and a disabled account, are the same guess to the limiter. Only a sign-in
    // that goes through takes its slot back.
    if (!userRow) {
      // Burn the same scrypt work so timing does not reveal whether the user exists.
      await verifyPasswordAsync(rawPassword, DUMMY_PASSWORD_HASH);
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

    if (!(await verifyPasswordAsync(rawPassword, userRow.password_hash))) {
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

    if (userRow.is_active !== 1) {
      res.status(403).json({ error: 'This account has been disabled by an administrator.' });
      return;
    }

    attempt.reservation.release();
    const now = new Date().toISOString();
    db.prepare('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?').run(now, now, userRow.id);

    const { rawToken } = createUserSession(userRow.id);
    setSessionCookie(req, res, rawToken);

    const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userRow.id) as UserRow;
    res.json({ user: toPublicAuthUser(freshUser) });
  });

  router.post('/auth/logout', (req: Request, res: Response) => {
    const raw = extractSessionTokenFromRequest(req);
    if (raw) {
      revokeSessionByRawToken(raw);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  router.get('/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({ user: req.authUser });
  });

  router.put('/auth/profile', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const currentUser = req.authUser!;
    const currentPassword = typeof req.body?.current_password === 'string' ? req.body.current_password : '';
    const displayNameRaw = typeof req.body?.display_name === 'string' ? req.body.display_name.trim() : '';
    const newUsernameRaw = req.body?.username;
    const newPasswordRaw = typeof req.body?.new_password === 'string' ? req.body.new_password : '';

    if (!currentPassword) {
      res.status(400).json({ error: 'Current password is required to verify changes.' });
      return;
    }

    // The current password is a guess at the same door, counted the same way: reserved before the
    // scrypt work, taken back only when it turns out to be right.
    const clientIp = getClientIp(req);
    const rateKey = `profile:${currentUser.username}`;
    const attempt = reserveLoginAttempt(clientIp, rateKey);
    if (!attempt.allowed) {
      refuseTooManyAttempts(
        res,
        attempt.retryAfterSec,
        'Too many incorrect password attempts. Please wait and try again.'
      );
      return;
    }

    const db = getDb();
    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(currentUser.id) as UserRow | undefined;
    if (!userRow || !(await verifyPasswordAsync(currentPassword, userRow.password_hash))) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
    attempt.reservation.release();

    let nextUsername = userRow.username;
    if (currentUser.role === 'admin' && typeof newUsernameRaw === 'string' && newUsernameRaw.trim() !== '') {
      const normalized = normalizeUsername(newUsernameRaw);
      if (!normalized) {
        res.status(400).json({
          error: 'Username must be 3–32 characters using lowercase letters, numbers, dots, underscores, or hyphens.',
        });
        return;
      }
      if (normalized !== userRow.username) {
        const collision = db.prepare('SELECT id FROM users WHERE username = ? AND id != ?').get(normalized, userRow.id);
        if (collision) {
          res.status(409).json({ error: 'That username is already in use.' });
          return;
        }
        nextUsername = normalized;
      }
    }

    const nextDisplayName = displayNameRaw ? displayNameRaw.slice(0, 80) : userRow.display_name;
    let nextPasswordHash = userRow.password_hash;
    let nextMustChange = userRow.must_change_password;
    let passwordChanged = false;

    if (newPasswordRaw.length > 0) {
      const check = validatePasswordStrength(newPasswordRaw);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      nextPasswordHash = await hashPasswordAsync(check.password);
      nextMustChange = 0;
      passwordChanged = true;
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE users
       SET username = ?, display_name = ?, password_hash = ?, must_change_password = ?, updated_at = ?
       WHERE id = ?`
    ).run(nextUsername, nextDisplayName, nextPasswordHash, nextMustChange, now, userRow.id);

    if (passwordChanged || nextUsername !== userRow.username) {
      revokeUserSessions(userRow.id);
      const { rawToken } = createUserSession(userRow.id);
      setSessionCookie(req, res, rawToken);
    }

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(userRow.id) as UserRow;
    res.json({ user: toPublicAuthUser(updated) });
  });

  // ============================================================================
  // ADMIN USER & PERMISSION MANAGEMENT
  // ============================================================================
  router.get('/admin/users', requireAuth, requireAdmin, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const rows = db.prepare('SELECT * FROM users ORDER BY id ASC').all() as UserRow[];
    res.json(rows.map(toPublicAuthUser));
  });

  router.post('/admin/users', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const username = normalizeUsername(req.body?.username);
    if (!username) {
      res.status(400).json({
        error: 'Username must be 3–32 characters using letters, numbers, dots, underscores, or hyphens.',
      });
      return;
    }

    const displayName =
      typeof req.body?.display_name === 'string' ? req.body.display_name.trim().slice(0, 80) : '';
    if (!displayName) {
      res.status(400).json({ error: 'Display name is required.' });
      return;
    }

    const passCheck = validatePasswordStrength(req.body?.password);
    if (!passCheck.ok) {
      res.status(400).json({ error: passCheck.error });
      return;
    }

    // A `role` the body states is taken as sent or refused as sent — never coerced into a
    // demotion or a promotion nobody asked for. A creation that states none makes a plain user.
    const stated = statedRole(req.body?.role);
    if (stated === null) {
      res.status(400).json({ error: ROLE_REFUSED });
      return;
    }
    const role: UserRole = stated ?? 'user';
    // `is_active` is read the same way, through the one parser both verbs share. A creation that
    // states none starts active; one that states something a boolean cannot carry is refused
    // rather than read as "active anyway", which is how `{"is_active": "false"}` used to create a
    // signed-in account nobody meant to enable.
    const active = statedActive(req.body?.is_active);
    if (active === null) {
      res.status(400).json({ error: ACTIVE_REFUSED });
      return;
    }
    const isActive = active === false ? 0 : 1;
    const permissions =
      role === 'admin' ? ALL_PERMISSIONS : sanitizePermissions(req.body?.permissions);

    const db = getDb();
    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (existing) {
      res.status(409).json({ error: `Username "${username}" already exists.` });
      return;
    }

    const now = new Date().toISOString();
    const info = db
      .prepare(
        `INSERT INTO users (
          username, display_name, password_hash, role, is_active, must_change_password,
          permissions_json, created_at, updated_at, last_login_at
        ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, NULL)`
      )
      .run(
        username,
        displayName,
        await hashPasswordAsync(passCheck.password),
        role,
        isActive,
        JSON.stringify(permissions),
        now,
        now
      );

    const created = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid) as UserRow;
    res.status(201).json(toPublicAuthUser(created));
  });

  router.put('/admin/users/:id', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }

    // A `role` the body states is taken as sent or refused as sent — never coerced into a
    // demotion or a promotion nobody asked for. `null` is a field that was sent, not an absent
    // one, so it is refused too. Authority is settled before anything is read.
    const stated = statedRole(req.body?.role);
    if (stated === null) {
      res.status(400).json({ error: ROLE_REFUSED });
      return;
    }

    // `is_active` is read before the write for the same reason, through the same parser the
    // creation uses: a patch that states none keeps the account's state, and one that states
    // something a boolean cannot carry is refused rather than answered with a 200 that silently
    // ignored it.
    const active = statedActive(req.body?.is_active);
    if (active === null) {
      res.status(400).json({ error: ACTIVE_REFUSED });
      return;
    }

    // The hash is the slow step of this request, and it happens before the account is read for
    // keeps: a count taken before an `await` is a count of a world a second request can change
    // while the hash runs. Nothing inside the transaction below may await, or that window reopens.
    let hashedPassword: string | null = null;
    if (typeof req.body?.password === 'string' && req.body.password.length > 0) {
      const passCheck = validatePasswordStrength(req.body.password);
      if (!passCheck.ok) {
        res.status(400).json({ error: passCheck.error });
        return;
      }
      hashedPassword = await hashPasswordAsync(passCheck.password);
    }

    const db = getDb();

    try {
      // One synchronous transaction holds the read, the last-administrator count and the write.
      // The row is read here rather than before the hash because a row read before it is a row
      // another request has had every chance to demote, disable or delete since.
      const written = db.transaction(() => {
        const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as
          | UserRow
          | undefined;
        if (!existing) {
          throw new UserRefused(404, 'User not found.');
        }

        const username = normalizeUsername(req.body?.username ?? existing.username);
        if (!username) {
          throw new UserRefused(
            400,
            'Username must be 3–32 characters using letters, numbers, dots, underscores, or hyphens.'
          );
        }

        if (username !== existing.username) {
          const collision = db
            .prepare('SELECT id FROM users WHERE username = ? AND id != ?')
            .get(username, id);
          if (collision) {
            throw new UserRefused(409, `Username "${username}" already exists.`);
          }
        }

        const displayName =
          typeof req.body?.display_name === 'string'
            ? req.body.display_name.trim().slice(0, 80)
            : existing.display_name;
        if (!displayName) {
          throw new UserRefused(400, 'Display name is required.');
        }

        // `role` is a patch like `username`, `display_name` and `is_active`: a body that says
        // nothing about authority leaves the account as it was, rather than demoting it to a plain
        // user.
        const existingRole: UserRole = existing.role === 'admin' ? 'admin' : 'user';
        const role: UserRole = stated ?? existingRole;
        // `is_active` is a patch like `role`: a body that says nothing about it leaves the
        // account's state alone, rather than re-enabling an account somebody disabled. The
        // boolean it does state was read once, above, through the parser both verbs share.
        const isActive = active === undefined ? existing.is_active : active ? 1 : 0;

        // The count of the others and the write that changes it are the same step. Two requests
        // that each count the other would both pass, and the workstation would be left with no
        // administrator and no way back through the app.
        if (
          existing.role === 'admin' &&
          (role !== 'admin' || isActive !== 1) &&
          countOtherActiveAdmins(db, id) === 0
        ) {
          throw new UserRefused(400, 'Cannot disable or demote the last active administrator.');
        }

        const passwordReset = hashedPassword !== null;
        const nextPasswordHash = hashedPassword ?? existing.password_hash;
        const nextMustChange = passwordReset ? 0 : existing.must_change_password;

        // An absent `permissions` is inherited only within the same role: an administrator carries
        // ALL_PERMISSIONS, so a demotion must not carry that set along with it. A plain user keeps
        // the set they were given, read back through the parser that owns what a stored row means.
        const keptPermissions =
          existingRole === 'admin'
            ? { ...DEFAULT_USER_PERMISSIONS }
            : parseUserPermissions(existing.permissions_json, 'user');

        const permissions =
          role === 'admin'
            ? ALL_PERMISSIONS
            : req.body?.permissions === undefined
              ? keptPermissions
              : sanitizePermissions(req.body.permissions);

        const now = new Date().toISOString();
        db.prepare(
          `UPDATE users
           SET username = ?, display_name = ?, password_hash = ?, role = ?, is_active = ?, must_change_password = ?, permissions_json = ?, updated_at = ?
           WHERE id = ?`
        ).run(
          username,
          displayName,
          nextPasswordHash,
          role,
          isActive,
          nextMustChange,
          JSON.stringify(permissions),
          now,
          id
        );

        const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow;
        // A disable, a reset or a change out of admin ends the sessions the account holds. The
        // revocation itself waits for the commit, so a rolled-back write revokes nothing.
        const revoke = isActive === 0 || passwordReset || role !== existing.role;
        return { user: updated, revoke };
      })();

      if (written.revoke) {
        revokeUserSessions(id, id === req.authUser?.id ? req.authSessionToken : undefined);
      }

      res.json(toPublicAuthUser(written.user));
    } catch (err) {
      if (err instanceof UserRefused) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      throw err;
    }
  });

  router.delete('/admin/users/:id', requireAuth, requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }
    if (req.authUser && req.authUser.id === id) {
      res.status(400).json({ error: 'You cannot delete your own active account.' });
      return;
    }

    const db = getDb();

    try {
      // Read, count and delete in one synchronous transaction. Nothing can split this handler
      // today — it has no `await` — but a guard that is atomic only while nobody adds one is a
      // guard waiting to be broken, and a `PUT` must not slip between the count and the delete.
      db.transaction(() => {
        const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as
          | UserRow
          | undefined;
        if (!existing) {
          throw new UserRefused(404, 'User not found.');
        }

        if (
          existing.role === 'admin' &&
          existing.is_active === 1 &&
          countOtherActiveAdmins(db, id) === 0
        ) {
          throw new UserRefused(400, 'Cannot delete the last active administrator.');
        }

        db.prepare('DELETE FROM users WHERE id = ?').run(id);
      })();

      res.json({ deleted: true });
    } catch (err) {
      if (err instanceof UserRefused) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      throw err;
    }
  });

  return router;
}
