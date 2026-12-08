import { describe, expect, it } from 'vitest';
import { lineTotalCents } from './lineTotal.ts';

describe('a Line total', () => {
  it('prices linear feet at the per-foot Price', () => {
    // 36.5 lf at $7.00 is $255.50.
    expect(lineTotalCents({ quantity: 36.5, pricePerUnitCents: 700 })).toBe(25_550);
  });

  it('prices a piece count at the Price per piece', () => {
    // 3 pieces at $5.00 is $15.00.
    expect(lineTotalCents({ quantity: 3, pricePerUnitCents: 500 })).toBe(1_500);
  });

  it('rounds the line once, to the nearest cent', () => {
    // 7.5 lf at $3.33 is $24.975, which rounds to $24.98.
    expect(lineTotalCents({ quantity: 7.5, pricePerUnitCents: 333 })).toBe(2_498);
  });

  it('contributes nothing for a Line with no valid quantity', () => {
    for (const quantity of [0, -4, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(lineTotalCents({ quantity, pricePerUnitCents: 550 }), `quantity ${quantity}`).toBe(0);
    }
  });

  it('contributes nothing for a Line with no Price to bill at', () => {
    expect(lineTotalCents({ quantity: 12, pricePerUnitCents: null })).toBe(0);
  });

  it('charges a Fixed Price Line its Price once, since it has no quantity to multiply', () => {
    // A Product sold at a flat $120.00 is $120.00, whatever anyone typed beside it.
    expect(lineTotalCents({ quantity: null, pricePerUnitCents: 12_000 })).toBe(12_000);
  });
});
