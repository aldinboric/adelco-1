import { describe, expect, it } from 'vitest';
import {
  isQuotableService,
  isServicePreview,
  parseServiceType,
  parseServiceUnit,
  serviceAmountLabel,
  serviceAmountLines,
  serviceLinePriceText,
  servicePickerAmountLabel,
  servicePricePoint,
  servicePricePoints,
  serviceStatus,
  serviceStatusLabel,
  serviceTypeLabel,
  serviceUnitsForType,
} from './service.ts';
import { unitCellLabel, unitChoiceLabel } from './unit.ts';

/** A Service as the catalog stores one, so a case says only what it is about. */
function service(overrides: Partial<Parameters<typeof serviceStatus>[0]> = {}) {
  return { unit: 'ea' as const, price_cents: 6000, charges: [], ...overrides };
}

describe("a Service's Type", () => {
  it('is offered the measures it can charge by, and by no other', () => {
    // The Type decides the measures, so the seller never pairs them by hand (ADR-0019).
    expect(serviceUnitsForType('inclusive')).toEqual(['lf', 'sf', 'ea']);
    expect(serviceUnitsForType('labor')).toEqual(['wh']);
  });

  it('reads as the two words the seller chose between', () => {
    expect(serviceTypeLabel('inclusive')).toBe('All-inclusive');
    expect(serviceTypeLabel('labor')).toBe('Labor');
  });

  it('is refused when it is neither of the two', () => {
    for (const raw of [undefined, null, '', 'hourly', 'Inclusive ']) {
      const parsed = parseServiceType(raw);
      expect(parsed.ok, JSON.stringify(raw)).toBe(false);
    }
    const refused = parseServiceType('hourly');
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error).toBe('The service type must be All-inclusive or Labor.');
  });

  it('accepts each of the two, however the form spells the space', () => {
    expect(parseServiceType('inclusive')).toEqual({ ok: true, type: 'inclusive' });
    expect(parseServiceType(' labor ')).toEqual({ ok: true, type: 'labor' });
  });
});

describe("a Service's measure", () => {
  it('takes the measures its Type offers', () => {
    for (const unit of serviceUnitsForType('inclusive')) {
      expect(parseServiceUnit(unit, 'inclusive')).toEqual({ ok: true, unit });
    }
    expect(parseServiceUnit('wh', 'labor')).toEqual({ ok: true, unit: 'wh' });
  });

  it('refuses a measure its Type does not offer, naming the ones it does', () => {
    // A Labor Service buys hours alone, so the sentence names the one measure it does take.
    const labourAtArea = parseServiceUnit('sf', 'labor');
    expect(labourAtArea).toEqual({
      ok: false,
      error: 'The service unit must be Worker-hour for a Labor service.',
    });

    // An All-inclusive Service may be measured three ways, and the refusal lists them all.
    const inclusiveAtHours = parseServiceUnit('wh', 'inclusive');
    expect(inclusiveAtHours).toEqual({
      ok: false,
      error:
        'The service unit must be Linear feet, Square feet or Each for an All-inclusive service.',
    });
  });

  it('refuses a measure the app does not know, and one left empty', () => {
    for (const raw of [undefined, null, '', '  ', 'hour', 'pc']) {
      expect(parseServiceUnit(raw, 'inclusive').ok, JSON.stringify(raw)).toBe(false);
    }
  });

  it('is written as its symbol on a row and spelled out as a choice', () => {
    // The words live in the Unit vocabulary once, and the card reads them from there.
    expect(unitCellLabel('ea')).toBe('ea');
    expect(unitCellLabel('wh')).toBe('wh');
    expect(unitChoiceLabel('ea')).toBe('Each');
    expect(unitChoiceLabel('wh')).toBe('Worker-hour');
  });
});

