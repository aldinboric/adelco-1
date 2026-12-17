import { describe, expect, it } from 'vitest';
import {
  serviceLineCountKind,
  serviceLineCountText,
  serviceLineTotalCents,
  type ServiceLineAmount,
} from './serviceLine.ts';

/** A Service Line as the screen and the server both hand one to the module. */
function line(over: Partial<ServiceLineAmount> = {}): ServiceLineAmount {
  return {
    unit: 'ea',
    pricePerUnitCents: 25_000,
    charges: [],
    ceilingQty: null,
    quantity: 1,
    ...over,
  };
}

/** A Labor Service's schedule: up to three hours, then three to four. */
const CREW_CHARGES = [
  { ceiling_qty: 3, price_cents: 20_000 },
  { ceiling_qty: 4, price_cents: 34_000 },
];

/** A Service by the square foot: up to a thousand, then a thousand to fifteen hundred. */
const AREA_CHARGES = [
  { ceiling_qty: 1000, price_cents: 15_000 },
  { ceiling_qty: 1500, price_cents: 28_000 },
];

describe('a Service Line total', () => {
  it('prices a count of work at the Price per Each', () => {
    // A wall washed twice at $250.00 is $500.00, and once is one amount.
    expect(serviceLineTotalCents(line({ quantity: 2 }))).toBe(50_000);
    expect(serviceLineTotalCents(line({ quantity: 1 }))).toBe(25_000);
  });

  it('bills a Labor Line its picked Charge once per worker', () => {
    // A crew of two on a 3 – 4 wh job at $340.00 owes two of that amount: $680.00 by hand.
    expect(
      serviceLineTotalCents(
        line({ unit: 'wh', pricePerUnitCents: null, charges: CREW_CHARGES, ceilingQty: 4, quantity: 2 })
      )
    ).toBe(68_000);
    // One worker on the same job owes the amount once.
    expect(
      serviceLineTotalCents(
        line({ unit: 'wh', pricePerUnitCents: null, charges: CREW_CHARGES, ceilingQty: 4, quantity: 1 })
      )
    ).toBe(34_000);
    // The Charge the seller picked is the one that prices it, never the first of the schedule.
    expect(
      serviceLineTotalCents(
        line({ unit: 'wh', pricePerUnitCents: null, charges: CREW_CHARGES, ceilingQty: 3, quantity: 2 })
      )
    ).toBe(40_000);
  });

  it('bills a Service by the foot or the square foot its picked amount once, and no quantity', () => {
    // $280.00 covers 1000 – 1500 sf of pressure washing, whatever else the row holds: a job
    // priced whole is never multiplied by a measure.
    const area = line({
      unit: 'sf',
      pricePerUnitCents: null,
      charges: AREA_CHARGES,
      ceilingQty: 1500,
      quantity: null,
    });
    expect(serviceLineTotalCents(area)).toBe(28_000);
    expect(serviceLineTotalCents({ ...area, quantity: 3 })).toBe(28_000);
    expect(serviceLineTotalCents({ ...area, unit: 'lf', ceilingQty: 1000 })).toBe(15_000);
  });

  it('answers nothing while no Charge is picked, or none the Service holds', () => {
    const labor = line({
      unit: 'wh',
      pricePerUnitCents: null,
      charges: CREW_CHARGES,
      ceilingQty: 4,
      quantity: 2,
    });
    // Nothing picked yet: the row is unpriced rather than free.
    expect(serviceLineTotalCents({ ...labor, ceilingQty: null })).toBeNull();
    // A ceiling this Service does not hold prices nothing: a Charge is the Service's own.
    expect(serviceLineTotalCents({ ...labor, ceilingQty: 9 })).toBeNull();
    // A Service with no Charge at all is a Preview, and a Preview is never quoted.
    expect(serviceLineTotalCents({ ...labor, charges: [] })).toBeNull();
  });

  it('answers nothing while the Service has no Price to bill at', () => {
    expect(serviceLineTotalCents(line({ pricePerUnitCents: null, quantity: 2 }))).toBeNull();
  });

  it('bills nothing for a Line whose count is not a number yet', () => {
    for (const quantity of [null, 0, -2, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(serviceLineTotalCents(line({ quantity })), `quantity ${quantity}`).toBe(0);
      expect(
        serviceLineTotalCents(
          line({ unit: 'wh', pricePerUnitCents: null, charges: CREW_CHARGES, ceilingQty: 4, quantity })
        ),
        `crew ${quantity}`
      ).toBe(0);
    }
  });
});

describe('what a Service Line counts', () => {
  it('counts a whole number of times the work is done in Each', () => {
    expect(serviceLineCountKind('ea')).toBe('count');
    expect(serviceLineCountText(2, 'ea')).toBe('2 ea');
    // Half a wash is not a count of anything, and the row says so in the usual dash.
    expect(serviceLineCountText(null, 'ea')).toBe('—');
  });

  it('counts workers in the Worker-hour, drawn as the crew that takes the job', () => {
    // A Labor Line's quantity is a composition of the work, not a measure of it (ADR-0022): a
    // crew of two reads ×2, never 2 wh, which would state hours nobody worked out.
    expect(serviceLineCountKind('wh')).toBe('crew');
    expect(serviceLineCountText(2, 'wh')).toBe('×2');
    expect(serviceLineCountText(1, 'wh')).toBe('×1');
    expect(serviceLineCountText(null, 'wh')).toBe('—');
  });

  it('counts nothing at all by the foot or the square foot', () => {
    // The picked Charge is the whole of what such a row bills, so there is no multiplier to type.
    for (const unit of ['lf', 'sf'] as const) {
      expect(serviceLineCountKind(unit), unit).toBe('none');
      expect(serviceLineCountText(3, unit), unit).toBe('—');
    }
  });
});
