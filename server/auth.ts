import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import {
  ALL_PERMISSIONS,
  DEFAULT_USER_PERMISSIONS,
  roleHasPermission,
  sanitizePermissions,
  type PermissionKey,
  type UserPermissions,
  type UserRole,
} from '../shared/permissions.ts';
import { getDb, type UserRow } from './db.ts';

export {
  ALL_PERMISSIONS,
  DEFAULT_USER_PERMISSIONS,
  roleHasPermission,
  sanitizePermissions,
  statedActive,
  statedRole,
  type PermissionKey,
  type UserPermissions,
  type UserRole,
} from '../shared/permissions.ts';

// The password rule and its sentences belong to no screen and to no handler: they live where both
// can read them (shared/password.ts), and the routes keep importing them from here.
export { validatePasswordStrength } from '../shared/password.ts';

export interface PublicAuthUser {
  id: number;
  username: string;
  display_name: string;
  role: UserRole;
  is_active: boolean;
  must_change_password: boolean;
  permissions: UserPermissions;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

const SESSION_COOKIE_NAME = 'adelco_session';

/**
 * How long a session lives: 400 days — the longest a browser lets a persistent cookie live.
 * RFC 6265bis caps a cookie's lifetime at 400 days and Chrome enforces the cap, so a cookie can
 * never outlive this span; setting the server's own expiry to the same span means a session ends
 * exactly when its cookie would be forgotten anyway, and never pretends a cookie lasts forever.
 * What ends a session before that is revocation — the sign-out, an administrator disabling,
 * demoting or resetting the account, a password or username change, a restore — each of which
 * deletes the session's row, beside the check below that refuses a row whose account is no
 * longer active. The cookie itself stays HttpOnly, SameSite=Lax and Secure on HTTPS, and the
 * token is 32 random bytes of which only its SHA-256 is stored.
 */
const SESSION_DURATION_MS = 400 * 24 * 60 * 60 * 1000;

/**
 * The remaining lifetime under which a request renews the session rather than let it run out:
 * half the span. A session in active use is extended before it can expire, so it ends only by
 * revocation or by abandonment — an abandoned one dies 400 days after its last request, which is
 * the absolute expiry the standards ask for. Once renewed the remaining life is a full span
 * again, so the write and the re-set cookie cost one per half-span of use, not one per request.
 */
const SESSION_RENEW_WITHIN_MS = SESSION_DURATION_MS / 2;

const USERNAME_REGEX = /^[a-z0-9._-]{3,32}$/;

// In-memory brute-force protection (sliding window).
//
// An attempt is counted where it starts, not where it ends. The slot is reserved before the scrypt
// work and taken back only when the password turns out to be the right one; a check taken before
// that work and a count written after it gave every request arriving inside the same ~60 ms the
// same pre-limit count, so thirty guesses that were sent together were thirty attempts.
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS_PER_USER_IP = 5;
const MAX_ATTEMPTS_PER_IP = 20;

/** One attempt that has been counted, and when the window will forget it. */
interface Attempt {
  at: number;
}

interface AttemptRecord {
  attempts: Attempt[];
}

const attemptsByUserIp = new Map<string, AttemptRecord>();
const attemptsByIp = new Map<string, AttemptRecord>();

export function normalizeUsername(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase();
  if (!USERNAME_REGEX.test(cleaned)) return null;
  return cleaned;
}

// Hash format: "s2:N:r:p:salt:hex" (parameters stored so they can be raised over time).
// Legacy hashes ("salt:hex", scrypt N=16384) remain verifiable for backward compatibility.
const SCRYPT_N = 32768;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;
/** What scrypt derives for a password: the digest a stored hash has to carry to be checkable. */
const SCRYPT_DIGEST_BYTES = 64;

function scryptAsync(
  password: string,
  salt: string,
  N: number,
  r: number,
  p: number
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      password,
      salt,
      SCRYPT_DIGEST_BYTES,
      { N, r, p, maxmem: SCRYPT_MAXMEM },
      (err, derived) => {
        if (err) reject(err);
        else resolve(derived);
      }
    );
  });
}

