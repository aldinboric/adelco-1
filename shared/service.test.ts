import { describe, expect, it } from 'vitest';
import {
  eachOnlyRefusal,
  isQuotableEachService,
  isServicePreview,
  parseServiceType,
  parseServiceUnit,
  serviceAmountLabel,
  serviceAmountLines,
  serviceLinePriceText,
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
  it('is one charged in Each by a Price, in stock and not a Preview', () => {
    expect(isQuotableEachService(service(), true)).toBe(true);
    // $0.00 is an amount like any other, so a service given away is still quoted.
    expect(isQuotableEachService(service({ price_cents: 0 }), true)).toBe(true);
  });

  it('leaves out one that is withheld, and one with nothing to bill with', () => {
    expect(isQuotableEachService(service(), false)).toBe(false);
    expect(isQuotableEachService(service({ price_cents: null }), true)).toBe(false);
  });

  it('leaves out one charged by a measure until a Charge can be picked', () => {
    // A foot, a square foot or a Worker-hour is priced by the Charge the seller picks, and the
    // Price column that picks one arrives with its own ticket.
    const charged = service({
      unit: 'sf',
      price_cents: null,
      charges: [{ ceiling_qty: 1000, price_cents: 15000 }],
    });
    expect(isQuotableEachService(charged, true)).toBe(false);
  });

  it('says why a Service charged by a measure cannot be quoted yet, naming it', () => {
    expect(eachOnlyRefusal('Power Wash')).toBe(
      'Service "Power Wash" is charged by a measure, and this build quotes a Service charged in Each only.'
    );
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

describe("a Service Line's Price, as the screen and the document write it", () => {
  it('follows the amount with the measure the Service charges by', () => {
    expect(serviceLinePriceText(25_000, 'ea')).toBe('$250.00/ea');
    expect(serviceLinePriceText(34_000, 'wh')).toBe('$340.00/wh');
    expect(serviceLinePriceText(0, 'ea')).toBe('$0.00/ea');
  });

  it('prints the amount alone where a record names no measure', () => {
    // A Service is never Fixed Price, so the measure is always there; a row read from an older
    // record without one still states its money rather than trailing a slash into nothing.
    expect(serviceLinePriceText(25_000, null)).toBe('$250.00');
  });
});
