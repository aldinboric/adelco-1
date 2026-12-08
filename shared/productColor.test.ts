import { describe, expect, it } from 'vitest';
import { offersColor, offeredColors, productColorsLabel } from './productColor.ts';

const colors = [
  { id: 1, name: 'White' },
  { id: 2, name: 'Charcoal' },
  { id: 3, name: 'Bronze' },
];

describe('offeredColors', () => {
  it('offers the whole catalog when the Product offers all colors', () => {
    expect(offeredColors({ all_colors: 1, color_ids: [2] }, colors).map((c) => c.id)).toEqual([1, 2, 3]);
  });

  it('offers only the Colors chosen for it', () => {
    expect(offeredColors({ all_colors: 0, color_ids: [3, 1] }, colors).map((c) => c.id)).toEqual([1, 3]);
  });

  it('offers nothing when it was given none', () => {
    expect(offeredColors({ all_colors: 0, color_ids: [] }, colors)).toEqual([]);
  });

  it('ignores a Color the catalog no longer holds', () => {
    expect(offeredColors({ all_colors: 0, color_ids: [2, 99] }, colors).map((c) => c.id)).toEqual([2]);
  });
});

describe('offersColor', () => {
  it('answers for the flag and for the chosen list', () => {
    expect(offersColor({ all_colors: 1, color_ids: [] }, 3)).toBe(true);
    expect(offersColor({ all_colors: 0, color_ids: [3] }, 3)).toBe(true);
    expect(offersColor({ all_colors: 0, color_ids: [3] }, 1)).toBe(false);
    expect(offersColor({ all_colors: 0, color_ids: [] }, 1)).toBe(false);
  });
});

describe('productColorsLabel', () => {
  it('names the whole catalog, no colors, one color and several', () => {
    expect(productColorsLabel({ all_colors: 1, color_ids: [] })).toBe('All colors');
    expect(productColorsLabel({ all_colors: 0, color_ids: [] })).toBe('No colors');
    expect(productColorsLabel({ all_colors: 0, color_ids: [1] })).toBe('1 color');
    expect(productColorsLabel({ all_colors: 0, color_ids: [1, 2, 3] })).toBe('3 colors');
  });
});
