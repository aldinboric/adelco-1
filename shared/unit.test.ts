import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LINE_UNIT,
  formatLineQuantity,
  formatQuantityTotals,
  LINE_UNITS,
  NO_QUANTITY,
  NO_UNIT_CHOICE,
  parseProductUnit,
  parseProductUnitField,
  priceWords,
  PRODUCT_UNIT_CHOICES,
  PRODUCT_UNIT_REFUSAL,
  productUnit,
  SERVICE_ONLY_UNITS,
  unitCellLabel,
  unitChoiceLabel,
  unitChoiceValue,
  UNIT_WORDS,
  unitTotals,
} from './unit.ts';

describe("the Unit of a Product", () => {
  it('is linear feet when the payload carries no Unit at all', () => {
    // Everything recorded before a Product declared a Unit was sold by the foot, so neither
    // the preselected choice nor a field left out of a payload may make one Fixed Price.
    expect(DEFAULT_LINE_UNIT).toBe('lf');
    for (const absent of [undefined, null, '', '   ']) {
      expect(parseProductUnit(absent), `unit ${JSON.stringify(absent)}`).toEqual({
        ok: true,
        unit: 'lf',
      });
    }
  });

  it('reads every Unit a Product can be sold in', () => {
    expect(parseProductUnit('lf')).toEqual({ ok: true, unit: 'lf' });
    // An area is a measure like a length, so a Product sold by the square foot can say so.
    expect(parseProductUnit('sf')).toEqual({ ok: true, unit: 'sf' });
    expect(parseProductUnit('qty')).toEqual({ ok: true, unit: 'qty' });
    // Pounds are a measure like the other two, so a Product sold by weight can say so.
    expect(parseProductUnit('lbs')).toEqual({ ok: true, unit: 'lbs' });
    // A round trip of a form value keeps its surrounding blanks from breaking the save.
    expect(parseProductUnit(' qty ')).toEqual({ ok: true, unit: 'qty' });
    expect(parseProductUnit(' lbs ')).toEqual({ ok: true, unit: 'lbs' });
    expect(parseProductUnit(' sf ')).toEqual({ ok: true, unit: 'sf' });
  });

  it('reads the form’s own value for no Unit at all as Fixed Price', () => {
    // A form carries every choice as a string, so Fixed Price needs one of its own: a payload
    // that simply says nothing is a Product sold by the foot, not a flat amount.
    expect(parseProductUnit(NO_UNIT_CHOICE)).toEqual({ ok: true, unit: null });
  });

  it('refuses a Unit the app does not sell in, in the words the form has to show', () => {
    // The symbol is `lf`, so `ft` is no more a Unit here than the words it abbreviates.
    for (const bad of ['feet', 'ft', 'PCS', 'linear-feet', 'linear_feet', 'fixed', 3, {}]) {
      expect(parseProductUnit(bad), `unit ${JSON.stringify(bad)}`).toEqual({
        ok: false,
        error: PRODUCT_UNIT_REFUSAL,
      });
    }
    expect(PRODUCT_UNIT_REFUSAL).toBe(
      'The product unit must be Linear feet, Square feet, Pieces, Pounds, or none at all.'
    );
  });

  it('offers the absence of a Unit as a choice of its own, so it reads as a decision', () => {
    expect(PRODUCT_UNIT_CHOICES).toEqual([...LINE_UNITS, null]);
    expect(unitChoiceLabel(null)).toBe('No unit - fixed price');
    // A choice spells the measure out in full; a row that states it uses the symbol.
    expect(unitChoiceLabel('lf')).toBe('Linear feet');
    // A form carries the choice as a string; the catalog echoes a Fixed Price Product as null.
    expect(unitChoiceValue(null)).toBe(NO_UNIT_CHOICE);
    expect(unitChoiceValue('qty')).toBe('qty');
  });

  it('offers pounds beside the other measures, so a Product sold by weight can be declared', () => {
    expect(PRODUCT_UNIT_CHOICES).toContain('lbs');
    expect(unitChoiceLabel('lbs')).toBe('Pounds');
  });

  it('offers an area beside the length, so a Product sold by the square foot can be declared', () => {
    expect(PRODUCT_UNIT_CHOICES).toContain('sf');
    expect(unitChoiceLabel('sf')).toBe('Square feet');
    // It is read per square foot wherever a figure is stated, the way footage is per foot.
    expect(priceWords('sf')).toEqual({ label: 'Price per sf', suffix: '/sf' });
  });

  it('spells the measure out on a row, and says Fixed Price where there is none', () => {
    // The catalog table states the Unit as a fact, so it stands in the control's spelled-out
    // words rather than in the symbol a figure reads in.
    expect(unitCellLabel('lf')).toBe('Linear feet');
    expect(unitCellLabel('sf')).toBe('Square feet');
    expect(unitCellLabel('qty')).toBe('Pieces');
    expect(unitCellLabel('lbs')).toBe('Pounds');
    expect(unitCellLabel(null)).toBe('Fixed Price');
  });
});

