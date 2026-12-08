import { describe, expect, it } from 'vitest';
import { reorderByIds } from './reorder.ts';

const items = [{ id: 1 }, { id: 2 }, { id: 3 }];

describe('the order a drop leaves behind', () => {
  it('follows the ids the server saved', () => {
    expect(reorderByIds(items, [3, 1, 2]).map((i) => i.id)).toEqual([3, 1, 2]);
  });

  it('keeps a row the saved order does not name, rather than dropping it', () => {
    expect(reorderByIds(items, [3]).map((i) => i.id)).toEqual([3, 1, 2]);
  });

  it('leaves the list it was given untouched', () => {
    const before = items.map((i) => i.id);
    reorderByIds(items, [3, 2, 1]);
    expect(items.map((i) => i.id)).toEqual(before);
  });
});
