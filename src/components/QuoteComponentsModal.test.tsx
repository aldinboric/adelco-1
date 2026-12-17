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
import { QuoteComponentsModal, type QuoteComponentsModalProps } from './QuoteComponentsModal';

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
    product_count: 0,
  },
];

const brackets = product({
  id: 2,
  name: 'Brackets',
  unit: 'qty',
  is_component: 1,
  materials: [materialType(21, 'Steel', 125)],
});

// Fixed Price: no quantity to type, so its Price is charged once (ADR-0011).
const cornerBrace = product({
  id: 3,
  name: 'Corner Brace',
  unit: null,
  is_component: 1,
  materials: [materialType(31, 'Steel', 250)],
});

/** The window over one declared part, opened with whatever the Line already carries. */
function renderWindow(
  existing: readonly QuoteDraftComponent[] = [],
  over: Partial<QuoteComponentsModalProps> = {}
) {
  const onConfirm = vi.fn();
  render(
    <QuoteComponentsModal
      productName="Fascia"
      declared={[brackets, cornerBrace]}
      existing={existing}
      colors={colors}
      {...over}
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
    // 3 pieces at $1.25: the figure is there either way, and its colour says whether the
    // Grand Total will carry it.
    const total = screen.getByText('$3.75');
    expect(total).toHaveClass('text-slate-400');

    fireEvent.click(include);
    expect(include).toBeChecked();
    expect(total).toHaveClass('text-[#2a6f3b]');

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

  it('closes every part out of the price when the Product above it is out of it', () => {
    // The Product these parts belong to is carried inside the amount above it, so none of them
    // may be charged, whatever any one of them says (GLOSSARY: Include in Price).
    const onConfirm = renderWindow(
      [
        {
          product_id: 2,
          material_type: 'Steel',
          size_id: null,
          color_id: 21,
          quantity_input: '3',
          // Marked charged when it was put there, and out of the price all the same: a cost sits
          // inside one amount at a time.
          in_total: true,
        },
      ],
      { productInTotal: false }
    );

    const include = screen.getByRole('checkbox', { name: 'Include in price for Brackets' });
    expect(include).toBeDisabled();
    expect(include).not.toBeChecked();
    expect(include).toHaveAttribute(
      'title',
      'The Product above is out of the price, so its parts are out of it too'
    );
    // The figure says what the row would bill, and reads grey: nothing here is charged twice.
    expect(screen.getByText('$3.75')).toHaveClass('text-slate-400');

    // Pressing it moves nothing, and the window hands the part back out of the price.
    fireEvent.click(include);
    expect(include).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(onConfirm).toHaveBeenCalledWith([expect.objectContaining({ in_total: false })]);
  });

  it('shows what a row would bill once it can be priced, and nothing while it cannot', () => {
    renderWindow([
      {
        product_id: 2,
        material_type: 'Steel',
        size_id: null,
        color_id: null,
        quantity_input: '3',
        in_total: true,
      },
    ]);

    // A Color is still missing, so there is no Price to show yet — and none is guessed.
    expect(screen.queryByText('$3.75')).toBeNull();
    expect(screen.getByText('—')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Color for Brackets'), { target: { value: '21' } });
    expect(screen.getByText('$3.75')).toBeInTheDocument();
  });

  it('prices a Fixed Price part once, with no quantity to multiply', () => {
    renderWindow();

    fireEvent.change(screen.getByLabelText('Add a Component'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Color for Corner Brace'), { target: { value: '21' } });
    expect(screen.getByText('$2.50')).toBeInTheDocument();
  });
});

/**
 * A part whose own Product offers no Color at all: it is complete without one, and it travels
 * with `color_id: null` (ADR-0009).
 */
const plainBracket = product({
  id: 7,
  name: 'Plain Bracket',
  unit: 'qty',
  is_component: 1,
  all_colors: 0,
  materials: [materialType(71, 'Steel', 125)],
});

/** A second colourless part, told apart from the first by its own Product. */
const plainCap = product({
  id: 8,
  name: 'Plain Cap',
  unit: 'qty',
  is_component: 1,
  all_colors: 0,
  materials: [materialType(81, 'Steel', 90)],
});

/** A colourless part sold in two Material Types, so one part can be two variants of itself. */
const plainTrim = product({
  id: 9,
  name: 'Plain Trim',
  unit: 'qty',
  is_component: 1,
  all_colors: 0,
  materials: [materialType(91, 'Steel', 125), materialType(92, 'Aluminum', 140)],
});

const colourlessDeclared = [plainBracket, plainCap, plainTrim];

describe('a Component whose Product offers no Color', () => {
  it('is kept on confirm, carrying no Color and its own quantity', () => {
    const onConfirm = renderWindow([], { declared: colourlessDeclared });

    fireEvent.change(screen.getByLabelText('Add a Component'), { target: { value: '7' } });
    // The row says there is nothing to choose, and asks for no Color it cannot have.
    expect(screen.getByText('No colors defined')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Quantity for Plain Bracket'), {
      target: { value: '3' },
    });
    // It prices like any other part: it is whole, not waiting for a choice.
    expect(screen.getByText('$3.75')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(onConfirm).toHaveBeenCalledWith([
      {
        product_id: 7,
        material_type: 'Steel',
        size_id: null,
        color_id: null,
        quantity_input: '3',
        in_total: false,
      },
    ]);
  });

  it('is refused twice over in the one sentence the server returns', () => {
    const onConfirm = renderWindow([], { declared: colourlessDeclared });

    const add = screen.getByLabelText('Add a Component');
    fireEvent.change(add, { target: { value: '7' } });
    fireEvent.change(add, { target: { value: '7' } });
    for (const quantity of screen.getAllByLabelText('Quantity for Plain Bracket')) {
      fireEvent.change(quantity, { target: { value: '3' } });
    }

    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        'Component row 2 (Plain Bracket) repeats an earlier row: the same Component billed twice needs a different Material Type, Size or Color.'
      )
    ).toBeInTheDocument();
  });

  it('is two rows when the parts differ, or when one is another Material Type', () => {
    const onConfirm = renderWindow([], { declared: colourlessDeclared });
    const add = screen.getByLabelText('Add a Component');

    fireEvent.change(add, { target: { value: '7' } });
    fireEvent.change(add, { target: { value: '8' } });
    fireEvent.change(screen.getByLabelText('Quantity for Plain Bracket'), {
      target: { value: '3' },
    });
    fireEvent.change(screen.getByLabelText('Quantity for Plain Cap'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm.mock.calls[0][0].map((row: QuoteDraftComponent) => row.product_id)).toEqual([
      7, 8,
    ]);
  });

  it('is two rows of the same part when its Material Type differs', () => {
    const onConfirm = renderWindow([], { declared: colourlessDeclared });
    const add = screen.getByLabelText('Add a Component');

    fireEvent.change(add, { target: { value: '9' } });
    fireEvent.change(add, { target: { value: '9' } });
    const [first, second] = screen.getAllByLabelText('Material Type for Plain Trim');
    fireEvent.change(first, { target: { value: 'Steel' } });
    fireEvent.change(second, { target: { value: 'Aluminum' } });
    for (const quantity of screen.getAllByLabelText('Quantity for Plain Trim')) {
      fireEvent.change(quantity, { target: { value: '3' } });
    }

    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(onConfirm).toHaveBeenCalledWith([
      expect.objectContaining({ product_id: 9, material_type: 'Steel', color_id: null }),
      expect.objectContaining({ product_id: 9, material_type: 'Aluminum', color_id: null }),
    ]);
  });

  it('stays on a Copied Quote that carried one, once the window is confirmed', () => {
    const carried: QuoteDraftComponent = {
      product_id: 7,
      material_type: 'Steel',
      size_id: null,
      color_id: null,
      quantity_input: '3',
      in_total: true,
    };
    const onConfirm = renderWindow([carried], { declared: colourlessDeclared });

    // The row opens whole: it asks for nothing, and its figure is priced from what it says.
    expect(screen.getByText('$3.75')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(onConfirm).toHaveBeenCalledWith([carried]);
  });
});

describe('a Component that offers Colors, with none chosen', () => {
  it('is refused by a message naming the row and the choice it wants', () => {
    const onConfirm = renderWindow();

    fireEvent.change(screen.getByLabelText('Add a Component'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Quantity for Brackets'), { target: { value: '3' } });

    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    // The incomplete row is named, not swallowed by the loop that builds the Line.
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByText('Component row 1 (Brackets): choose a Color.')).toBeInTheDocument();
  });
});
