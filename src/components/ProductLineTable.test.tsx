/**
 * @vitest-environment jsdom
 *
 * The Product table, drawn from props alone.
 *
 * The card that owns a quote hands this table its priced rows and the callbacks that change
 * them; the table itself knows nothing of the draft behind them. These tests render it with no
 * card, no draft and no state at all, so what they pin is the interface it offers a second
 * reader — the window a Service's goods will open. Every figure expected here is written by
 * hand as the row states it, never recomputed from the row the way the table reads it.
 */

import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  MetalColor,
  MetalProduct,
  ProductMaterial,
  ProductMaterialSize,
  QuoteDraftComponent,
  QuoteDraftProductLine,
} from '../types';
import {
  ProductLineTable,
  type ProductLineComponentRow,
  type ProductLineRow,
  type ProductLineTableProps,
} from './ProductLineTable';

afterEach(cleanup);

const STAMP = '2026-03-15T00:00:00.000Z';

/** One Size of a Material Type, as the catalog returns it. */
function size(id: number, price: number, length: number): ProductMaterialSize {
  return {
    id,
    material_id: 11,
    price_per_lf_cents: price,
    width_in: 5,
    gauge: '26',
    length_ft: length,
    sort_order: 0,
    created_at: STAMP,
  };
}

/** One Material Type, as the catalog returns it. */
function materialType(
  id: number,
  name: string,
  price: number,
  sizes: ProductMaterialSize[] = []
): ProductMaterial {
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
    sizes,
  };
}

/** One Product, as the catalog returns it; every field the table reads is stated here. */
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
const galvalume: MetalColor = {
  id: 22,
  name: 'Galvalume Silver',
  hex_code: '#B8C2CC',
  price_per_lf_cents: 0,
  is_available: 1,
  sort_order: 1,
  created_at: STAMP,
  product_count: 0,
};

const aluminum = materialType(11, 'Aluminum', 500, [size(111, 500, 5), size(112, 700, 10)]);
const bracketsSteel = materialType(21, 'Steel', 125);

const fascia = product({ id: 1, name: 'Fascia', unit: 'lf', component_ids: [2], materials: [aluminum] });
const brackets = product({
  id: 2,
  name: 'Brackets',
  unit: 'qty',
  is_component: 1,
  all_colors: 0,
  materials: [bracketsSteel],
});
const downpipes = product({ id: 3, name: 'Downpipes', unit: 'lf', materials: [materialType(31, 'Metal', 900)] });
const fixture = product({ id: 4, name: 'Fixture', unit: null, materials: [materialType(41, 'Standard', 25_000)] });

const quotableProducts = [fascia, downpipes, fixture];
const productById = new Map(
  [fascia, brackets, downpipes, fixture].map((candidate) => [candidate.id, candidate])
);

/** One Product Line as the quote form holds it. */
function line(
  over: Partial<QuoteDraftProductLine> & Pick<QuoteDraftProductLine, 'rowKey'>
): QuoteDraftProductLine {
  return {
    kind: 'product',
    product_id: 1,
    material_type: 'Aluminum',
    sizeResolution: { size_id: 111, sizeIssue: null, fallbackSizeLabel: null },
    color_id: 21,
    quantity_input: '12',
    note_input: '',
    components: [],
    ...over,
  };
}

/** One Component row as the quote form holds it. */
function component(over: Partial<QuoteDraftComponent> = {}): QuoteDraftComponent {
  return {
    product_id: 2,
    material_type: 'Steel',
    size_id: null,
    color_id: 21,
    quantity_input: '40',
    in_total: true,
    ...over,
  };
}

/** The Brackets a Fascia line supplies: 40 pcs at $1.25, charged on top. */
function bracketsRow(over: Partial<ProductLineComponentRow> = {}): ProductLineComponentRow {
  return {
    component: component(),
    product: brackets,
    color: charcoal,
    material: bracketsSteel,
    size: null,
    status: 'available',
    colorOptions: [charcoal],
    colorRequired: true,
    unit: 'qty',
    basePriceCents: 125,
    quantity: 40,
    inTotal: true,
    priceable: true,
    totalCents: 5000,
    ...over,
  };
}

