import { describe, expect, it } from 'vitest';
import { DOWN_PAYMENT_PCTS, formatDownPaymentPct } from './downPayment.ts';

describe('Down Payment percentages', () => {
  it('offers exactly 40% and 50%', () => {
    expect(DOWN_PAYMENT_PCTS).toEqual([40, 50]);
  });

  it('prints the bare percentage, the way both quote documents show it', () => {
    expect(formatDownPaymentPct(DOWN_PAYMENT_PCTS[0])).toBe('40%');
    expect(formatDownPaymentPct(DOWN_PAYMENT_PCTS[1])).toBe('50%');
  });
});