/** Synchronous variant — only for one-off startup seeding (never on request paths). */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_DIGEST_BYTES, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM,
  });
  return `s2:${SCRYPT_N}:${SCRYPT_R}:${SCRYPT_P}:${salt}:${derived.toString('hex')}`;
}

/** Async variant for request handlers — does not block the event loop. */
export async function hashPasswordAsync(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsync(password, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P);
  return `s2:${SCRYPT_N}:${SCRYPT_R}:${SCRYPT_P}:${salt}:${derived.toString('hex')}`;
}

function parseStoredHash(storedHash: string): {
  N: number;
  r: number;
  p: number;
  salt: string;
  hexDigest: string;
} | null {
  const parts = storedHash.split(':');
  let N = 16384;
  let r = 8;
  let p = 1;
  let salt: string | undefined;
  let hexDigest: string | undefined;
  if (parts[0] === 's2' && parts.length === 6) {
    N = Number(parts[1]);
    r = Number(parts[2]);
    p = Number(parts[3]);
    salt = parts[4];
    hexDigest = parts[5];
  } else {
    [salt, hexDigest] = parts;
  }
  if (
    !salt ||
    !hexDigest ||
    !Number.isFinite(N) ||
    N <= 0 ||
    !Number.isFinite(r) ||
    r <= 0 ||
    !Number.isFinite(p) ||
    p <= 0
  ) {
    return null;
  }
  return { N, r, p, salt, hexDigest };
}

/**
 * Whether a stored hash is one `verifyPasswordAsync` could ever confirm: a current `s2:` hash or a
 * legacy `salt:hex` one, carrying a digest of the 64 bytes scrypt derives. A hash that is neither
 * — `'lost-hash'`, or `'abcd:zz'`, which parses and whose digest decodes to no bytes at all —
 * is one no password can be checked against, so the account holding it could never sign in.
 *
 * As far as a hash can be judged with no password to try. A digest of the right length that no
 * password derives reads as one scrypt may have written; telling the two apart is the sign-in's
 * to do, and happens on the day somebody offers the password.
 */
export function isVerifiablePasswordHash(storedHash: unknown): boolean {
  if (typeof storedHash !== 'string') return false;
  const parsed = parseStoredHash(storedHash);
  if (!parsed) return false;
  return Buffer.from(parsed.hexDigest, 'hex').length === SCRYPT_DIGEST_BYTES;
}

