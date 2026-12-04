import { describe, expect, it } from 'vitest';
import { lineTotalCents } from './lineTotal.ts';

describe('a Line total', () => {
  it('prices linear feet at the per-foot Price and adds Additional Costs', () => {
    // 12 lf at $5.50 is $66.00, and the Additional Costs add $25.00 on top.
    expect(
      lineTotalCents({ quantity: 12, pricePerUnitCents: 550, additionalCostsCents: 2_500 })
    ).toBe(9_100);
  });

  it('prices linear feet with no Additional Costs at footage × Price', () => {
    // 36.5 lf at $7.00 is $255.50.
    expect(lineTotalCents({ quantity: 36.5, pricePerUnitCents: 700 })).toBe(25_550);
  });

  it('rounds the whole line once, Additional Costs included', () => {
    // 7.5 lf at $3.33 is $24.975, which rounds to $24.98. Additional Costs are whole
    // cents, so counting them in before that rounding moves nothing.
    expect(lineTotalCents({ quantity: 7.5, pricePerUnitCents: 333 })).toBe(2_498);
    expect(
      lineTotalCents({ quantity: 7.5, pricePerUnitCents: 333, additionalCostsCents: 1_000 })
    ).toBe(3_498);
  });

  it('contributes nothing for a Line with no valid quantity', () => {
    for (const quantity of [0, -4, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        lineTotalCents({ quantity, pricePerUnitCents: 550, additionalCostsCents: 2_500 }),
        `quantity ${quantity}`
      ).toBe(0);
    }
  });

  it('contributes nothing for a Line with no Price to bill at', () => {
    expect(
      lineTotalCents({ quantity: 12, pricePerUnitCents: null, additionalCostsCents: 2_500 })
    ).toBe(0);
  });
});