/** 12 lf of Fascia at $5.00 a foot, with the brackets it supplies beneath it. */
function fasciaRow(over: Partial<ProductLineRow> = {}): ProductLineRow {
  return {
    item: line({ rowKey: 'row-fascia' }),
    product: fascia,
    color: charcoal,
    productMaterials: [aluminum],
    selectedMaterial: aluminum,
    materialSizes: aluminum.sizes,
    selectedSize: aluminum.sizes[0],
    hasSizeIssue: false,
    sizeRequired: true,
    basePriceCents: 500,
    hasMaterialIssue: false,
    productAvailable: true,
    productIsPreview: false,
    productUsable: true,
    colorsAllUnavailable: false,
    colorAvailable: true,
    colorOptions: [charcoal, galvalume],
    colorRequired: true,
    hasProductIssue: false,
    hasColorIssue: false,
    unit: 'lf',
    quantity: 12,
    lineTotalCents: 6000,
    components: [bracketsRow()],
    componentsTotalCents: 5000,
    ...over,
  };
}

/** The closing bar the card writes: the table only has to hold it in place. */
const footer = (
  <tfoot>
    <tr>
      <td colSpan={10}>Add product</td>
    </tr>
  </tfoot>
);

/** Render the table over the props a caller states, defaulting to one priced Fascia line. */
function renderTable(over: Partial<ProductLineTableProps> = {}) {
  const props: ProductLineTableProps = {
    rows: [fasciaRow()],
    productById,
    quotableProducts,
    widthFloors: { product: '', materialType: '', size: '', color: '' },
    showsMoneyColumns: true,
    showsNotesColumn: true,
    onUpdateRow: vi.fn(),
    onUpdateComponent: vi.fn(),
    onRemoveRow: vi.fn(),
    onOpenComponents: vi.fn(),
    footer,
    ...over,
  };
  return { ...render(<ProductLineTable {...props} />), props };
}

/** The words over each column, read from the header cells alone. */
function headerLabels(container: HTMLElement): Array<string | null> {
  return Array.from(container.querySelectorAll('thead th')).map((cell) => cell.textContent);
}

