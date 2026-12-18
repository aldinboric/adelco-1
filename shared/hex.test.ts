// The lightening step the document levels print by, worked out channel by channel by hand:
// a fraction of the remaining way to white, never a guess at what "lighter" meant.

import { describe, expect, it } from 'vitest';
import { lightenHex } from './hex.ts';

describe('lightenHex', () => {
  it('returns the colour unchanged at a fraction of 0', () => {
    // The first nested level prints the block's own tint and inks, so the step must be an
    // exact identity there — the same string, not a near one.
    expect(lightenHex('#F5F8FD', 0)).toBe('#F5F8FD');
    expect(lightenHex('#0F172A', 0)).toBe('#0F172A');
  });

  it('moves each channel the fraction of the remaining way to white', () => {
    // #F5F8FD by 15%, by hand: 245 + 10·0.15 = 246.5 → 247 (F7), 248 + 7·0.15 = 249.05 → 249
    // (F9), 253 + 2·0.15 = 253.3 → 253 (FD).
    expect(lightenHex('#F5F8FD', 0.15)).toBe('#F7F9FD');
    // #0F172A by 15%: 15 + 240·0.15 = 51 (33), 23 + 232·0.15 = 57.8 → 58 (3A),
    // 42 + 213·0.15 = 73.95 → 74 (4A).
    expect(lightenHex('#0F172A', 0.15)).toBe('#333A4A');
  });

  it('returns white at a fraction of 1', () => {
    expect(lightenHex('#084091', 1)).toBe('#FFFFFF');
  });

  it('clamps the fraction to 0…1 rather than darkening or overflowing', () => {
    expect(lightenHex('#F5F8FD', -0.5)).toBe('#F5F8FD');
    expect(lightenHex('#F5F8FD', 2)).toBe('#FFFFFF');
  });

  it('normalizes the case it answers in', () => {
    expect(lightenHex('#f5f8fd', 0.15)).toBe('#F7F9FD');
  });
});
