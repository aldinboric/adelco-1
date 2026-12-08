import { describe, expect, it } from 'vitest';
import {
  componentCountLabel,
  componentNameLabel,
  inTotalPillLabel,
  quoteComponentsAddedLabel,
  quoteComponentsColumnState,
  selectableComponents,
} from './components.ts';

describe('what a Product declares, read beside its name', () => {
  it('says No components rather than leaving silence that looks unfinished', () => {
    expect(componentCountLabel(0)).toBe('No components');
  });

  it('counts one Component in the singular and the rest in the plural', () => {
    expect(componentCountLabel(1)).toBe('1 component');
    expect(componentCountLabel(3)).toBe('3 components');
  });
});

describe('which Products may be added as a Component', () => {
  const products = [
    { id: 1, name: 'Fascia', is_component: 0 },
    { id: 2, name: 'Brackets', is_component: 1 },
    { id: 3, name: 'Elbows', is_component: 1 },
    { id: 4, name: 'Straps', is_component: 1 },
    { id: 5, name: 'Panels', is_component: 0 },
  ];

  it('offers only Products marked as Components', () => {
    expect(selectableComponents(products, null, []).map((p) => p.id)).toEqual([2, 3, 4]);
  });

  it('leaves out the Product itself and anything it already declares', () => {
    expect(selectableComponents(products, 3, [2]).map((p) => p.name)).toEqual(['Straps']);
  });
});

describe('the quote table\'s Components column', () => {
  it('says the catalog declares none, so no window opens onto nothing', () => {
    expect(quoteComponentsColumnState(0, 0)).toBe('none-declared');
    expect(quoteComponentsColumnState(0, 0)).not.toBe('none-added');
  });

  it('offers to add parts while the Product declares some and none are added', () => {
    expect(quoteComponentsColumnState(2, 0)).toBe('none-added');
  });

  it('still counts a Line that carries parts the catalog no longer declares', () => {
    expect(quoteComponentsColumnState(0, 2)).toBe('added');
  });

  it('counts what is added once parts sit under the Product', () => {
    expect(quoteComponentsColumnState(2, 1)).toBe('added');
    expect(quoteComponentsAddedLabel(1)).toBe('1 component added');
    expect(quoteComponentsAddedLabel(3)).toBe('3 components added');
  });
});

describe('the Include in Price pill on a Component row', () => {
  it('says whether the Component is charged, in the words the glossary gives it', () => {
    expect(inTotalPillLabel(true)).toBe('Included in price');
    expect(inTotalPillLabel(false)).toBe('Not included in price');
  });
});

describe('what a copied Component row is called', () => {
  it('names the Product the catalog still holds', () => {
    expect(componentNameLabel({ name: 'Brackets' }, 'Old Brackets', 4)).toBe('Brackets');
  });

  it('keeps the name it was sold under once the catalog has lost the Product', () => {
    expect(componentNameLabel(null, 'Brackets', null)).toBe('Brackets');
    expect(componentNameLabel(undefined, 'Straps', null)).toBe('Straps');
  });

  it('never leaves a Component row without a name to show', () => {
    expect(componentNameLabel(null, '', null)).toBe('A removed Component');
    expect(componentNameLabel(null, '', 12)).toBe('Product #12');
  });
});
