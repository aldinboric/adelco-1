import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LINE_UNIT,
  formatLineQuantity,
  formatQuantityTotals,
  LINE_UNITS,
  parseProductUnit,
  productUnit,
  UNIT_WORDS,
  unitTotals,
} from './unit.ts';

describe("the Unit of a Product", () => {
  it('is linear feet when the payload carries no Unit at all', () => {
    // Everything recorded before a Product declared a Unit was sold by the foot, so the
    // preselected choice and an absent one are the same thing.
    expect(DEFAULT_LINE_UNIT).toBe('lf');
    for (const absent of [undefined, null, '', '   ']) {
      expect(parseProductUnit(absent), `unit ${JSON.stringify(absent)}`).toBe('lf');
    }
  });

  it('reads the two Units a Product can be sold in', () => {
    expect(parseProductUnit('lf')).toBe('lf');
    expect(parseProductUnit('qty')).toBe('qty');
    // A round trip of a form value keeps its surrounding blanks from breaking the save.
    expect(parseProductUnit(' qty ')).toBe('qty');
  });

  it('reports a Unit the app does not sell in, rather than guessing one', () => {
    for (const bad of ['feet', 'PCS', 'linear-feet', 'linear_feet', 3, {}]) {
      expect(parseProductUnit(bad), `unit ${JSON.stringify(bad)}`).toBeNull();
    }
  });
});

describe('the Unit a Line bills in', () => {
  it("is its Product's, so no Line may choose another (ADR-0011)", () => {
    expect(productUnit({ unit: 'lf' })).toBe('lf');
    expect(productUnit({ unit: 'qty' })).toBe('qty');
  });

  it('is linear feet for a Product that records none, the way the backfill leaves them', () => {
    for (const product of [null, undefined, {}, { unit: null }]) {
      expect(productUnit(product), `product ${JSON.stringify(product)}`).toBe('lf');
    }
  });

  it('says what one of them is called in a Price, so nothing has to slice a suffix', () => {
    expect(UNIT_WORDS.lf.perUnit).toBe('lf');
    expect(UNIT_WORDS.qty.perUnit).toBe('pc');
  });
});

describe('a quantity read in its Unit', () => {
  it('speaks in feet or in pieces, never both', () => {
    expect(formatLineQuantity(12.5, 'lf')).toBe('12.5 lf');
    expect(formatLineQuantity(3, 'qty')).toBe('3 pcs');
  });

  it('keeps the two decimals a quote prints, and no more', () => {
    expect(formatLineQuantity(12.3456, 'lf')).toBe('12.35 lf');
    expect(formatLineQuantity(1_200, 'qty')).toBe('1,200 pcs');
  });

  it('carries the words each Unit is written in, in one place', () => {
    // One entry per Unit, so a third Unit could not be added without saying how it reads.
    expect(LINE_UNITS).toEqual(Object.keys(UNIT_WORDS));
    expect(UNIT_WORDS.lf).toMatchObject({ choice: 'Linear ft', perUnit: 'lf', whole: false });
    expect(UNIT_WORDS.qty).toMatchObject({ choice: 'Pieces', perUnit: 'pc', whole: true });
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

  it('counts a quantity that is not a number as nothing, not as a broken total', () => {
    expect(
      unitTotals([
        { quantity: Number.NaN, unit: 'lf' },
        { quantity: -4, unit: 'lf' },
        { quantity: 6, unit: 'lf' },
      ])
    ).toEqual([{ unit: 'lf', quantity: 6 }]);
  });
});
