import { describe, expect, it } from 'vitest';
import {
  SENIOR_DISCOUNT_PCTS,
  formatSeniorDiscountPct,
  seniorDiscountCents,
  seniorDiscountLines,
  seniorDiscountedTotalCents,
} from './seniorDiscount.ts';

describe('Senior Discount percentages', () => {
  it('offers exactly 10% and 20%', () => {
    expect(SENIOR_DISCOUNT_PCTS).toEqual([10, 20]);
  });

  it('prints the bare percentage the quote form offers', () => {
    expect(formatSeniorDiscountPct(SENIOR_DISCOUNT_PCTS[0])).toBe('10%');
    expect(formatSeniorDiscountPct(SENIOR_DISCOUNT_PCTS[1])).toBe('20%');
  });
});

describe('Senior Discount arithmetic', () => {
  it('rounds the discount to the nearest cent on a total with odd cents', () => {
    // 10% of $1,000.05 is 10000.5 cents, which rounds up to a whole cent.
    expect(seniorDiscountCents(100_005, 10)).toBe(10_001);
    // 20% of $999.99 is 19999.8 cents.
    expect(seniorDiscountCents(99_999, 20)).toBe(20_000);
    // 10% of $12.35 is 123.5 cents.
    expect(seniorDiscountCents(1_235, 10)).toBe(124);
  });

  it('leaves a zero total at zero', () => {
    expect(seniorDiscountCents(0, 10)).toBe(0);
    expect(seniorDiscountedTotalCents(0, 10)).toBe(0);
    expect(seniorDiscountedTotalCents(0, 20)).toBe(0);
  });

  it('keeps the discount and the reduced amount adding back up to the Grand Total', () => {
    const totals = [0, 1, 5, 7, 99, 100, 101, 999, 1_235, 12_345, 99_999, 100_005, 123_456_789];
    for (const pct of SENIOR_DISCOUNT_PCTS) {
      for (const total of totals) {
        const discount = seniorDiscountCents(total, pct);
        const reduced = seniorDiscountedTotalCents(total, pct);
        expect(discount + reduced, `total ${total} at ${pct}%`).toBe(total);
      }
    }
  });
});

describe('the Grand Total block lines', () => {
  it('prints one Grand Total line when no Senior Discount is set', () => {
    expect(seniorDiscountLines(123_456, null)).toEqual([
      { label: 'Grand Total', amountCents: 123_456 },
    ]);
  });

  it('adds the parenthesised percentage and the reduced amount beneath the Grand Total', () => {
    expect(seniorDiscountLines(100_000, 10)).toEqual([
      { label: 'Grand Total', amountCents: 100_000 },
      { label: '(-10%)', amountCents: 90_000 },
    ]);
    expect(seniorDiscountLines(100_000, 20)).toEqual([
      { label: 'Grand Total', amountCents: 100_000 },
      { label: '(-20%)', amountCents: 80_000 },
    ]);
  });

  it('prints the reduced amount, not the discount, on the second line of an odd-cent total', () => {
    expect(seniorDiscountLines(100_005, 10)).toEqual([
      { label: 'Grand Total', amountCents: 100_005 },
      { label: '(-10%)', amountCents: 90_004 },
    ]);
  });
});
