import { describe, expect, it } from 'vitest';
import { issuedQuoteLines } from './issuedQuoteLines.ts';

/** An archived row, as far as its place in the tree matters. */
interface Row {
  id: number;
  parent_item_id: number | null;
  product_name: string;
}

function row(id: number, parentItemId: number | null, productName = `Row ${id}`): Row {
  return { id, parent_item_id: parentItemId, product_name: productName };
}

describe('an Issued Quote read back as a tree', () => {
  it('keeps each Component beneath the Product that carried it, in the order built', () => {
    const lines = issuedQuoteLines([
      row(1, null, 'Fascia'),
      row(2, 1, 'Brackets'),
      row(3, 1, 'Straps'),
      row(4, null, 'Downpipes'),
      row(5, 4, 'Elbows'),
    ]);

    expect(lines.map((line) => line.item.product_name)).toEqual(['Fascia', 'Downpipes']);
    expect(lines[0].components.map((component) => component.product_name)).toEqual([
      'Brackets',
      'Straps',
    ]);
    expect(lines[1].components.map((component) => component.product_name)).toEqual(['Elbows']);
  });

  it('leaves a Product with no Components with an empty list, not an absent one', () => {
    expect(issuedQuoteLines([row(1, null)])).toEqual([{ item: row(1, null), components: [] }]);
  });

  it('keeps a Component whose Product Line is missing rather than dropping it', () => {
    const orphan = row(7, 99, 'Loose Bracket');

    const lines = issuedQuoteLines([row(1, null, 'Fascia'), orphan]);

    expect(lines.map((line) => line.item.product_name)).toEqual(['Fascia', 'Loose Bracket']);
    expect(lines[1].components).toEqual([]);
  });

  it('reads an archive with nothing in it as nothing', () => {
    expect(issuedQuoteLines([])).toEqual([]);
  });
});
