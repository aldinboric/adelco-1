import { describe, expect, it } from 'vitest';
import { footerQuantityLines } from './quoteFooter.ts';
import { formatQuantityTotals } from './unit.ts';

/** The totals bar's own line of figures, read exactly as the quote's footer reads it. */
const bar = (rows: Parameters<typeof footerQuantityLines>[0]): string =>
  formatQuantityTotals(footerQuantityLines(rows));

describe("the quantities a quote's footer counts", () => {
  it("counts the Components supplied with a Product, each in its own Unit", () => {
    // The footer used to read the Product rows alone, so the pieces a job came with went
    // missing beside the feet that carried them.
    expect(
      bar([{ quantity: 12, unit: 'lf', components: [{ quantity: 6, unit: 'qty' }] }])
    ).toBe('12 lf · 6 pcs');
  });

  it('adds every part to the Unit it bills in, and never across Units', () => {
    expect(
      bar([
        {
          quantity: 12,
          unit: 'lf',
          components: [
            { quantity: 2, unit: 'qty' },
            { quantity: 4, unit: 'qty' },
          ],
        },
        { quantity: 3.5, unit: 'lf', components: [{ quantity: 1.5, unit: 'lbs' }] },
        { quantity: 3, unit: 'qty' },
      ])
    ).toBe('15.5 lf · 9 pcs · 1.5 lbs');
  });

  it('names no Unit for a part with nothing typed into its quantity yet', () => {
    // A freshly added part carries a quantity of zero; printing "0 pcs" would read as a
    // figure the seller forgot to fill in rather than as one they have not reached yet.
    expect(
      footerQuantityLines([
        { quantity: 12, unit: 'lf', components: [{ quantity: 0, unit: 'qty' }] },
      ])
    ).toEqual([{ quantity: 12, unit: 'lf' }]);
  });

  it('leaves a Fixed Price Line and a Fixed Price part out, having no measure to file them under', () => {
    expect(bar([{ quantity: null, unit: null, components: [{ quantity: null, unit: null }] }])).toBe(
      ''
    );
  });

  it('counts a Line that declares no Components exactly as it always did', () => {
    expect(bar([{ quantity: 4, unit: 'qty' }])).toBe('4 pcs');
  });

  it('counts the Each a Service bills in, beside the measures its products state', () => {
    // A wall washed twice is 2 ea, and the fascia the job hangs is still 120 lf (ADR-0021).
    expect(
      bar([
        { quantity: 120, unit: 'lf' },
        { quantity: 2, unit: 'ea' },
      ])
    ).toBe('120 lf · 2 ea');
  });
});