/** Async variant for request handlers — does not block the event loop. */
export async function verifyPasswordAsync(password: string, storedHash: string): Promise<boolean> {
  const parsed = parseStoredHash(storedHash);
  if (!password || !parsed) return false;
  try {
    const expected = Buffer.from(parsed.hexDigest, 'hex');
    const actual = await scryptAsync(password, parsed.salt, parsed.N, parsed.r, parsed.p);
    if (expected.length !== actual.length) return false;
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

/**
 * What a stored `permissions_json` means for an account of that role: the whole catalogue for an
 * administrator, and otherwise the stored set read through `sanitizePermissions` — an unreadable
 * or partial row falls back to what a regular user is given.
 */
export function parseUserPermissions(json: string, role: UserRole): UserPermissions {
  if (role === 'admin') {
    return { ...ALL_PERMISSIONS };
  }
  try {
    const parsed = JSON.parse(json);
    return sanitizePermissions(parsed, DEFAULT_USER_PERMISSIONS);
  } catch {
    return { ...DEFAULT_USER_PERMISSIONS };
  }
}

export function toPublicAuthUser(row: UserRow): PublicAuthUser {
  const role: UserRole = row.role === 'admin' ? 'admin' : 'user';
  return {
    id: row.id,
    username: row.username,
    display_name: row.display_name,
    role,
    is_active: row.is_active === 1,
    must_change_password: row.must_change_password === 1,
    permissions: parseUserPermissions(row.permissions_json, role),
    created_at: row.created_at,
    updated_at: row.updated_at,
    last_login_at: row.last_login_at,
  };
}

function userHasPermission(user: PublicAuthUser, key: PermissionKey): boolean {
  if (!user.is_active) return false;
  return roleHasPermission(user.role, user.permissions, key);
}

function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function createUserSession(userId: number): { rawToken: string; expiresAt: string } {
  const db = getDb();
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DURATION_MS);
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(rawToken);

  // Purge expired sessions opportunistically
  db.prepare('DELETE FROM user_sessions WHERE expires_at <= ?').run(now.toISOString());

  db.prepare(
    'INSERT INTO user_sessions (token_hash, user_id, expires_at, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)'
  ).run(tokenHash, userId, expires.toISOString(), now.toISOString(), now.toISOString());

  return { rawToken, expiresAt: expires.toISOString() };
}

export function revokeSessionByRawToken(rawToken: string): void {
  const db = getDb();
  const tokenHash = hashSessionToken(rawToken);
  db.prepare('DELETE FROM user_sessions WHERE token_hash = ?').run(tokenHash);
}

export function revokeUserSessions(userId: number, exceptRawToken?: string): void {
  const db = getDb();
  if (exceptRawToken) {
    const keepHash = hashSessionToken(exceptRawToken);
    db.prepare('DELETE FROM user_sessions WHERE user_id = ? AND token_hash != ?').run(userId, keepHash);
  } else {
    db.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(userId);
  }
}

/**
 * Every session at once — the one ending that is not about who signed out. A restore replaces the
 * whole database, this table with it, so the sessions the archive was taken with would come back
 * with it: every cookie revoked since — signed out, reset, deactivated — valid again the moment the
 * file landed. None is spared, not the request's own either: the archive's user ids can be numbered
 * otherwise, so a cookie carried across the swap would bind to the wrong account. The owner signs
 * in with the password as it stood when the archive was taken.
 */
export function endAllSessions(): void {
  getDb().prepare('DELETE FROM user_sessions').run();
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const out: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.toLowerCase().includes('https')) {
    return true;
  }
  if (req.headers['x-forwarded-ssl'] === 'on') {
    return true;
  }
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.startsWith('https://')) {
    return true;
  }
  const referer = req.headers.referer;
  if (typeof referer === 'string' && referer.startsWith('https://')) {
    return true;
  }
  const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host || '';
  if (host.split(',')[0].trim().endsWith('.run.app')) {
    return true;
  }
  return false;
}

export function setSessionCookie(req: Request, res: Response, rawToken: string): void {
  const maxAgeSec = Math.floor(SESSION_DURATION_MS / 1000);
  const https = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'HttpOnly',
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    ...(https ? ['SameSite=Lax', 'Secure'] : ['SameSite=Lax']),
  ];
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const https = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/',
    'Max-Age=0',
    ...(https ? ['SameSite=Lax', 'Secure'] : ['SameSite=Lax']),
  ];
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function extractSessionTokenFromRequest(req: Request): string | null {
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken && cookieToken.length >= 16) {
    return cookieToken;
  }
  return null;
}

