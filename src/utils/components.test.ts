import { describe, expect, it } from 'vitest';
import { componentCountLabel, selectableComponents } from './components.ts';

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