describe('the Unit field a payload carries', () => {
  it('reads the null the catalog echoes back as Fixed Price, and an absent field as the foot', () => {
    // A Fixed Price Product comes back from a read with no Unit at all, and a client that sends
    // that very body back is choosing Fixed Price again — not a Product that never said so.
    expect(parseProductUnitField({ unit: null })).toEqual({ ok: true, unit: null });
    // The field being absent is the other fact: no Unit was sent, so the foot stands, which is
    // what every Product recorded before a Unit could be declared sells in (ADR-0011).
    expect(parseProductUnitField({ name: 'Downpipes' })).toEqual({ ok: true, unit: 'lf' });
  });

  it('lets every other value say what it says, the way the value parser reads it', () => {
    // The choice that names no measure is Fixed Price on the wire, and a measure is a measure.
    expect(parseProductUnitField({ unit: NO_UNIT_CHOICE })).toEqual({ ok: true, unit: null });
    expect(parseProductUnitField({ unit: 'qty' })).toEqual({ ok: true, unit: 'qty' });
    expect(parseProductUnitField({ unit: ' lbs ' })).toEqual({ ok: true, unit: 'lbs' });
    // An empty form field says nothing, and a field sent as undefined names no measure either.
    expect(parseProductUnitField({ unit: '' })).toEqual({ ok: true, unit: 'lf' });
    expect(parseProductUnitField({ unit: undefined })).toEqual({ ok: true, unit: 'lf' });
    // And a measure the app does not sell in is refused, rather than guessed at.
    expect(parseProductUnitField({ unit: 'inches' })).toEqual({
      ok: false,
      error: PRODUCT_UNIT_REFUSAL,
    });
  });

  it('asks the body itself whether it carries the field, since a form body has no prototype', () => {
    // A multipart request's body is built with no prototype (multer's `Object.create(null)`), so
    // `body.hasOwnProperty` does not exist there: asking the field is the only way to know.
    const nullPrototype = Object.assign(Object.create(null), {
      name: 'Site Visit',
      unit: null,
    });
    expect(parseProductUnitField(nullPrototype)).toEqual({ ok: true, unit: null });

    const noField = Object.assign(Object.create(null), { name: 'Downpipes' });
    expect(parseProductUnitField(noField)).toEqual({ ok: true, unit: 'lf' });
  });
});

describe('the Unit a Line bills in', () => {
  it("is its Product's, so no Line may choose another (ADR-0011)", () => {
    expect(productUnit({ unit: 'lf' })).toBe('lf');
    expect(productUnit({ unit: 'qty' })).toBe('qty');
  });

  it('is nothing at all for a Product that declares no Unit: it is Fixed Price', () => {
    expect(productUnit({ unit: null })).toBeNull();
  });

  it('is linear feet for a Product recorded before one could declare a Unit', () => {
    // The backfill leaves every Product that predates the choice on the foot, so a record
    // with no Unit field on it is one of those, not one that chose Fixed Price.
    for (const product of [null, undefined, {}, { unit: undefined }]) {
      expect(productUnit(product), `product ${JSON.stringify(product)}`).toBe('lf');
    }
  });

  it('says what one of them is called in a Price, so nothing has to slice a suffix', () => {
    expect(priceWords('lf')).toEqual({ label: 'Price per lf', suffix: '/lf' });
    expect(priceWords('qty')).toEqual({ label: 'Price per pc', suffix: '/pc' });
    expect(priceWords('lbs')).toEqual({ label: 'Price per lb', suffix: '/lb' });
    // A flat amount is not per anything, so it is called simply a Price.
    expect(priceWords(null)).toEqual({ label: 'Price', suffix: '' });
  });
});