function getAuthenticatedUserFromRequest(
  req: Request
): { user: PublicAuthUser; rawToken: string; renewed: boolean } | null {
  const rawToken = extractSessionTokenFromRequest(req);
  if (!rawToken) return null;

  const db = getDb();
  const tokenHash = hashSessionToken(rawToken);
  const nowIso = new Date().toISOString();

  // The throttle below compares against the session's own `last_seen_at`, so the read has to carry
  // it: `u.*` holds `last_login_at` and nothing like it.
  const row = db
    .prepare(
      `SELECT u.*, s.expires_at AS session_expires_at, s.id AS session_id,
              s.last_seen_at AS last_seen_at
       FROM user_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as (UserRow & { session_expires_at: string; session_id: number; last_seen_at: string }) | undefined;

  if (!row) return null;

  if (row.session_expires_at <= nowIso || row.is_active !== 1) {
    db.prepare('DELETE FROM user_sessions WHERE id = ?').run(row.session_id);
    return null;
  }

  // Update last_seen_at throttled (at most once per minute)
  const lastSeenMs = Date.parse(row.last_seen_at);
  if (!Number.isFinite(lastSeenMs) || Date.now() - lastSeenMs > 60_000) {
    db.prepare('UPDATE user_sessions SET last_seen_at = ? WHERE id = ?').run(nowIso, row.session_id);
  }

  // A session whose remaining life has fallen under half its span is renewed here rather than
  // left to run out: the row's expiry moves a full span out and the caller re-sets the cookie, so
  // a session in active use ends only by revocation, and an abandoned one 400 days after its
  // last request. This is also how a row written under an older, shorter policy lives on: its
  // first request after the change finds little time remaining and renews it, so deploying this
  // signs nobody out.
  let renewed = false;
  const remainingMs = Date.parse(row.session_expires_at) - Date.now();
  if (Number.isFinite(remainingMs) && remainingMs < SESSION_RENEW_WITHIN_MS) {
    const nextExpiry = new Date(Date.now() + SESSION_DURATION_MS).toISOString();
    db.prepare('UPDATE user_sessions SET expires_at = ? WHERE id = ?').run(nextExpiry, row.session_id);
    renewed = true;
  }

  return {
    user: toPublicAuthUser(row),
    rawToken,
    renewed,
  };
}

// NOTE: when the server runs behind a reverse proxy (TRUST_PROXY=1), `trust proxy` is
// enabled and req.ip already resolves the correct client IP from X-Forwarded-For.
// Reading the raw header's first entry instead would let clients spoof their IP and
// bypass the login rate limit. When exposed directly (no proxy), req.ip is the real
// socket peer because trust proxy stays disabled.
export function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

// Global sliding-window rate limit for all non-GET /api requests (per client IP).
const API_MUTATION_WINDOW_MS = 60 * 1000;
const MAX_API_MUTATIONS_PER_IP = 120;
const apiMutationLog = new Map<string, number[]>();

export function rateLimitApiMutations(req: Request, res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const nowMs = Date.now();
  const rec = apiMutationLog.get(ip) ?? [];
  const recent = rec.filter((t) => nowMs - t < API_MUTATION_WINDOW_MS);
  if (recent.length >= MAX_API_MUTATIONS_PER_IP) {
    const retryAfterSec = Math.max(1, Math.ceil((recent[0] + API_MUTATION_WINDOW_MS - nowMs) / 1000));
    res.setHeader('Retry-After', String(retryAfterSec));
    res.status(429).json({ error: 'Too many requests. Please slow down and try again.' });
    return;
  }
  recent.push(nowMs);
  apiMutationLog.set(ip, recent);
  if (apiMutationLog.size > 5000) {
    // Prune stale entries instead of clearing the whole map (a full clear would
    // briefly reset the limit for every tracked IP).
    for (const [key, rec] of apiMutationLog.entries()) {
      const fresh = rec.filter((t) => nowMs - t < API_MUTATION_WINDOW_MS);
      if (fresh.length === 0) {
        apiMutationLog.delete(key);
      } else {
        apiMutationLog.set(key, fresh);
      }
    }
  }
  next();
}

/** The attempts a key still holds, with whatever has run out of the window dropped. */
function liveAttempts(map: Map<string, AttemptRecord>, key: string, nowMs: number): AttemptRecord {
  const record = map.get(key) ?? { attempts: [] };
  record.attempts = record.attempts.filter((attempt) => nowMs - attempt.at < LOGIN_WINDOW_MS);
  return record;
}

/** How many seconds a record that already holds its limit still owes, or null when it holds room. */
function retryAfterOf(record: AttemptRecord, limit: number, nowMs: number): number | null {
  if (record.attempts.length < limit) return null;
  return Math.max(1, Math.ceil((record.attempts[0].at + LOGIN_WINDOW_MS - nowMs) / 1000));
}

const MAX_TRACKED_KEYS = 5000;
/** How much of a full map is given back at once, so one sort pays for many thousands of keys. */
const KEYS_GIVEN_BACK = MAX_TRACKED_KEYS / 10;

/**
 * Make room for one more key, once a map is full.
 *
 * Records whose window has run out go first — they hold nothing. If the map is still full, the
 * records that expire soonest are given back next, so a flood of keys costs the map its oldest
 * counters. Records that already hold their limit are given back last, and only when nothing else
 * is left: a live lockout is the one thing this map exists for, and emptying the map wholesale is
 * what let 5,200 failures from fresh addresses release a lockout that was already in force.
 */
function makeRoomIn(map: Map<string, AttemptRecord>, limit: number, nowMs: number): void {
  if (map.size < MAX_TRACKED_KEYS) return;

  for (const key of [...map.keys()]) {
    if (liveAttempts(map, key, nowMs).attempts.length === 0) map.delete(key);
  }
  if (map.size < MAX_TRACKED_KEYS) return;

  const soonestFirst = [...map.entries()].sort(
    ([, a], [, b]) => (a.attempts[0]?.at ?? nowMs) - (b.attempts[0]?.at ?? nowMs)
  );
  const held = soonestFirst.filter(([, record]) => record.attempts.length >= limit);
  const spare = soonestFirst.filter(([, record]) => record.attempts.length < limit);
  for (const [key] of [...spare, ...held]) {
    if (map.size <= MAX_TRACKED_KEYS - KEYS_GIVEN_BACK) break;
    map.delete(key);
  }
}

/**
 * What a sign-in attempt holds once it has been counted: the slot it was given.
 *
 * `release` is how an attempt that turned out to be the right password takes that slot back out of
 * the counts. An attempt that fails leaves the slot standing, which is why nothing is ever counted
 * twice — the reservation is the count.
 */
export interface LoginAttemptReservation {
  release(): void;
}

export type LoginAttempt =
  | { allowed: true; reservation: LoginAttemptReservation }
  | { allowed: false; retryAfterSec: number };

/**
 * Take back the slot one attempt reserved. A reservation touches two counts — the name's and the
 * address's — so both are released: releasing one would make an office of one address block itself.
 */
function releaseAttempts(ip: string, userIpKey: string, attempt: Attempt): void {
  const release = (map: Map<string, AttemptRecord>, key: string): void => {
    const record = map.get(key);
    if (!record) return;
    record.attempts = record.attempts.filter((counted) => counted !== attempt);
    if (record.attempts.length === 0) map.delete(key);
  };
  release(attemptsByIp, ip);
  release(attemptsByUserIp, userIpKey);
}

/**
 * Count one attempt against a name where it starts — before the password is checked, so that
 * attempts arriving together each see what the one before them counted.
 *
 * `username` is the name the password is being guessed at. The profile door passes its own
 * namespaced one (`profile:<name>`) so that a wrong current password does not spend the sign-in's
 * count, and the other way round.
 *
 * A refusal counts nothing: the attempt never ran, so it is not a failure anyone has to wait out.
 */
export function reserveLoginAttempt(ip: string, username: string): LoginAttempt {
  const nowMs = Date.now();
  const userIpKey = `${ip}::${username}`;

  makeRoomIn(attemptsByIp, MAX_ATTEMPTS_PER_IP, nowMs);
  makeRoomIn(attemptsByUserIp, MAX_ATTEMPTS_PER_USER_IP, nowMs);

  const byIp = liveAttempts(attemptsByIp, ip, nowMs);
  const byUserIp = liveAttempts(attemptsByUserIp, userIpKey, nowMs);

  const wait =
    retryAfterOf(byIp, MAX_ATTEMPTS_PER_IP, nowMs) ??
    retryAfterOf(byUserIp, MAX_ATTEMPTS_PER_USER_IP, nowMs);
  if (wait !== null) return { allowed: false, retryAfterSec: wait };

  const attempt: Attempt = { at: nowMs };
  byIp.attempts.push(attempt);
  byUserIp.attempts.push(attempt);
  attemptsByIp.set(ip, byIp);
  attemptsByUserIp.set(userIpKey, byUserIp);

  return { allowed: true, reservation: { release: () => releaseAttempts(ip, userIpKey, attempt) } };
}

// Express middleware helpers
export interface AuthenticatedRequest extends Request {
  authUser?: PublicAuthUser;
  authSessionToken?: string;
}

export function verifySameOriginForMutations(req: Request, res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }

  const origin = req.headers.origin;
  const referer = req.headers.referer;
  const hostHeader = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;

  if (origin && hostHeader) {
    try {
      const parsed = new URL(origin);
      if (parsed.host !== hostHeader.split(',')[0].trim()) {
        res.status(403).json({ error: 'Cross-origin mutation rejected.' });
        return;
      }
    } catch {
      res.status(403).json({ error: 'Invalid Origin header.' });
      return;
    }
  } else if (referer && hostHeader) {
    try {
      const parsed = new URL(referer);
      if (parsed.host !== hostHeader.split(',')[0].trim()) {
        res.status(403).json({ error: 'Cross-origin request rejected.' });
        return;
      }
    } catch {
      res.status(403).json({ error: 'Invalid Referer header.' });
      return;
    }
  }

  next();
}

// While must_change_password is set (e.g. the seeded default admin account), only these
// routes are reachable — everything else is blocked until the user sets a new password.
const PASSWORD_CHANGE_ALLOWED_ROUTES = new Set([
  'GET /auth/me',
  'PUT /auth/profile',
  'POST /auth/logout',
]);

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const auth = getAuthenticatedUserFromRequest(req);
  if (!auth) {
    clearSessionCookie(req, res);
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  // A renewed session carries its new expiry in the cookie too, or the browser would forget the
  // cookie at the old date while the server still honours the row.
  if (auth.renewed) {
    setSessionCookie(req, res, auth.rawToken);
  }
  if (
    auth.user.must_change_password &&
    !PASSWORD_CHANGE_ALLOWED_ROUTES.has(`${req.method.toUpperCase()} ${req.path}`)
  ) {
    res.status(403).json({
      error: 'You must set a new password before continuing.',
      code: 'PASSWORD_CHANGE_REQUIRED',
    });
    return;
  }
  req.authUser = auth.user;
  req.authSessionToken = auth.rawToken;
  next();
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.authUser) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (req.authUser.role !== 'admin') {
    res.status(403).json({ error: 'Administrator privileges required.' });
    return;
  }
  next();
}

/**
 * Every permission named must be held. Two keys are not an either/or: an export is gated on the
 * permission to see what is exported as well as on `exports`, so `exports` alone can never hand
 * someone a catalogue or a quote register they may not read. A route that genuinely accepts
 * either of two permissions wants `requireAnyPermission` below.
 */
export function requirePermission(...allOf: PermissionKey[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const ok = allOf.every((perm) => userHasPermission(req.authUser!, perm));
    if (!ok) {
      res.status(403).json({ error: 'You do not have permission to perform this action.' });
      return;
    }
    next();
  };
}

/**
 * Any one of the permissions named is enough — for a resource two different screens reach, where
 * holding either permission makes the answer legitimate. Contrast `requirePermission`, which
 * holds the caller to every key.
 */
export function requireAnyPermission(...anyOf: PermissionKey[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const ok = anyOf.some((perm) => userHasPermission(req.authUser!, perm));
    if (!ok) {
      res.status(403).json({ error: 'You do not have permission to access this resource.' });
      return;
    }
    next();
  };
}

export interface InitialAdminSeed {
  /** False when the database already had a user, so nothing was planted. */
  created: boolean;
  /**
   * The generated password, handed back once so the caller can show it. Absent when the
   * deployment named the password in ADELCO_INITIAL_ADMIN_PASSWORD, because then the deployment
   * already holds it.
   */
  initialPassword?: string;
}

export function ensureInitialAdminUser(): InitialAdminSeed {
  const db = getDb();
  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  if (countRow.cnt > 0) return { created: false };

  // A bootstrap password is never a word this app ships: the deployment supplies one, or the
  // app generates one for this run and the caller prints it once. Either way the seeded account
  // cannot do anything before it sets its own (must_change_password below).
  const namedPassword = process.env.ADELCO_INITIAL_ADMIN_PASSWORD?.trim() ?? '';
  const initialPassword = namedPassword || crypto.randomBytes(18).toString('base64url');

  const now = new Date().toISOString();
  const passwordHash = hashPassword(initialPassword);
  db.prepare(
    `INSERT INTO users (
      username, display_name, password_hash, role, is_active, must_change_password,
      permissions_json, created_at, updated_at, last_login_at
    ) VALUES (?, ?, ?, 'admin', 1, 1, ?, ?, ?, NULL)`
  ).run('admin', 'Administrator', passwordHash, JSON.stringify(ALL_PERMISSIONS), now, now);

  return {
    created: true,
    initialPassword: namedPassword ? undefined : initialPassword,
  };
}

