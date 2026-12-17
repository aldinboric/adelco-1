import { describe, expect, it } from 'vitest';
import {
  componentRowProblem,
  componentRowReason,
  repeatedComponentMessage,
  repeatedComponentRowIndex,
  withComponentMaterialType,
  type ComponentVariant,
} from './quoteComponents.ts';

describe('two Component rows naming the same part', () => {
  const brackets: ComponentVariant = {
    productId: 7,
    materialType: 'Steel',
    sizeId: 11,
    colorId: 2,
  };

  it('are allowed while their Material Type, Size or Color differs', () => {
    const variants: ComponentVariant[] = [
      brackets,
      { ...brackets, materialType: 'Aluminum' },
      { ...brackets, sizeId: 12 },
      { ...brackets, colorId: 3 },
    ];

    expect(repeatedComponentRowIndex(variants)).toBeNull();
  });

  it('are refused when nothing at all differs, so the same part is never billed twice', () => {
    expect(repeatedComponentRowIndex([brackets, { ...brackets }])).toBe(1);
  });

  it('are told apart by their Product, so two different parts never collide', () => {
    expect(repeatedComponentRowIndex([brackets, { ...brackets, productId: 8 }])).toBeNull();
  });

  it('read the Material Type trimmed, so a stray space is not a new variant', () => {
    expect(repeatedComponentRowIndex([brackets, { ...brackets, materialType: 'Steel ' }])).toBe(1);
  });

  it('say nothing while a row is still incomplete, since it has no variant yet', () => {
    expect(
      repeatedComponentRowIndex([
        { ...brackets, colorId: null },
        { ...brackets, colorId: null },
      ])
    ).toBeNull();
  });

  // A part whose own Product offers no Color is complete without one (ADR-0009), so nothing
  // is missing from these rows: their Color reads as the absence it is, not as a choice.
  const colourless: ComponentVariant = {
    productId: 9,
    materialType: 'Steel',
    sizeId: null,
    colorId: null,
    colorRequired: false,
  };

  it('are refused when nothing at all differs, colourless or not', () => {
    expect(repeatedComponentRowIndex([colourless, { ...colourless }])).toBe(1);
  });

  it('are told apart by their Material Type or Size, as any other pair is', () => {
    expect(
      repeatedComponentRowIndex([colourless, { ...colourless, materialType: 'Aluminum' }])
    ).toBeNull();
    expect(repeatedComponentRowIndex([colourless, { ...colourless, sizeId: 12 }])).toBeNull();
  });

  it('never collide with a coloured row of the same part', () => {
    expect(
      repeatedComponentRowIndex([colourless, { ...colourless, colorRequired: true, colorId: 2 }])
    ).toBeNull();
  });
});

describe('a Component row in the window, read as one sentence', () => {
  const complete = {
    rowNumber: 1,
    componentName: 'Brackets',
    materialType: 'Steel',
    sizeCount: 1,
    sizeId: 11,
    colorId: 2,
    quantity: 4,
    unit: 'qty' as const,
  };

  it('is complete when every choice is made and the quantity is a count of whole pieces', () => {
    expect(componentRowProblem(complete)).toBeNull();
  });

  it('names the row and what it wants when a choice is missing', () => {
    expect(componentRowProblem({ ...complete, materialType: '' })).toBe(
      'Component row 1 (Brackets): choose a Material Type.'
    );
    expect(componentRowProblem({ ...complete, sizeId: null })).toBe(
      'Component row 1 (Brackets): choose a Size.'
    );
    expect(componentRowProblem({ ...complete, colorId: null })).toBe(
      'Component row 1 (Brackets): choose a Color.'
    );
  });

  it('wants no Size when the Material Type has none', () => {
    expect(componentRowProblem({ ...complete, sizeCount: 0, sizeId: null })).toBeNull();
  });

  it('is refused in one wording, wherever the rule bites', () => {
    expect(repeatedComponentMessage(2, 'Brackets')).toBe(
      'Component row 2 (Brackets) repeats an earlier row: the same Component billed twice needs a different Material Type, Size or Color.'
    );
  });

  it('wants a quantity, and a whole one when the row bills in pieces', () => {
    expect(componentRowProblem({ ...complete, rowNumber: 2, quantity: 0 })).toBe(
      'Component row 2 (Brackets): enter a quantity greater than 0.'
    );
    expect(componentRowProblem({ ...complete, quantity: 2.5 })).toBe(
      'Component row 1 (Brackets): enter a whole number of pieces.'
    );
    expect(componentRowProblem({ ...complete, quantity: 2.5, unit: 'lf' })).toBeNull();
  });

  it('wants no quantity of a Fixed Price part, whose Price is charged once (ADR-0011)', () => {
    expect(componentRowProblem({ ...complete, quantity: 0, unit: null })).toBeNull();
    expect(componentRowProblem({ ...complete, quantity: 2.5, unit: null })).toBeNull();
  });

  it('gives the reason on its own, so a Line can name its Component instead of a row', () => {    const gaps = {
      materialType: 'Steel',
      sizeCount: 1,
      sizeId: 11,
      colorId: 2,
      quantity: 4,
      unit: 'qty' as const,
    };

    expect(componentRowReason({ ...gaps, colorId: null })).toBe('choose a Color.');
    expect(componentRowReason({ ...gaps, quantity: 0 })).toBe('enter a quantity greater than 0.');
    expect(componentRowReason(gaps)).toBeNull();
  });
});

describe('a Component row edited on the quote itself', () => {
  const brackets = {
    product_id: 7,
    material_type: 'Steel',
    size_id: 11,
    color_id: 2,
    quantity_input: '4',
    in_total: true,
  };

  it('drops its Size when its Material Type changes, since a Size belongs to one type', () => {
    expect(withComponentMaterialType(brackets, 'Aluminum')).toEqual({
      ...brackets,
      material_type: 'Aluminum',
      size_id: null,
    });
  });
});