describe('a quantity read in its Unit', () => {
  it('speaks in feet or in pieces, never both', () => {
    expect(formatLineQuantity(12.5, 'lf')).toBe('12.5 lf');
    expect(formatLineQuantity(3, 'qty')).toBe('3 pcs');
  });

  it('reads an area in square feet, decimals and all', () => {
    // An area is measured like a length, so a half-typed figure is a sale rather than an error.
    expect(formatLineQuantity(40, 'sf')).toBe('40 sf');
    expect(formatLineQuantity(12.5, 'sf')).toBe('12.5 sf');
    expect(formatLineQuantity(1, 'sf')).toBe('1 sf');
  });

  it('reads a weight in pounds, decimals and all', () => {
    expect(formatLineQuantity(12.5, 'lbs')).toBe('12.5 lbs');
    expect(formatLineQuantity(1_200.25, 'lbs')).toBe('1,200.25 lbs');
  });

  it('writes one of a measure in the singular, so a single pound is never 1 lbs', () => {
    expect(formatLineQuantity(1, 'qty')).toBe('1 pc');
    expect(formatLineQuantity(1, 'lbs')).toBe('1 lb');
    // Footage carries one form either way: one linear foot is still written lf.
    expect(formatLineQuantity(1, 'lf')).toBe('1 lf');
    // Only an exact one is singular; a pound and a half reads in the plural.
    expect(formatLineQuantity(1.5, 'lbs')).toBe('1.5 lbs');
  });

  it('keeps the two decimals a quote prints, and no more', () => {
    expect(formatLineQuantity(12.3456, 'lf')).toBe('12.35 lf');
    expect(formatLineQuantity(1_200, 'qty')).toBe('1,200 pcs');
  });

  it('is a dash for a Fixed Price Line, which has no quantity and no measure', () => {
    expect(formatLineQuantity(null, null)).toBe(NO_QUANTITY);
    // Neither half can state one alone: a measure with nothing to read, or the reverse.
    expect(formatLineQuantity(4, null)).toBe(NO_QUANTITY);
    expect(formatLineQuantity(null, 'lf')).toBe(NO_QUANTITY);
  });

  it('carries the words each Unit is written in, in one place', () => {
    // One entry per measure the app sells in — a Product's, then the two only a Service
    // declares — so a measure cannot be added without saying how it reads.
    expect([...LINE_UNITS, ...SERVICE_ONLY_UNITS]).toEqual(Object.keys(UNIT_WORDS));
    // Footage keeps one form: linear feet are plural in the name itself.
    expect(UNIT_WORDS.lf).toMatchObject({
      choice: 'Linear feet',
      symbol: 'lf',
      quantitySuffixes: { one: 'lf', other: 'lf' },
      quantityEntryLabel: 'lf',
      whole: false,
    });
    // An area keeps one form as footage does: square feet are plural in the name itself.
    expect(UNIT_WORDS.sf).toMatchObject({
      choice: 'Square feet',
      symbol: 'sf',
      quantitySuffixes: { one: 'sf', other: 'sf' },
      quantityEntryLabel: 'sf',
      quantityLabel: 'square feet',
      whole: false,
    });
    expect(UNIT_WORDS.qty).toMatchObject({
      choice: 'Pieces',
      symbol: 'pc',
      quantitySuffixes: { one: 'pc', other: 'pcs' },
      quantityEntryLabel: 'pc(s)',
      whole: true,
    });
    // A pound is weighed rather than counted, so its quantity takes decimals like footage.
    expect(UNIT_WORDS.lbs).toMatchObject({
      choice: 'Pounds',
      quantitySuffixes: { one: 'lb', other: 'lbs' },
      quantityEntryLabel: 'lb(s)',
      symbol: 'lb',
      quantityLabel: 'a weight in pounds',
      whole: false,
    });
    // Each counts pieces of work, so its quantity is a whole number like a piece count's...
    expect(UNIT_WORDS.ea).toMatchObject({
      choice: 'Each',
      symbol: 'ea',
      quantitySuffixes: { one: 'ea', other: 'ea' },
      quantityEntryLabel: 'ea',
      whole: true,
    });
    // ...and a worker-hour is time, measured rather than counted, so half of one is honest.
    expect(UNIT_WORDS.wh).toMatchObject({
      choice: 'Worker-hour',
      symbol: 'wh',
      quantitySuffixes: { one: 'wh', other: 'wh' },
      quantityEntryLabel: 'wh',
      quantityLabel: 'worker-hours',
      whole: false,
    });
  });

  it('leaves the Products vocabulary exactly as it was', () => {
    // Each and the Worker-hour join the vocabulary as Service measures only (ADR-0019): a
    // Product's choices, its refusal and the measures it may declare do not widen.
    expect(LINE_UNITS).toEqual(['lf', 'sf', 'qty', 'lbs']);
    expect(PRODUCT_UNIT_CHOICES).toEqual(['lf', 'sf', 'qty', 'lbs', null]);
    expect(PRODUCT_UNIT_REFUSAL).toBe(
      'The product unit must be Linear feet, Square feet, Pieces, Pounds, or none at all.'
    );
  });
});

