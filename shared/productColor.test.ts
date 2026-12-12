import { describe, expect, it } from 'vitest';
import {
  colorStatusLabel,
  colorUsageLabel,
  noAvailableColorsReason,
  offeredColors,
  offersNoAvailableColors,
  productColorsLabel,
  quotableColors,
} from './productColor.ts';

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

describe('quotableColors', () => {
  const stocked = [
    { id: 1, name: 'White', is_available: 1 },
    { id: 2, name: 'Charcoal', is_available: 0 },
    { id: 3, name: 'Bronze', is_available: 1 },
  ];

  it('is the offer, less the Colors that are Unavailable', () => {
    expect(quotableColors({ all_colors: 1, color_ids: [] }, stocked).map((c) => c.id)).toEqual([1, 3]);
    expect(quotableColors({ all_colors: 0, color_ids: [1, 2] }, stocked).map((c) => c.id)).toEqual([1]);
  });

  it('is empty when every Color offered is Unavailable, though colors are still offered', () => {
    expect(offeredColors({ all_colors: 0, color_ids: [2] }, stocked).map((c) => c.id)).toEqual([2]);
    expect(quotableColors({ all_colors: 0, color_ids: [2] }, stocked)).toEqual([]);
  });
});

describe('offersNoAvailableColors', () => {
  const stocked = [
    { id: 1, name: 'White', is_available: 1 },
    { id: 2, name: 'Charcoal', is_available: 0 },
  ];

  it('is true only when Colors are offered and every one of them is withheld', () => {
    expect(offersNoAvailableColors({ all_colors: 0, color_ids: [2] }, stocked)).toBe(true);
    expect(offersNoAvailableColors({ all_colors: 1, color_ids: [] }, stocked)).toBe(false);
    expect(offersNoAvailableColors({ all_colors: 0, color_ids: [1] }, stocked)).toBe(false);
  });

  it('is false for a Product that offers no Colors at all, whose Lines still sell', () => {
    expect(offersNoAvailableColors({ all_colors: 0, color_ids: [] }, stocked)).toBe(false);
  });
});

describe('noAvailableColorsReason', () => {
  it('names the Product once, and says it cannot be quoted right now', () => {
    expect(noAvailableColorsReason('Fascia')).toBe(
      'Product "Fascia" offers no available colors, so it cannot be quoted right now.'
    );
  });
});

describe('colorStatusLabel', () => {
  it('names the two states a Color can show, one word each', () => {
    expect(colorStatusLabel(true)).toBe('Available');
    expect(colorStatusLabel(false)).toBe('Unavailable');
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

describe('colorUsageLabel', () => {
  it('counts the Products that offer the Color, one taking the singular', () => {
    expect(colorUsageLabel(0)).toBe('Used by 0 products');
    expect(colorUsageLabel(1)).toBe('Used by 1 product');
    expect(colorUsageLabel(12)).toBe('Used by 12 products');
  });
});
