import { describe, expect, it } from 'vitest';
import { soleMaterialTypeName } from './materialType.ts';

describe('soleMaterialTypeName', () => {
  it('names the only Material Type a Product offers', () => {
    expect(soleMaterialTypeName([{ name: 'Aluminum' }])).toBe('Aluminum');
  });

  it('leaves the choice open when the Product offers several', () => {
    expect(soleMaterialTypeName([{ name: 'Aluminum' }, { name: 'Wood' }])).toBe('');
  });

  it('names nothing when the Product offers none — a Preview', () => {
    expect(soleMaterialTypeName([])).toBe('');
  });
});
