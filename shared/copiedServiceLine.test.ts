import { describe, expect, it } from 'vitest';
import {
  resolveCopiedServiceLine,
  type ArchivedServiceLine,
  type CopiedServiceCatalog,
} from './copiedServiceLine.ts';

/** An archived Service Line, as the copy reads it back out of the archive. */
function archived(over: Partial<ArchivedServiceLine> = {}): ArchivedServiceLine {
  return {
    source_service_id: 36,
    product_name: 'Crew Time',
    unit: 'wh',
    service_ceiling_qty: 4,
    service_price_cents: 34_000,
    service_range: '3 – 4 wh',
    quantity: 2,
    ...over,
  };
}

/** A Service as the catalog holds it today: up to 3 wh is $200.00, 3 – 4 wh is more. */
function crewTime(over: Partial<CopiedServiceCatalog> = {}): CopiedServiceCatalog {
  return {
    unit: 'wh',
    price_cents: null,
    charges: [
      { ceiling_qty: 3, price_cents: 20_000 },
      { ceiling_qty: 4, price_cents: 34_000 },
    ],
    is_available: true,
    ...over,
  };
}

describe('the Service Line a copy reads', () => {
  it('keeps the ceiling the catalog still holds, so the row bills today’s amount', () => {
    // The schedule has been raised since the issue: the copy resolves the same ceiling, and the
    // figure it bills is the catalog's — nowhere does the archived amount travel.
    const resolved = resolveCopiedServiceLine(
      archived(),
      crewTime({
        charges: [
          { ceiling_qty: 3, price_cents: 20_000 },
          { ceiling_qty: 4, price_cents: 45_000 },
        ],
      })
    );

    expect(resolved).toEqual({
      service_id: 36,
      ceiling_qty: 4,
      quantity: 2,
      serviceIssue: null,
      chargeIssue: null,
      carriedAmountCents: null,
      carriedRange: null,
    });
  });

  it('keeps the amount and the range the quote carries when the catalog has dropped the ceiling', () => {
    // The 3 – 4 wh Charge is gone; the row does not vanish and does not silently fall to the
    // amount of a range it was never sold at. It keeps $340.00 and says so.
    const resolved = resolveCopiedServiceLine(
      archived(),
      crewTime({ charges: [{ ceiling_qty: 6, price_cents: 50_000 }] })
    );

    expect(resolved).toEqual({
      service_id: 36,
      // The ceiling travels so the row can name the Charge the customer bought.
      ceiling_qty: 4,
      quantity: 2,
      serviceIssue: null,
      chargeIssue: 'dropped',
      carriedAmountCents: 34_000,
      carriedRange: '3 – 4 wh',
    });
  });

  it('drops the range and names it when the Service changed how it charges', () => {
    // The work is sold by the each now: a ceiling of 4 hours prices nothing in a measure of
    // pieces, so the range goes and the row asks for a new pick. The Service is still named.
    const resolved = resolveCopiedServiceLine(
      archived(),
      crewTime({
        unit: 'ea',
        price_cents: 25_000,
        charges: [],
      })
    );

    expect(resolved).toEqual({
      service_id: 36,
      ceiling_qty: null,
      // The crew travels, read in whatever measure the Service charges in now.
      quantity: 2,
      serviceIssue: null,
      chargeIssue: 'unit-changed',
      carriedAmountCents: null,
      carriedRange: null,
    });
  });

  it('unlinks a Service the catalog has lost, and keeps the count it was sold at', () => {
    const resolved = resolveCopiedServiceLine(archived(), null);

    expect(resolved).toEqual({
      service_id: null,
      ceiling_qty: null,
      quantity: 2,
      serviceIssue: 'deleted',
      chargeIssue: null,
      carriedAmountCents: null,
      carriedRange: null,
    });
  });

  it('flags a Service withheld from sale, and still re-reads the Charge it was sold at', () => {
    // The schedule is untouched, so the pick survives; the row is flagged because the Service
    // cannot be quoted as it stands, exactly as a withheld Product's Line comes back.
    const resolved = resolveCopiedServiceLine(archived(), crewTime({ is_available: false }));

    expect(resolved).toEqual({
      service_id: 36,
      ceiling_qty: 4,
      quantity: 2,
      serviceIssue: 'unavailable',
      chargeIssue: null,
      carriedAmountCents: null,
      carriedRange: null,
    });
  });

  it('flags a Service left with nothing to bill with, keeping the amount it was sold at', () => {
    // A Preview is a Service with no Price and no Charge: its schedule was emptied, which is the
    // one case where the catalog has dropped the Charge and the Service too.
    const resolved = resolveCopiedServiceLine(archived(), crewTime({ charges: [] }));

    expect(resolved).toEqual({
      service_id: 36,
      ceiling_qty: 4,
      quantity: 2,
      serviceIssue: 'unavailable',
      chargeIssue: 'dropped',
      carriedAmountCents: 34_000,
      carriedRange: '3 – 4 wh',
    });
  });

  it('reads an Each Service by its one Price, which no ceiling names', () => {
    const resolved = resolveCopiedServiceLine(
      archived({
        source_service_id: 31,
        product_name: 'Wall Washing',
        unit: 'ea',
        service_ceiling_qty: null,
        service_price_cents: 25_000,
        service_range: null,
        quantity: 3,
      }),
      { unit: 'ea', price_cents: 26_500, charges: [], is_available: true }
    );

    // Nothing is carried: an Each row bills the Price the catalog states today, times its count.
    expect(resolved).toEqual({
      service_id: 31,
      ceiling_qty: null,
      quantity: 3,
      serviceIssue: null,
      chargeIssue: null,
      carriedAmountCents: null,
      carriedRange: null,
    });
  });

  it('leaves a row that picked no Charge asking for one, rather than inventing a range', () => {
    const resolved = resolveCopiedServiceLine(
      archived({ service_ceiling_qty: null, service_price_cents: null, service_range: null }),
      crewTime()
    );

    expect(resolved).toMatchObject({ ceiling_qty: null, chargeIssue: null, carriedAmountCents: null });
  });
});