describe('the Product table, drawn from props alone', () => {
  it('draws the columns the card draws, in the order the seller reads them', () => {
    const { container } = renderTable();

    expect(headerLabels(container)).toEqual([
      '#',
      'Product',
      'Material Type',
      'Size',
      'Color',
      'Components',
      'Quantity',
      'Notes',
      'Total Price',
      '',
    ]);
  });

  it('stands the Components column after Color, on the rows as in the header', () => {
    const { container } = renderTable();

    // The Product row: the Color picker in the fifth column, the Components control in the
    // sixth — each cell under the header it answers to.
    const productRow = container.querySelector('tbody tr')!;
    const cells = Array.from(productRow.children);
    const colorCell = screen.getAllByRole('combobox')[3].closest('td')!;
    const componentsCell = screen
      .getByRole('button', { name: /edit components|add components/i })
      .closest('td')!;
    expect(cells.indexOf(colorCell)).toBe(4);
    expect(cells.indexOf(componentsCell)).toBe(5);

    // The Component row beneath it: its Color picker in the fifth column, and the dash that
    // says a part carries no Components of its own in the sixth.
    const partRow = container.querySelectorAll('tbody tr')[1];
    const partCells = Array.from(partRow.children);
    expect(partCells).toHaveLength(cells.length);
    expect(partCells[4].querySelector('select')).not.toBeNull();
    expect(partCells[5].getAttribute('title')).toContain('one level deep');
  });

  it('leaves Quantity, Notes and Total Price out when the quote records neither', () => {
    const { container } = renderTable({ showsMoneyColumns: false, showsNotesColumn: false });

    expect(headerLabels(container)).toEqual([
      '#',
      'Product',
      'Material Type',
      'Size',
      'Color',
      'Components',
      '',
    ]);
  });

  it('holds each picker column to the widest choice its picker can show', () => {
    const { container } = renderTable({
      widthFloors: {
        product: 'Fascia (1 material · from $5.00/lf)',
        materialType: 'Aluminum',
        size: '5" x 26ga x 5ft',
        color: 'Galvalume Silver',
      },
    });

    const floors = Array.from(container.querySelectorAll('thead th span[aria-hidden="true"]')).map(
      (span) => span.textContent
    );
    expect(floors).toEqual([
      'Fascia (1 material · from $5.00/lf)',
      'Aluminum',
      '5" x 26ga x 5ft',
      'Galvalume Silver',
    ]);
  });

  it('draws the amounts the rows carry, and the parts beneath a row at their own', () => {
    const { container } = renderTable();

    const rows = Array.from(container.querySelectorAll<HTMLElement>('tbody tr'));
    // One row for the Product, one for the Brackets supplied beneath it.
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText('$60.00')).toBeInTheDocument();

    expect(rows[1].classList.contains('ui-table-subrow')).toBe(true);
    expect(within(rows[1]).getByText('Brackets')).toBeInTheDocument();
    expect(within(rows[1]).getByText('$50.00')).toBeInTheDocument();
  });

  it('holds the closing bar the card writes, inside the table it closes', () => {
    const { container } = renderTable();

    expect(within(container.querySelector('table')!).getByText('Add product')).toBeInTheDocument();
  });

  it('asks to open the components window for the row it was pressed on', () => {
    const { props } = renderTable({
      rows: [fasciaRow({ components: [], componentsTotalCents: 0 })],
    });

    fireEvent.click(screen.getByRole('button', { name: 'Add components' }));

    expect(props.onOpenComponents).toHaveBeenCalledWith('row-fascia');
  });

  it('opens that same window from the yellow Edit components action once parts are added', () => {
    const { props } = renderTable();

    const editComponents = screen.getByRole('button', { name: 'Edit components' });
    const pencil = editComponents.querySelector('svg.lucide-pencil');
    expect(pencil).not.toBeNull();
    expect(pencil?.getAttribute('aria-hidden')).toBe('true');
    expect(editComponents.className).toContain('bg-yellow-50');
    expect(editComponents.className).toContain('text-yellow-800');
    expect(editComponents.className).not.toContain('bg-[#edf6f0]');
    const count = screen.getByText('(1 component)');
    expect(count.className).toContain('text-[10px]');
    expect(editComponents.nextElementSibling).toBe(count);
    fireEvent.click(editComponents);

    expect(props.onOpenComponents).toHaveBeenCalledWith('row-fascia');
  });

  it('pluralizes the secondary component count', () => {
    renderTable({
      rows: [
        fasciaRow({
          components: [bracketsRow(), bracketsRow()],
          componentsTotalCents: 10_000,
        }),
      ],
    });

    expect(screen.getByText('(2 components)')).toBeInTheDocument();
  });

  it('hands an edit back as a patch on the row it was made on', () => {
    const { props } = renderTable();

    // The Product picker is the row's first: choosing another Product lets go of the Material
    // Type, Size, Color and Components that belonged to the one before it, and answers the
    // Material Type itself where the new Product offers only one.
    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: '3' } });

    expect(props.onUpdateRow).toHaveBeenCalledWith('row-fascia', {
      product_id: 3,
      productIssue: null,
      material_type: 'Metal',
      sizeResolution: { size_id: null, sizeIssue: null, fallbackSizeLabel: null },
      color_id: null,
      components: [],
    });
  });

  it('hands a part’s own edit back against the Product Line carrying it', () => {
    const { props } = renderTable();

    fireEvent.change(screen.getByLabelText('Quantity for Brackets'), { target: { value: '45' } });

    expect(props.onUpdateComponent).toHaveBeenCalledWith('row-fascia', 0, {
      quantity_input: '45',
    });
  });

  it('asks to remove the row whose control was pressed', () => {
    const { props } = renderTable();

    fireEvent.click(screen.getAllByRole('button', { name: 'Remove line item' })[0]);

    expect(props.onRemoveRow).toHaveBeenCalledWith('row-fascia');
  });

  it('draws no outer edge of its own unless a window asks for one', () => {
    // The card draws the edge around itself, so its table stays open; a window draws the edge
    // around the table instead, the way the Components window draws its own table's edge.
    const open = renderTable();
    const openWrapper = open.container.querySelector('table')!.parentElement!;
    expect(openWrapper).toHaveClass('overflow-x-auto');
    expect(openWrapper).not.toHaveClass('border');

    const framed = renderTable({ framed: true });
    const framedWrapper = framed.container.querySelector('table')!.parentElement!;
    expect(framedWrapper).toHaveClass(
      'overflow-x-auto',
      'rounded-xl',
      'border',
      'border-slate-200/90'
    );
  });
});