describe('the Status of a Service', () => {
  it('reads Available when it charges in Each by a Price, and it is in stock', () => {
    expect(serviceStatusLabel(serviceStatus(service(), true))).toBe('Available');
  });

  it('reads Unavailable when it has something to bill with but is withheld', () => {
    expect(serviceStatusLabel(serviceStatus(service(), false))).toBe('Unavailable');
  });

  it('reads Preview when an Each service holds no Price', () => {
    expect(serviceStatusLabel(serviceStatus(service({ price_cents: null }), true))).toBe('Preview');
  });

  it('reads Preview when a service charged by a measure holds no Charge', () => {
    expect(
      serviceStatusLabel(serviceStatus(service({ unit: 'sf', price_cents: null, charges: [] }), true))
    ).toBe('Preview');
  });

  it('reads Available once a Charge is declared', () => {
    const charged = service({
      unit: 'wh',
      price_cents: null,
      charges: [{ ceiling_qty: 2, price_cents: 20000 }],
    });
    expect(serviceStatusLabel(serviceStatus(charged, true))).toBe('Available');
  });

  it('reads Preview even while withheld, because Preview outranks Unavailable', () => {
    expect(serviceStatusLabel(serviceStatus(service({ price_cents: null }), false))).toBe('Preview');
  });

  it('calls a service with nothing to bill with a Preview', () => {
    expect(isServicePreview(service({ price_cents: null }))).toBe(true);
    expect(isServicePreview(service())).toBe(false);
  });

  it('uses the same three words the Products card prints', () => {
    // One vocabulary for both cards: a badge means what the badge beside it means.
    expect(serviceStatusLabel('preview')).toBe('Preview');
    expect(serviceStatusLabel('unavailable')).toBe('Unavailable');
    expect(serviceStatusLabel('available')).toBe('Available');
  });
});

describe('a Service the quote table offers', () => {
  it('is one in stock, with something to bill with', () => {
    expect(isQuotableService(service(), true)).toBe(true);
    // $0.00 is an amount like any other, so a service given away is still quoted.
    expect(isQuotableService(service({ price_cents: 0 }), true)).toBe(true);
    // A measure-charged Service is quoted by picking its Charge, so it is offered beside Each.
    expect(
      isQuotableService(
        service({ unit: 'wh', price_cents: null, charges: [{ ceiling_qty: 4, price_cents: 34000 }] }),
        true
      )
    ).toBe(true);
  });

  it('leaves out one that is withheld, and one with nothing to bill with', () => {
    expect(isQuotableService(service(), false)).toBe(false);
    expect(isQuotableService(service({ price_cents: null }), true)).toBe(false);
    expect(isQuotableService(service({ unit: 'sf', price_cents: null, charges: [] }), true)).toBe(false);
  });
});

describe('the price points a Service Line picks between', () => {
  it('offers one per Charge, each written as its range and its amount', () => {
    // The seller picks the job's price out of the catalog's schedule, so the range names what
    // the amount buys rather than being found by a quantity (ADR-0022).
    const crew = service({
      unit: 'wh',
      price_cents: null,
      charges: [
        { ceiling_qty: 3, price_cents: 20000 },
        { ceiling_qty: 4, price_cents: 34000 },
      ],
    });
    expect(servicePricePoints(crew)).toEqual([
      { ceilingQty: 3, label: 'Up to 3 wh · $200.00', rangeLabel: 'Up to 3 wh', priceCents: 20000 },
      { ceilingQty: 4, label: '3 – 4 wh · $340.00', rangeLabel: '3 – 4 wh', priceCents: 34000 },
    ]);
  });

  it('offers the one Price of an Each Service, which names no ceiling', () => {
    expect(servicePricePoints(service({ price_cents: 25000 }))).toEqual([
      { ceilingQty: null, label: '$250.00/ea', rangeLabel: null, priceCents: 25000 },
    ]);
  });

  it('offers nothing at all for a Service with nothing to bill with', () => {
    expect(servicePricePoints(service({ price_cents: null }))).toEqual([]);
    expect(servicePricePoints(service({ unit: 'sf', price_cents: null, charges: [] }))).toEqual([]);
  });

  it("reads a Line's picked point back by its ceiling, carrying the range it covers", () => {
    const pressureWashing = service({
      unit: 'sf',
      price_cents: null,
      charges: [
        { ceiling_qty: 1000, price_cents: 15000 },
        { ceiling_qty: 1500, price_cents: 28000 },
      ],
    });
    // The range is the words an issued quote keeps, so editing the catalog cannot rewrite it.
    expect(servicePricePoint(pressureWashing, 1500)?.rangeLabel).toBe('1000 – 1500 sf');
    expect(servicePricePoint(pressureWashing, 1000)?.rangeLabel).toBe('Up to 1000 sf');
    // An Each Line holds no range: its amount is per unit, not per range of work.
    expect(servicePricePoint(service({ price_cents: 25000 }), null)?.rangeLabel).toBeNull();
    // A ceiling the Service does not hold names no point at all.
    expect(servicePricePoint(pressureWashing, 900)).toBeNull();
    expect(servicePricePoint(service({ price_cents: 25000 }), 4)).toBeNull();
  });

  it('sums a measure-charged Service up in the picker by the least its Charges ask', () => {
    // The first Charge runs from zero, which makes it the Service's minimum (ADR-0020), and a
    // shorthand of one figure is honest where a whole schedule is not.
    expect(
      servicePickerAmountLabel(
        service({
          unit: 'sf',
          price_cents: null,
          charges: [
            { ceiling_qty: 1000, price_cents: 15000 },
            { ceiling_qty: 1500, price_cents: 28000 },
          ],
        })
      )
    ).toBe('from $150.00');
    // An Each Service needs no shorthand: its one Price says all of it.
    expect(servicePickerAmountLabel(service({ price_cents: 25000 }))).toBe('$250.00/ea');
  });
});

