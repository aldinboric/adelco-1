/**
 * @vitest-environment jsdom
 *
 * The Products & Components window a Service Line's goods are added in.
 *
 * Nothing reaches the quote until the window is confirmed, so Confirm is the gate: a good and
 * every Component beneath it must fill the columns the Products table holds mandatory before
 * the window will close on them, read by the same walk that refuses a row on the quote itself
 * (ADR-0021). These tests pin that gate, and the edge the window's table wears.
 */

import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MetalColor, MetalProduct, QuoteDraftServiceGood } from '../types';
import { ServiceGoodsModal, type ServiceGoodsModalProps } from './ServiceGoodsModal';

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

const charcoal: MetalColor = {
  id: 21,
  name: 'Charcoal Slate',
  hex_code: '#36414C',
  price_per_lf_cents: 0,
  is_available: 1,
  sort_order: 0,
  created_at: STAMP,
  product_count: 0,
};

const aluminum = materialType(11, 'Aluminum', 500, [111, 112]);
const steel = materialType(21, 'Steel', 125);

/** The good's Product: one Material Type with Sizes, every Color offered, one part declared. */
const fascia = product({
  id: 1,
  name: 'Fascia',
  unit: 'lf',
  materials: [aluminum],
  component_ids: [2],
});

/** The declared part: sold in pieces, offering no Color, so it is complete without one. */
const brackets = product({
  id: 2,
  name: 'Brackets',
  unit: 'qty',
  is_component: 1,
  all_colors: 0,
  materials: [steel],
});

const productById = new Map([
  [fascia.id, fascia],
  [brackets.id, brackets],
]);

/** A good as the Line holds it, complete except where a test says otherwise. */
function good(over: Partial<QuoteDraftServiceGood> = {}): QuoteDraftServiceGood {
  return {
    kind: 'product',
    rowKey: 'g1',
    product_id: 1,
    material_type: 'Aluminum',
    sizeResolution: { size_id: 111, sizeIssue: null, fallbackSizeLabel: null },
    color_id: 21,
    quantity_input: '12',
    note_input: '',
    components: [],
    in_total: true,
    ...over,
  };
}

/** The window over one Service, opened with whatever the Line already carries. */
function renderWindow(over: Partial<ServiceGoodsModalProps> = {}) {
  const onConfirm = vi.fn();
  render(
    <ServiceGoodsModal
      serviceName="Install"
      serviceType="labor"
      existing={[]}
      productById={productById}
      quotableProducts={[fascia]}
      colors={[charcoal]}
      widthFloors={{ product: '', materialType: '', size: '', color: '' }}
      showsMoneyColumns={true}
      showsNotesColumn={false}
      {...over}
      onConfirm={onConfirm}
      onCancel={vi.fn()}
    />
  );
  return onConfirm;
}

const confirm = () => fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

describe('the Products window a Service opens for its goods', () => {
  it('refuses to confirm a good whose Product was never chosen', () => {
    const onConfirm = renderWindow();

    fireEvent.click(screen.getByRole('button', { name: /add product/i }));
    confirm();

    expect(onConfirm).not.toHaveBeenCalled();
    expect(
      screen.getByText('Product row 1: Please select an available product.')
    ).toBeInTheDocument();
  });

  it('refuses a good while any column the Products table holds mandatory is unfilled', () => {
    const onConfirm = renderWindow();

    fireEvent.click(screen.getByRole('button', { name: /add product/i }));
    // The Product picker is the only combobox an empty row draws. The one Material Type the
    // Product offers answers itself, so the Size it states is the first thing still missing.
    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: '1' } });
    confirm();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        'Product row 1 (Fascia): Please select a Size - material type "Aluminum" has sizes.'
      )
    ).toBeInTheDocument();

    // The pickers now drawn are Product, Material Type, Size, Color, in the columns' order.
    fireEvent.change(screen.getAllByRole('combobox')[2], { target: { value: '111' } });
    confirm();
    expect(
      screen.getByText('Product row 1 (Fascia): Please select an available color.')
    ).toBeInTheDocument();

    fireEvent.change(screen.getAllByRole('combobox')[3], { target: { value: '21' } });
    confirm();
    expect(
      screen.getByText('Product row 1 (Fascia): Please enter linear feet greater than 0.')
    ).toBeInTheDocument();

    // Every mandatory column filled, the window closes on the good.
    fireEvent.change(screen.getByLabelText('Quantity (lf)'), { target: { value: '12' } });
    confirm();
    expect(onConfirm).toHaveBeenCalledWith([
      expect.objectContaining({
        product_id: 1,
        material_type: 'Aluminum',
        quantity_input: '12',
        in_total: true,
      }),
    ]);
  });

  it('refuses to confirm while a Component beneath the good is half-chosen', () => {
    const onConfirm = renderWindow({
      existing: [
        good({
          components: [
            {
              product_id: 2,
              material_type: 'Steel',
              size_id: null,
              color_id: null,
              // The part offers no Color, so none is missing; its quantity is.
              quantity_input: '',
              in_total: false,
            },
          ],
        }),
      ],
    });

    confirm();

    expect(onConfirm).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        'Product row 1 (Fascia): Component "Brackets": enter a quantity greater than 0.'
      )
    ).toBeInTheDocument();

    // The part's own row is editable in the window, so the missing figure is typed there.
    fireEvent.change(screen.getByLabelText('Quantity for Brackets'), { target: { value: '6' } });
    confirm();
    expect(onConfirm).toHaveBeenCalledWith([
      expect.objectContaining({
        product_id: 1,
        components: [expect.objectContaining({ product_id: 2, quantity_input: '6' })],
      }),
    ]);
  });

  it('asks for no quantity while the window draws no money columns', () => {
    // The card's switch turns the quantity and note off; the window then holds no row to a
    // figure nobody may state, exactly as the quote itself does.
    const onConfirm = renderWindow({
      showsMoneyColumns: false,
      existing: [good({ quantity_input: '' })],
    });

    confirm();

    expect(onConfirm).toHaveBeenCalledWith([
      expect.objectContaining({ product_id: 1, quantity_input: '' }),
    ]);
  });

  it('draws its table inside an edge of its own, as the Components window draws its own', () => {
    renderWindow();

    const table = screen.getByRole('table');
    expect(table.parentElement).toHaveClass(
      'overflow-x-auto',
      'rounded-xl',
      'border',
      'border-slate-200/90'
    );
  });
});
