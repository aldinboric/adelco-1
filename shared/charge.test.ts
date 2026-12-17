import { describe, expect, it } from 'vitest';
import {
  chargeAtCeiling,
  chargeRangeLabel,
  chargeRanges,
  chargeScheduleLines,
  parseChargeSchedule,
} from './charge.ts';

/** The pressure washing schedule the spec states: a thousand square feet, then fifteen hundred. */
const pressureWashing = [
  { ceiling_qty: 1000, price_cents: 15000 },
  { ceiling_qty: 1500, price_cents: 28000 },
];

describe('the ranges a Charge Schedule draws', () => {
  it('runs the first Charge from zero, and each following one from the last ceiling', () => {
    // Only the ceiling is held (ADR-0020): the floor is the row before it, and zero for the first.
    expect(chargeRanges(pressureWashing)).toEqual([
      { floor_qty: 0, ceiling_qty: 1000, price_cents: 15000 },
      { floor_qty: 1000, ceiling_qty: 1500, price_cents: 28000 },
    ]);
  });

  it('reads the first as everything up to its ceiling, and the rest as the range they cover', () => {
    const [first, second] = chargeRanges(pressureWashing);
    expect(chargeRangeLabel(first, 'sf')).toBe('Up to 1000 sf');
    expect(chargeRangeLabel(second, 'sf')).toBe('1000 – 1500 sf');
  });

  it("says a Labor service's ceiling in hours, the measure it is charged in", () => {
    const [first] = chargeRanges([{ ceiling_qty: 2, price_cents: 20000 }]);
    expect(chargeRangeLabel(first, 'wh')).toBe('Up to 2 wh');
    expect(chargeRangeLabel({ floor_qty: 2, ceiling_qty: 4 }, 'wh')).toBe('2 – 4 wh');
  });

  it('keeps a measured ceiling at the decimals it was typed with, and no more', () => {
    const [first] = chargeRanges([{ ceiling_qty: 12.5, price_cents: 9000 }]);
    expect(chargeRangeLabel(first, 'lf')).toBe('Up to 12.5 lf');
  });

  it('closes on the last Charge rather than opening the top with an "and up"', () => {
    // Work past the last ceiling has no amount at all (ADR-0020), so nothing may read as unbounded.
    const lines = chargeScheduleLines(pressureWashing, 'sf');
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line.toLowerCase()).not.toContain('and up');
  });
});

describe('the Charge a Service Line names', () => {
  it('finds a Charge by its ceiling, which is what a Line picks it by', () => {
    // A ceiling is unique within a Service already (ADR-0020), and it is what survives a copy
    // when the schedule's row ids do not (ADR-0022).
    expect(chargeAtCeiling(pressureWashing, 1500)).toEqual({
      floor_qty: 1000,
      ceiling_qty: 1500,
      price_cents: 28000,
    });
  });

  it('finds nothing while no Charge is picked, or no Charge of this Service has that ceiling', () => {
    expect(chargeAtCeiling(pressureWashing, null)).toBeNull();
    expect(chargeAtCeiling(pressureWashing, 900)).toBeNull();
    expect(chargeAtCeiling([], 1000)).toBeNull();
  });
});

describe('a Charge Schedule in words', () => {
  it('gives each range its own line, with the amount that covers it', () => {
    expect(chargeScheduleLines(pressureWashing, 'sf')).toEqual([
      'Up to 1000 sf · $150.00',
      '1000 – 1500 sf · $280.00',
    ]);
  });

  it('reads a Labor service per worker, as the Worker-hour it is charged in', () => {
    expect(chargeScheduleLines([{ ceiling_qty: 2, price_cents: 20000 }], 'wh')).toEqual([
      'Up to 2 wh · $200.00',
    ]);
  });

  it('says nothing at all for a schedule with no Charge in it', () => {
    expect(chargeScheduleLines([], 'sf')).toEqual([]);
  });
});

describe('the rules a Charge Schedule must keep', () => {
  const refused = (raw: unknown): string => {
    const parsed = parseChargeSchedule(raw);
    if (parsed.ok) throw new Error('the schedule was accepted');
    return parsed.error;
  };

  it('reads the Charges the panel submits, in the order it states them', () => {
    expect(parseChargeSchedule(pressureWashing)).toEqual({
      ok: true,
      charges: pressureWashing,
    });
    // A multipart form carries an array as JSON, so the string is read the same way.
    expect(parseChargeSchedule(JSON.stringify(pressureWashing))).toEqual({
      ok: true,
      charges: pressureWashing,
    });
  });

  it('reads a ceiling typed as text, and rounds nothing away from it', () => {
    const parsed = parseChargeSchedule([{ ceiling_qty: '12.5', price_cents: '9000' }]);
    expect(parsed).toEqual({ ok: true, charges: [{ ceiling_qty: 12.5, price_cents: 9000 }] });
  });

  it('holds no Charge when it is given nothing: emptiness is the Preview question', () => {
    for (const raw of [undefined, null, '']) {
      expect(parseChargeSchedule(raw)).toEqual({ ok: true, charges: [] });
    }
  });

  it('refuses a Charge with no ceiling', () => {
    expect(refused([{ price_cents: 15000 }])).toBe('Charge #1 needs a ceiling, such as 1000.');
    expect(refused([...pressureWashing, { ceiling_qty: '', price_cents: 40000 }])).toBe(
      'Charge #3 needs a ceiling, such as 1000.'
    );
  });

  it('refuses a ceiling at or below zero, which covers no work at all', () => {
    expect(refused([{ ceiling_qty: 0, price_cents: 15000 }])).toBe(
      'Charge #1 needs a ceiling above zero, such as 1000.'
    );
    expect(refused([{ ceiling_qty: -50, price_cents: 15000 }])).toBe(
      'Charge #1 needs a ceiling above zero, such as 1000.'
    );
  });

  it('refuses a ceiling that does not rise above the charge before it', () => {
    // Ranges touch: a ceiling below its predecessor's would make the schedule read backwards.
    expect(refused([{ ceiling_qty: 1500, price_cents: 15000 }, { ceiling_qty: 1400, price_cents: 28000 }])).toBe(
      'Each ceiling must rise above the one before it: charge #2 states 1400 after 1500.'
    );
  });

  it('refuses two Charges that share a ceiling', () => {
    expect(refused(pressureWashing.slice(0, 1).concat([{ ceiling_qty: 1000, price_cents: 28000 }]))).toBe(
      'Two charges cannot share a ceiling: charge #2 repeats 1000.'
    );
  });

  it('refuses a Charge with no amount, or a negative one', () => {
    for (const price of [undefined, '', '-1', 'nonsense']) {
      expect(refused([{ ceiling_qty: 1000, price_cents: price }]), JSON.stringify(price)).toBe(
        'Charge #1 needs an amount of zero or more, such as 150.00.'
      );
    }
  });

  it('accepts $0.00 as an amount, and stores it as zero', () => {
    expect(parseChargeSchedule([{ ceiling_qty: 1000, price_cents: 0 }])).toEqual({
      ok: true,
      charges: [{ ceiling_qty: 1000, price_cents: 0 }],
    });
  });

  it('refuses a schedule that is not a list of charges at all', () => {
    expect(refused('{ not json')).toBe('charges must be a valid JSON array.');
    expect(refused({ ceiling_qty: 1000 })).toBe('charges must be an array.');
  });
});