describe("a Service's amount in words", () => {
  it('reads a Price per Each, the measure it is charged in', () => {
    expect(serviceAmountLabel(service({ price_cents: 6000 }))).toBe('$60.00/ea');
    expect(serviceAmountLabel(service({ price_cents: 25000 }))).toBe('$250.00/ea');
  });

  it('accepts $0.00 as an amount, and says so rather than calling it missing', () => {
    expect(serviceAmountLabel(service({ price_cents: 0 }))).toBe('$0.00/ea');
  });

  it('gives a Charge Schedule one line per range, as the card and the sheet read it', () => {
    const pressureWashing = service({
      unit: 'sf',
      price_cents: null,
      charges: [
        { ceiling_qty: 1000, price_cents: 15000 },
        { ceiling_qty: 1500, price_cents: 28000 },
      ],
    });
    expect(serviceAmountLines(pressureWashing)).toEqual([
      'Up to 1000 sf · $150.00',
      '1000 – 1500 sf · $280.00',
    ]);
    // Read as one sentence it is the same ranges in the same order, never a per-foot figure.
    expect(serviceAmountLabel(pressureWashing)).toBe(
      'Up to 1000 sf · $150.00 · 1000 – 1500 sf · $280.00'
    );
  });

  it('gives an Each service one line, its Price per the measure it is charged in', () => {
    expect(serviceAmountLines(service({ price_cents: 6000 }))).toEqual(['$60.00/ea']);
    expect(serviceAmountLines(service({ price_cents: 0 }))).toEqual(['$0.00/ea']);
  });

  it('says there is no price yet where a measure-charged service holds no Charge', () => {
    expect(serviceAmountLines(service({ price_cents: null }))).toEqual(['No price yet']);
    expect(serviceAmountLines(service({ unit: 'wh', price_cents: null, charges: [] }))).toEqual([
      'No price yet',
    ]);
  });

  it('says there is no price yet where nothing bills', () => {
    expect(serviceAmountLabel(service({ price_cents: null }))).toBe('No price yet');
    expect(serviceAmountLabel(service({ unit: 'sf', price_cents: null, charges: [] }))).toBe(
      'No price yet'
    );
  });
});

describe("a Service Line's amount, as the screen and the document write it", () => {
  it('follows an Each Service’s Price with the measure it is per', () => {
    expect(serviceLinePriceText(25_000, 'ea')).toBe('$250.00/ea');
    expect(serviceLinePriceText(0, 'ea')).toBe('$0.00/ea');
  });

  it('states a picked Charge’s amount alone, because it is not a rate', () => {
    // $340.00 covers 3 – 4 wh of work: it is per nothing, and `/wh` would announce an hourly
    // figure nobody quoted (ADR-0022). The range prints beside it.
    expect(serviceLinePriceText(34_000, 'wh')).toBe('$340.00');
    expect(serviceLinePriceText(28_000, 'sf')).toBe('$280.00');
    expect(serviceLinePriceText(15_000, 'lf')).toBe('$150.00');
  });

  it('prints the amount alone where a record names no measure', () => {
    expect(serviceLinePriceText(25_000, null)).toBe('$250.00');
  });
});
