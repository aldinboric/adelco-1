// Shared HEX color helpers used by BOTH the frontend (src/) and the backend (server/).

const HEX6_REGEX = /^[0-9A-F]{6}$/;
const HEX_REGEX = /^#[0-9A-Fa-f]{6}$/;

/**
 * Strict validation: accepts "RRGGBB" or "#RRGGBB" and returns normalized "#RRGGBB",
 * or null when invalid. Used for user input validation.
 */
export function normalizeHexStrict(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
  if (!HEX_REGEX.test(withHash)) return null;
  return withHash.toUpperCase();
}

/**
 * Display helper: normalizes a stored hex value, falling back when malformed.
 * Used when rendering swatches / PDF colors.
 */
export function normalizeHexDisplay(hex: string, fallback = '#D4D4D8'): string {
  const clean = hex.replace('#', '').trim().toUpperCase();
  return HEX6_REGEX.test(clean) ? `#${clean}` : fallback;
}

/**
 * A `#RRGGBB` value as the channel triple an image rasterizer takes, so a token colour can
 * be the one that fills behind a transparent thumbnail rather than a second copy of white.
 */
export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = normalizeHexDisplay(hex).slice(1);
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}
