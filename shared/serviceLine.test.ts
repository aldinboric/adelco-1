import { describe, expect, it } from 'vitest';
import { serviceLineTotalCents } from './serviceLine.ts';

describe('a Service Line total', () => {
  it('prices a count of work at the Price per Each', () => {
    // A wall washed twice at $250.00 is $500.00.
    expect(serviceLineTotalCents({ unit: 'ea', pricePerUnitCents: 25_000, quantity: 2 })).toBe(
      50_000
    );
    // The same cleaning done once is one amount.
    expect(serviceLineTotalCents({ unit: 'ea', pricePerUnitCents: 25_000, quantity: 1 })).toBe(
      25_000
    );
  });

  it('answers nothing while the Service has no Price to bill at', () => {
    // A Service with nothing to bill with is a Preview, and a Preview is never quoted.
    expect(serviceLineTotalCents({ unit: 'ea', pricePerUnitCents: null, quantity: 2 })).toBeNull();
  });

  it('bills nothing for a Line whose count of work is not a number yet', () => {
    for (const quantity of [null, 0, -2, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        serviceLineTotalCents({ unit: 'ea', pricePerUnitCents: 25_000, quantity }),
        `quantity ${quantity}`
      ).toBe(0);
    }
  });

  it('answers nothing for a Service charged by a measure, whose amount is a picked Charge', () => {
    // A Service by the foot, the square foot or the Worker-hour holds no Price at all: its
    // amount is the Charge the seller picks, which this build does not quote by yet.
    for (const unit of ['lf', 'sf', 'wh'] as const) {
      expect(
        serviceLineTotalCents({ unit, pricePerUnitCents: null, quantity: null }),
        `unit ${unit}`
      ).toBeNull();
    }
  });
});