describe('the quote footer totals', () => {
  it('adds each Unit up on its own, because feet and pieces are not one sum', () => {
    expect(
      unitTotals([
        { quantity: 12, unit: 'lf' },
        { quantity: 2.5, unit: 'lf' },
        { quantity: 3, unit: 'qty' },
      ])
    ).toEqual([
      { unit: 'lf', quantity: 14.5 },
      { unit: 'qty', quantity: 3 },
    ]);
  });

  it('shows only the Units the Lines bill in', () => {
    const feetOnly = [{ quantity: 12, unit: 'lf' as const }];
    const piecesOnly = [{ quantity: 3, unit: 'qty' as const }];
    expect(formatQuantityTotals(feetOnly)).toBe('12 lf');
    expect(formatQuantityTotals(piecesOnly)).toBe('3 pcs');
    expect(formatQuantityTotals([])).toBe('');
  });

  it('prints both totals side by side, never added together', () => {
    expect(
      formatQuantityTotals([
        { quantity: 12, unit: 'lf' },
        { quantity: 3, unit: 'qty' },
        { quantity: 2.5, unit: 'lf' },
      ])
    ).toBe('14.5 lf · 3 pcs');
  });

  it('counts Each beside the measures its products state, last of them all', () => {
    // A wall washed twice is 2 ea, and the fascia beside it is still 120 lf.
    expect(
      unitTotals([
        { quantity: 120, unit: 'lf' },
        { quantity: 2, unit: 'ea' },
      ])
    ).toEqual([
      { unit: 'lf', quantity: 120 },
      { unit: 'ea', quantity: 2 },
    ]);
    expect(
      formatQuantityTotals([
        { quantity: 2, unit: 'ea' },
        { quantity: 12, unit: 'lf' },
      ])
    ).toBe('12 lf · 2 ea');
  });

  it('leaves the workers out, because a crew is not a measure of the job', () => {
    // A Labor Line's quantity is the number of workers who take it (ADR-0021), and the bar
    // counts what was sold, not who sold it.
    expect(unitTotals([{ quantity: 2, unit: 'wh' }, { quantity: 2, unit: 'ea' }])).toEqual([
      { unit: 'ea', quantity: 2 },
    ]);
  });

  it('reports an area as a figure of its own, never added to the footage beside it', () => {
    // Fourteen and a half linear feet is not fourteen and a half square feet, whatever the
    // number reads like: the footer states each measure on its own (ADR-0011).
    expect(
      formatQuantityTotals([
        { quantity: 12, unit: 'lf' },
        { quantity: 2.5, unit: 'lf' },
        { quantity: 40.5, unit: 'sf' },
      ])
    ).toBe('14.5 lf · 40.5 sf');
    expect(
      unitTotals([
        { quantity: 12, unit: 'lf' },
        { quantity: 40, unit: 'sf' },
        { quantity: 1, unit: 'sf' },
      ])
    ).toEqual([
      { unit: 'lf', quantity: 12 },
      { unit: 'sf', quantity: 41 },
    ]);
  });

  it('reports pounds as a figure of their own, never summed with feet or pieces', () => {
    // A load sold by weight has nothing to add to a length or a count: the footer states the
    // three figures side by side (ADR-0011).
    expect(
      unitTotals([
        { quantity: 12, unit: 'lf' },
        { quantity: 2.5, unit: 'lf' },
        { quantity: 3, unit: 'qty' },
        { quantity: 12.5, unit: 'lbs' },
      ])
    ).toEqual([
      { unit: 'lf', quantity: 14.5 },
      { unit: 'qty', quantity: 3 },
      { unit: 'lbs', quantity: 12.5 },
    ]);
    expect(
      formatQuantityTotals([
        { quantity: 12, unit: 'lf' },
        { quantity: 2.5, unit: 'lf' },
        { quantity: 3, unit: 'qty' },
        { quantity: 12.5, unit: 'lbs' },
      ])
    ).toBe('14.5 lf · 3 pcs · 12.5 lbs');
  });

  it('counts a quantity that is not a number as nothing, not as a broken total', () => {
    expect(
      unitTotals([
        { quantity: Number.NaN, unit: 'lf' },
        { quantity: -4, unit: 'lf' },
        { quantity: 6, unit: 'lf' },
      ])
    ).toEqual([{ unit: 'lf', quantity: 6 }]);
  });

  it('leaves a Fixed Price Line out, since there is no measure to file it under', () => {
    expect(
      formatQuantityTotals([
        { quantity: 12, unit: 'lf' },
        { quantity: null, unit: null },
        { quantity: 3, unit: 'qty' },
      ])
    ).toBe('12 lf · 3 pcs');
    // A quote of Fixed Price Lines alone has no unit total at all, and still counts its items.
    expect(formatQuantityTotals([{ quantity: null, unit: null }])).toBe('');
  });
});
