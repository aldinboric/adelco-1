/**
 * @vitest-environment jsdom
 *
 * The Components window, opened from the quote's own table.
 *
 * The window is where a part is attached to a Line, so the one switch it carries — whether the
 * part is charged on top of its Product — has to reach the Line exactly as the row shows it. A
 * part nobody marked stays out of the price (GLOSSARY: Include in Price), and a part already on
 * the Line keeps the answer it was given.
 */

import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MetalColor, MetalProduct, QuoteDraftComponent } from '../types';
import { QuoteComponentsModal } from './QuoteComponentsModal';

afterEach(cleanup);

const STAMP = '2026-03-15T00:00:00.000Z';

/** A Material Type as the catalog returns it, with the Sizes it prices on its own. */
function materialType(id: number, name: string, price: number, sizes: number[] = []) {
  return {
    id,
    product_id: 1,
    name,
    price_per_lf_cents: price,
    width_in: null,
    gauge: null,
    length_ft: null,
    sort_order: 0,
    created_at: STAMP,
    sizes: sizes.map((sizeId, index) => ({
      id: sizeId,
      material_id: id,
      price_per_lf_cents: price,
      width_in: 5,
      gauge: '26',
      length_ft: index + 5,
      sort_order: index,
      created_at: STAMP,
    })),
  };
}

/** A Product as the catalog returns it; every field the window reads is stated here. */
function product(over: Partial<MetalProduct> & Pick<MetalProduct, 'id' | 'name'>): MetalProduct {
  return {
    image_path: null,
    unit: 'lf',
    material_type: null,
    price_per_lf_cents: 0,
    is_available: 1,
    is_component: 0,
    all_colors: 1,
    sort_order: 0,
    created_at: STAMP,
    materials: [],
    component_ids: [],
    color_ids: [],
    ...over,
  };
}

const colors: MetalColor[] = [
  {
    id: 21,
    name: 'Charcoal Slate',
    hex_code: '#36414C',
    price_per_lf_cents: 0,
    is_available: 1,
    sort_order: 0,
    created_at: STAMP,
  },
];

const brackets = product({
  id: 2,
  name: 'Brackets',
  unit: 'qty',
  is_component: 1,
  materials: [materialType(21, 'Steel', 125)],
});

/** The window over one declared part, opened with whatever the Line already carries. */
function renderWindow(existing: readonly QuoteDraftComponent[] = []) {
  const onConfirm = vi.fn();
  render(
    <QuoteComponentsModal
      productName="Fascia"
      declared={[brackets]}
      existing={existing}
      colors={colors}
      onConfirm={onConfirm}
      onCancel={vi.fn()}
    />
  );
  return onConfirm;
}

describe('QuoteComponentsModal', () => {
  it('carries a part added here out of the price until its row says otherwise', () => {
    const onConfirm = renderWindow();

    fireEvent.change(screen.getByLabelText('Add a Component'), { target: { value: '2' } });
    // A Component whose Product offers one Material Type answers it for the row.
    expect(screen.getByLabelText('Material Type for Brackets')).toHaveValue('Steel');
    fireEvent.change(screen.getByLabelText('Color for Brackets'), { target: { value: '21' } });
    fireEvent.change(screen.getByLabelText('Quantity for Brackets'), { target: { value: '3' } });

    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(onConfirm).toHaveBeenCalledWith([
      {
        product_id: 2,
        material_type: 'Steel',
        size_id: null,
        color_id: 21,
        quantity_input: '3',
        in_total: false,
      },
    ]);
  });

  it('turns a part already on the Line into a charged one', () => {
    const onConfirm = renderWindow([
      {
        product_id: 2,
        material_type: 'Steel',
        size_id: null,
        color_id: 21,
        quantity_input: '3',
        in_total: false,
      },
    ]);

    // The switch is the last column of the row, and reads its state on the box itself.
    const include = screen.getByRole('checkbox', { name: 'Include in price for Brackets' });
    expect(include).not.toBeChecked();
    fireEvent.click(include);
    expect(include).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(onConfirm).toHaveBeenCalledWith([
      {
        product_id: 2,
        material_type: 'Steel',
        size_id: null,
        color_id: 21,
        quantity_input: '3',
        in_total: true,
      },
    ]);
  });
});
