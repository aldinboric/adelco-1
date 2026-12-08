// The one password rule: what a password must be, and the sentence a refusal says. The server
// enforces it on every save and the two screens that ask for a password check it before they
// submit, so a password a form accepts is one the save cannot refuse.

// Common / breached passwords that must never be used as account passwords.
const COMMON_PASSWORDS = new Set([
  'password', 'password1', 'passw0rd', 'p@ssw0rd', '12345678', '123456789', '1234567890',
  'qwerty', 'qwerty123', 'abc123', '111111', '000000', '123123', '654321', 'letmein',
  'welcome', 'admin', 'administrator', 'login', 'master', 'hello', 'monkey', 'dragon',
  'football', 'baseball', 'iloveyou', 'sunshine', 'princess', 'shadow', 'superman',
  'michael', 'ninja', 'mustang', 'starwars', 'trustno1', 'freedom', 'whatever', 'zaq12wsx',
  '1q2w3e4r', 'q1w2e3r4', 'changeme', 'default', 'secret', 'adelco', 'adelco123',
]);

export function validatePasswordStrength(raw: unknown): { ok: true; password: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Password is required.' };
  }
  if (raw.length < 8) {
    return { ok: false, error: 'Password must be at least 8 characters long.' };
  }
  if (raw.length > 128) {
    return { ok: false, error: 'Password must be 128 characters or fewer.' };
  }
  if (raw.trim().length === 0) {
    return { ok: false, error: 'Password cannot be whitespace only.' };
  }
  if (COMMON_PASSWORDS.has(raw.toLowerCase())) {
    return { ok: false, error: 'This password is too common. Please choose a stronger, unique password.' };
  }
  return { ok: true, password: raw };
}
