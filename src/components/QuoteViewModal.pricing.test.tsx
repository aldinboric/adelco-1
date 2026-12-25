/**
 * @vitest-environment jsdom
 *
 * The Issued Quote window, read back at the prices it was issued at.
 *
 * The window shows an archive, not a catalog: every figure comes from the stored row, so the
 * test hands it rows whose prices no current catalog holds and checks the screen still adds up
 * to what was issued — including the Components, their own Units and their Include in Price.
 */

import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IssuedQuoteDetail, IssuedQuoteItem } from '../types';
import { QuoteViewModal } from './QuoteViewModal';

afterEach(cleanup);

let nextId = 1;

/** An archived row, with everything the window reads stated. */
function archived(over: Partial<IssuedQuoteItem> & Pick<IssuedQuoteItem, 'product_name'>): IssuedQuoteItem {
  return {
    id: nextId++,
    quote_id: 7,
    kind: 'product',
    source_product_id: null,
    source_color_id: null,
    source_service_id: null,
    service_type: null,
    service_price_cents: null,
    service_ceiling_qty: null,
    service_range: null,
    product_image_path: null,
    material_type: null,
    width_in: null,
    gauge: null,
    length_ft: null,
    color_name: '',
    color_hex: '',
    product_price_per_lf_cents: 0,
    color_price_per_lf_cents: 0,
    combined_price_per_lf_cents: 0,
    unit: 'lf',
    quantity: null,
    note: null,
    line_total_cents: 0,
    parent_item_id: null,
    in_total: 1,
    ...over,
  };
}

/** A quote as the archive holds it: five Products and the three parts supplied with them. */
function issuedQuote(): IssuedQuoteDetail {
  const fascia = archived({
    id: 101,
    product_name: 'Fascia',
    material_type: 'Aluminum',
    width_in: 5,
    gauge: '26',
    length_ft: 10,
    color_name: 'Charcoal Slate',
    color_hex: '#36414C',
    combined_price_per_lf_cents: 700,
    quantity: 12.5,
    line_total_cents: 8750,
  });
  const bracketsCharged = archived({
    id: 102,
    product_name: 'Brackets',
    material_type: 'Steel',
    color_name: 'Charcoal Slate',
    color_hex: '#36414C',
    combined_price_per_lf_cents: 125,
    unit: 'qty',
    quantity: 40,
    line_total_cents: 5000,
    parent_item_id: 101,
    in_total: 1,
  });
  const bracketsFree = archived({
    id: 103,
    product_name: 'Brackets',
    material_type: 'Steel',
    color_name: 'Galvalume Silver',
    color_hex: '#B8C2CC',
    combined_price_per_lf_cents: 125,
    unit: 'qty',
    quantity: 12,
    line_total_cents: 1500,
    parent_item_id: 101,
    in_total: 0,
  });
  const installation = archived({
    id: 104,
    product_name: 'Installation',
    material_type: 'Standard',
    color_name: 'Charcoal Slate',
    color_hex: '#36414C',
    combined_price_per_lf_cents: 25_000,
    unit: null,
    quantity: null,
    line_total_cents: 25_000,
    parent_item_id: 101,
    in_total: 1,
  });

  return {
    quote: {
      id: 7,
      quote_number: '2026-0009',
      quote_date: '2026-03-15',
      customer_name: 'Maple Ridge Contracting',
      customer_address: '12 Ridge Rd, Maple Ridge, BC',
      seller_name: 'Adel',
      down_payment_pct: 40,
      senior_discount_pct: 20,
      total_cents: 55_292,
      status: 'pending',
      finished_date: null,
      created_by: 'admin',
      // The instant falls on the next UTC day on purpose: the window states the day the
      // quote carries, never the UTC day of the moment it was written (ADR-0012).
      created_at: '2026-03-16T02:00:00.000Z',
    },
    items: [
      fascia,
      bracketsCharged,
      bracketsFree,
      installation,
      archived({
        id: 105,
        product_name: 'Downpipes',
        material_type: 'Metal',
        color_name: 'Charcoal Slate',
        color_hex: '#36414C',
        combined_price_per_lf_cents: 900,
        quantity: 20,
        line_total_cents: 18_000,
      }),
      archived({
        id: 106,
        product_name: 'Steel Plate',
        material_type: 'Steel',
        color_name: 'Charcoal Slate',
        color_hex: '#36414C',
        combined_price_per_lf_cents: 250,
        unit: 'lbs',
        quantity: 7.5,
        line_total_cents: 1875,
      }),
    ],
  };
}

/** The brand green a figure wears when it adds to the Grand Total. */
const GREEN = 'text-[#2a6f3b]';

function renderQuote(detail: IssuedQuoteDetail = issuedQuote()) {
  const onClose = vi.fn();
  const onCopyToNewQuote = vi.fn();
  const { container } = render(
    <QuoteViewModal detail={detail} onClose={onClose} onCopyToNewQuote={onCopyToNewQuote} />
  );
  return { container, onClose, onCopyToNewQuote };
}

describe('the Issued Quote window, priced', () => {
  it('shows every archived row at its issued Price, Quantity and Total', () => {
    const { container } = renderQuote();

    // The header states who and on what terms, including the Down Payment share.
    expect(screen.getByText('Maple Ridge Contracting')).toBeInTheDocument();
    expect(screen.getByText('2026-03-15')).toBeInTheDocument();
    expect(screen.getByText('Adel')).toBeInTheDocument();
    expect(screen.getByText('40%')).toBeInTheDocument();
    // The number is stated in the window's bar and again on the sheet beneath it.
    expect(screen.getAllByText('2026-0009')).toHaveLength(2);
    expect(
      screen.getByText('Immutable snapshot issued on 2026-03-15.')
    ).toBeInTheDocument();

    const fasciaRow = screen.getByText('Fascia').closest('tr')!;
    expect(within(fasciaRow).getByText('Aluminum (26 ga 5" x 10\')')).toBeInTheDocument();
    expect(within(fasciaRow).getByText('$7.00')).toBeInTheDocument();
    expect(within(fasciaRow).getByText('12.5 lf')).toBeInTheDocument();
    expect(within(fasciaRow).getByText('$87.50')).toBeInTheDocument();

    const downpipesRow = screen.getByText('Downpipes').closest('tr')!;
    expect(within(downpipesRow).getByText('20 lf')).toBeInTheDocument();
    expect(within(downpipesRow).getByText('$180.00')).toBeInTheDocument();

    const plateRow = screen.getByText('Steel Plate').closest('tr')!;
    expect(within(plateRow).getByText('7.5 lbs')).toBeInTheDocument();
    expect(within(plateRow).getByText('$18.75')).toBeInTheDocument();

    // The bar, from the stored total and the stored percentage: 20% of $552.92 is $110.58
    // off, leaving $442.34.
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('Grand Total:$552.92');
    expect(dialog.textContent).toContain('(-20%):$442.34');
    // The window reads the archive, so nothing recomputes the line to another figure.
    expect(container.textContent).not.toContain('$112.50');
  });

  it('states the money that adds up in the brand green, as the Customer Quote table does', () => {
    renderQuote();

    const fasciaRow = screen.getByText('Fascia').closest('tr')!;
    expect(within(fasciaRow).getByText('$87.50')).toHaveClass(GREEN);
    // The Price is the rate behind the figure, not money the row adds, so it keeps the
    // neutral tone — a row carries one green number, its Total Price.
    expect(within(fasciaRow).getByText('$7.00')).not.toHaveClass(GREEN);

    // A Component follows its own Include in Price: charged reads green, supplied inside the
    // Product's Price reads muted, so the part never looks like money added to the total.
    const parts = screen.getAllByText('Brackets');
    expect(within(parts[0].closest('tr')!).getByText('$50.00')).toHaveClass(GREEN);
    expect(within(parts[1].closest('tr')!).getByText('$15.00')).toHaveClass('text-slate-400');
    expect(within(parts[1].closest('tr')!).getByText('$15.00')).not.toHaveClass(GREEN);

    // The Grand Total closes the sheet in the green the PDF prints it in.
    expect(screen.getByText('552.92')).toHaveClass(GREEN);
    expect(screen.getByText('442.34')).toHaveClass(GREEN);
  });

  it('shows a Component under its Product, at its own Unit and its own Include in Price', () => {
    renderQuote();

    const parts = screen.getAllByText('Brackets');
    expect(parts).toHaveLength(2);
    const charged = parts[0].closest('tr')!;
    const free = parts[1].closest('tr')!;

    // 40 pieces at $1.25, charged on top of the Fascia.
    expect(within(charged).getByText('40 pcs')).toBeInTheDocument();
    expect(within(charged).getByText('$1.25')).toBeInTheDocument();
    expect(within(charged).getByText('$50.00')).toBeInTheDocument();
    expect(within(charged).getByText('Included in price')).toBeInTheDocument();

    // 12 pieces, supplied inside the Fascia's Price: its own figure is stored, and stated as
    // excluded so it never reads as money someone forgot to add.
    expect(within(free).getByText('12 pcs')).toBeInTheDocument();
    expect(within(free).getByText('$15.00')).toBeInTheDocument();
    expect(within(free).getByText('Not included in price')).toBeInTheDocument();

    // A Fixed Price part has no quantity to state and is charged once.
    const installationRow = screen.getByText('Installation').closest('tr')!;
    expect(within(installationRow).getByText('—')).toBeInTheDocument();
    // A Fixed Price row prints its Price and its Total as the same figure, twice.
    expect(within(installationRow).getAllByText('$250.00')).toHaveLength(2);
    expect(within(installationRow).getByText('Included in price')).toBeInTheDocument();
  });

  it('closes and copies the quote it is showing', () => {
    const { onClose, onCopyToNewQuote } = renderQuote();

    fireEvent.click(screen.getByRole('button', { name: /copy to new quote/i }));
    expect(onCopyToNewQuote).toHaveBeenCalledWith(7);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('the Issued Quote window, a Product Line and its note', () => {
  /** The Product Quote, with the note its Fascia Line was issued with. */
  function fasciaQuotedWith(note: string): IssuedQuoteDetail {
    const detail = issuedQuote();
    return {
      ...detail,
      items: detail.items.map((item) => (item.id === 101 ? { ...item, note } : item)),
    };
  }

  /** The window's columns, left to right, as the head of its table states them. */
  function columnTitles(): string[] {
    return Array.from(document.querySelectorAll('thead th')).map((cell) => cell.textContent ?? '');
  }

  /** Where a named column stands, so a cell is read under its own header rather than by number. */
  function columnOf(title: string): number {
    const index = columnTitles().indexOf(title);
    expect(index, `no column titled ${title}`).toBeGreaterThanOrEqual(0);
    return index;
  }

  /** The cells of the row whose name reads `name`, one per column. */
  function cellsOf(name: string): string[] {
    const row = screen.getByText(name).closest('tr')!;
    return Array.from(row.querySelectorAll('td')).map((cell) => cell.textContent ?? '');
  }

  it('reads back the note a Product Line was issued with, beside the quantity it was sold at', () => {
    renderQuote(fasciaQuotedWith('Pre-bent corners, 4" returns'));

    // The window and the document read the same left to right: the note follows the quantity
    // and stands before the figure the Line adds (the PDF's Col 4: Notes).
    expect(columnTitles()).toEqual([
      'Preview',
      'Product',
      'Color',
      'Price',
      'Quantity',
      'Notes',
      'Total Price',
    ]);

    const fascia = cellsOf('Fascia');
    expect(fascia[columnOf('Notes')]).toBe('Pre-bent corners, 4" returns');
    // The note is a cell of its own: the row's own figures keep their columns.
    expect(fascia[columnOf('Quantity')]).toBe('12.5 lf');
    expect(fascia[columnOf('Total Price')]).toBe('$87.50');
  });

  it('leaves a Line nobody wrote a note on empty, and keeps each Component under its own header', () => {
    renderQuote();

    // A Line with no note prints nothing at all — not a dash, and never the word `undefined`.
    expect(cellsOf('Downpipes')[columnOf('Notes')]).toBe('');
    expect(cellsOf('Steel Plate')[columnOf('Notes')]).toBe('');

    // A Component carries no note, and draws the same number of cells as its Product so its
    // Color, Price, Quantity and Total still stand under their own headers.
    const [, freeBrackets] = screen.getAllByText('Brackets');
    const componentCells = Array.from(freeBrackets.closest('tr')!.querySelectorAll('td')).map(
      (cell) => cell.textContent ?? ''
    );
    expect(componentCells).toHaveLength(columnTitles().length);
    expect(componentCells[columnOf('Color')]).toBe('Galvalume Silver');
    expect(componentCells[columnOf('Price')]).toBe('$1.25');
    expect(componentCells[columnOf('Quantity')]).toBe('12 pcs');
    expect(componentCells[columnOf('Notes')]).toBe('');
    expect(componentCells[columnOf('Total Price')]).toBe('$15.00');
  });
});

describe('the Issued Quote window, priced in Each', () => {
  /** A Service Quote as the archive holds it: two washes of one wall, the second done twice. */
  function issuedServiceQuote(): IssuedQuoteDetail {
    return {
      quote: {
        id: 9,
        quote_number: '2026-0011',
        quote_date: '2026-03-15',
        customer_name: 'Maple Ridge Contracting',
        customer_address: null,
        seller_name: 'Adel',
        down_payment_pct: null,
        senior_discount_pct: null,
        total_cents: 75_000,
        status: 'pending',
        finished_date: null,
        created_by: 'admin',
        created_at: '2026-03-15T00:00:00.000Z',
      },
      items: [
        archived({
          kind: 'service',
          source_service_id: 31,
          service_type: 'inclusive',
          product_name: 'Wall Washing',
          service_price_cents: 25_000,
          unit: 'ea',
          quantity: 1,
          note: 'Front wall, two storeys',
          line_total_cents: 25_000,
        }),
        archived({
          kind: 'service',
          source_service_id: 31,
          service_type: 'inclusive',
          product_name: 'Wall Washing',
          service_price_cents: 25_000,
          unit: 'ea',
          quantity: 2,
          line_total_cents: 50_000,
        }),
      ],
    };
  }

  it('reads back the name, Type, quantity and note it was sold with, and its Price per Unit beneath the name', () => {
    renderQuote(issuedServiceQuote());

    const headers = Array.from(document.querySelectorAll('thead th')).map(
      (cell) => cell.textContent
    );
    expect(headers).toEqual([
      'Preview',
      'Service',
      'Type',
      'Quantity',
      'Notes',
      'Total Price',
    ]);

    const [once, twice] = screen.getAllByText('Wall Washing').map((name) => name.closest('tr')!);
    expect(within(once).getByText('All-inclusive')).toBeInTheDocument();
    expect(within(once).getByText('1 ea')).toBeInTheDocument();
    expect(within(once).getByText('Front wall, two storeys')).toBeInTheDocument();
    expect(within(once).getByText('$250.00')).toBeInTheDocument();
    expect(within(once).getByText('All-inclusive')).toHaveClass('text-[11px]', 'font-normal');
    expect(within(once).getByText('1 ea')).toHaveClass('font-mono', 'tabular-nums');
    expect(within(once).getByText('Front wall, two storeys')).toHaveClass('text-xs');
    expect(within(once).getByText('$250.00')).toHaveClass('font-mono', 'tabular-nums');
    // Where the count multiplies the Price, the row states the Price per Unit beneath the
    // Service's name — the same line the document prints (ADR-0028) — while the billed figure
    // still answers to Total Price alone, with no amount beside the count (ADR-0027).
    const priceLine = within(once).getByText('($250.00/ea)');
    expect(priceLine).toHaveClass('text-[11px]', 'font-normal', 'text-slate-500');
    const quantityCell = within(once).getByText('1 ea').closest('td')!;
    expect(quantityCell.textContent).not.toContain('$250.00');

    expect(within(twice).getByText('2 ea')).toBeInTheDocument();
    expect(within(twice).getByText('($250.00/ea)')).toBeInTheDocument();
    expect(within(twice).getByText('$500.00')).toBeInTheDocument();
    // A Line nobody wrote a note on states the dash, not an empty cell.
    expect(within(twice).getByText('—')).toBeInTheDocument();

    // The bar is the stored total, and nothing on the window recomputes another one.
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('Grand Total');
    expect(dialog.textContent).toContain('$750.00');
    // No Senior Discount was agreed, so the bar states one figure alone.
    expect(dialog.textContent).not.toContain('(-');
  });

  it('states a measure-charged Line by the range its Charge covered, with no amount beside it', () => {
    renderQuote({
      quote: {
        id: 12,
        quote_number: '2026-0013',
        quote_date: '2026-03-15',
        customer_name: 'Maple Ridge Contracting',
        customer_address: null,
        seller_name: 'Adel',
        down_payment_pct: null,
        senior_discount_pct: null,
        total_cents: 28_000,
        status: 'pending',
        finished_date: null,
        created_by: 'admin',
        created_at: '2026-03-15T00:00:00.000Z',
      },
      items: [
        archived({
          kind: 'service',
          source_service_id: 35,
          service_type: 'inclusive',
          product_name: 'Power Wash',
          service_price_cents: 28_000,
          service_range: '1000 – 1500 sf',
          unit: 'sf',
          quantity: null,
          line_total_cents: 28_000,
        }),
      ],
    });

    const row = screen.getByText('Power Wash').closest('tr')!;
    const cells = Array.from(row.querySelectorAll('td'));
    // The Quantity column carries the range the Charge was picked for, and nothing else: a Line
    // by the square foot states no count, so no dash stands beside the range either (ADR-0027).
    expect(cells[3].textContent).toBe('1000 – 1500 sf');
    // The amount the Charge bought answers to Total Price alone: one dollar figure on the row.
    expect(within(row).getByText('$280.00')).toBeInTheDocument();
    expect(row.textContent?.match(/\$/g)).toHaveLength(1);
  });

  it('reads back the goods a Service carried, beneath it, and says which came inside its amount', () => {
    const washing = archived({
      kind: 'service',
      source_service_id: 31,
      service_type: 'inclusive',
      product_name: 'Wall Washing',
      service_price_cents: 25_000,
      unit: 'ea',
      quantity: 1,
      line_total_cents: 25_000,
    });
    const fascia = archived({
      product_name: 'Fascia',
      parent_item_id: washing.id,
      material_type: 'Aluminum',
      color_name: 'Charcoal Slate',
      color_hex: '#36414C',
      product_price_per_lf_cents: 500,
      unit: 'lf',
      quantity: 12,
      in_total: 0,
      line_total_cents: 6_000,
    });
    const brackets = archived({
      product_name: 'Brackets',
      parent_item_id: fascia.id,
      material_type: 'Steel',
      color_name: 'Charcoal Slate',
      color_hex: '#36414C',
      product_price_per_lf_cents: 125,
      unit: 'qty',
      quantity: 6,
      in_total: 1,
      line_total_cents: 1_200,
    });
    renderQuote({
      quote: {
        id: 11,
        quote_number: '2026-0012',
        quote_date: '2026-03-15',
        customer_name: 'Maple Ridge Contracting',
        customer_address: null,
        seller_name: 'Adel',
        down_payment_pct: null,
        senior_discount_pct: null,
        total_cents: 26_200,
        status: 'pending',
        finished_date: null,
        created_by: 'admin',
        created_at: '2026-03-15T00:00:00.000Z',
      },
      items: [washing, fascia, brackets],
    });

    // The goods hang beneath the Service they were sold under, and their parts beneath them.
    const serviceRow = screen.getByText('Wall Washing').closest('tr')!;
    const fasciaRow = screen.getByText('Fascia').closest('tr')!;
    const bracketRow = screen.getByText('Brackets').closest('tr')!;
    expect(serviceRow.compareDocumentPosition(fasciaRow)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    expect(fasciaRow.compareDocumentPosition(bracketRow)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    // No gray grid or row separators: only the left-edge Product and Component accents remain.
    const table = screen.getByRole('table');
    expect(table).not.toHaveClass('ui-table-grid');
    expect(table.querySelector('thead tr')).toHaveClass('border-b-0');
    expect(serviceRow).toHaveClass('bg-white', 'hover:bg-slate-50/60');
    expect(fasciaRow).toHaveClass('bg-white');
    expect(fasciaRow).not.toHaveClass('text-[0.9em]');
    expect(fasciaRow).not.toHaveClass('ui-table-subrow');
    expect(bracketRow).toHaveClass('bg-slate-50/60');
    expect(bracketRow).not.toHaveClass('text-[0.8em]');
    expect(bracketRow).not.toHaveClass('ui-table-subrow');
    expect(bracketRow.querySelector('td')).toHaveClass('py-1.5');
    const fasciaCells = Array.from(fasciaRow.querySelectorAll('td'));
    expect(fasciaCells).toHaveLength(5); // Preview, Service + Type, Quantity, Notes, Total Price.
    expect(fasciaCells[0]).toHaveClass('border-l-[3px]', 'border-l-[#084091]/35');
    expect(fasciaCells[1]).toHaveAttribute('colspan', '2');
    expect(fasciaCells[1]).not.toHaveClass('border-l-[3px]');
    expect(fasciaCells[2]).toHaveTextContent('12 lf');
    expect(fasciaCells[3]).toBeEmptyDOMElement();
    expect(fasciaCells[4]).toHaveTextContent('$60.00');
    const bracketCells = Array.from(bracketRow.querySelectorAll('td'));
    expect(bracketCells[0]).toHaveClass('border-l-[3px]', 'border-l-[#084091]/20');
    expect(bracketCells[1]).not.toHaveClass('border-l-[3px]');

    // Products View supplies the base roles; the PDF supplies only the nested 90%/80% scale.
    expect(table).toHaveClass('text-sm');
    const serviceName = within(serviceRow).getByText('Wall Washing');
    expect(serviceName).toHaveClass('font-medium', 'text-slate-900');
    expect(serviceName.style.fontSize).toBe('');
    const productName = within(fasciaRow).getByText('Fascia').parentElement!;
    expect(productName).toHaveClass('font-medium', 'text-slate-900');
    expect(productName.style.fontSize).toBe('12.6px');
    const componentName = within(bracketRow).getByText('Brackets').parentElement!;
    expect(componentName).toHaveClass('font-medium', 'text-slate-900');
    expect(componentName.style.fontSize).toBe('11.2px');
    expect(within(fasciaRow).getByText('Aluminum').style.fontSize).toBe('9.9px');
    expect(within(bracketRow).getByText('Steel').style.fontSize).toBe('8.8px');
    expect(within(fasciaRow).getByText('($5.00/lf)').style.fontSize).toBe('12.6px');
    expect(within(bracketRow).getByText('($1.25/pc)').style.fontSize).toBe('11.2px');
    expect(within(fasciaRow).getByText('$60.00').style.fontSize).toBe('12.6px');
    expect(within(bracketRow).getByText('$12.00').style.fontSize).toBe('11.2px');

    // Icons share the Service's Preview column and names share its Service-column left edge.
    const servicePreview = serviceRow.querySelector('td')!;
    expect(servicePreview).toHaveClass('px-4');
    expect(servicePreview.querySelector('[aria-label="Wall Washing"]')).not.toBeNull();
    expect(fasciaCells[0]).toHaveClass('pl-[13px]', 'pr-4');
    expect(bracketCells[0]).toHaveClass('pl-[13px]', 'pr-4');
    expect(fasciaCells[0].querySelector('[aria-label="Fascia"]')).not.toBeNull();
    expect(bracketCells[0].querySelector('[aria-label="Brackets"]')).not.toBeNull();
    expect(fasciaCells[1]).toHaveClass('px-4');
    expect(fasciaCells[1]).not.toHaveClass('pl-6');
    expect(bracketCells[1]).not.toHaveClass('pl-12');
    expect(fasciaCells[1].querySelector('[aria-label="Fascia"]')).toBeNull();
    expect(bracketCells[1].querySelector('[aria-label="Brackets"]')).toBeNull();
    expect(fasciaRow.textContent).toContain('Fascia · Charcoal Slate');
    // The fascia came inside the amount above it, so its figure is drawn grey; the brackets were
    // charged, so theirs is drawn in the green the Grand Total is written in.
    expect(within(fasciaRow).getByText('$60.00').className).toContain('text-slate-400');
    expect(within(bracketRow).getByText('$12.00').className).toContain('text-[#2a6f3b]');
  });

  it('offers a Service Quote its document, and keeps the copy shut until it can re-price one', () => {
    renderQuote(issuedServiceQuote());

    // The Service document now prints its own table, so the window offers it. A copy has to
    // re-resolve a Service's Charge, so that door still says nothing it cannot do.
    expect(screen.getByRole('button', { name: /export pdf/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /copy to new quote/i })).toBeNull();
  });
});

describe('the Issued Quote window, a zero price', () => {
  /** The window's columns, left to right, as the head of its table states them. */
  function columnTitles(): string[] {
    return Array.from(document.querySelectorAll('thead th')).map((cell) => cell.textContent ?? '');
  }

  /** The cells of the row whose name reads `name`, one per column. */
  function cellsOf(name: string): string[] {
    const row = screen.getByText(name).closest('tr')!;
    return Array.from(row.querySelectorAll('td')).map((cell) => cell.textContent ?? '');
  }

  it('states no Price on a Product or Component priced at $0.00, and keeps a priced row its own', () => {
    const free = archived({
      product_name: 'Free Fascia',
      combined_price_per_lf_cents: 0,
      quantity: 12,
      line_total_cents: 0,
    });
    const freePart = archived({
      product_name: 'Free Brackets',
      combined_price_per_lf_cents: 0,
      unit: 'qty',
      quantity: 4,
      line_total_cents: 0,
      parent_item_id: free.id,
      in_total: 0,
    });
    const paid = archived({
      product_name: 'Paid Fascia',
      combined_price_per_lf_cents: 700,
      quantity: 12,
      line_total_cents: 8_400,
    });
    renderQuote({
      quote: { ...issuedQuote().quote, total_cents: 8_400 },
      items: [free, freePart, paid],
    });

    const priceCol = columnTitles().indexOf('Price');
    const totalCol = columnTitles().indexOf('Total Price');

    // A zero-priced row states no rate: the Price cell stands empty, never a $0.00 — the same
    // rule the document keeps when it leaves the price line off the Product cell.
    expect(cellsOf('Free Fascia')[priceCol]).toBe('');
    expect(cellsOf('Free Brackets')[priceCol]).toBe('');
    // A priced row keeps its Price.
    expect(cellsOf('Paid Fascia')[priceCol]).toBe('$7.00');
    // The rows still print, and the free Line's own total still answers in its column.
    expect(cellsOf('Free Fascia')[totalCol]).toBe('$0.00');
    expect(cellsOf('Paid Fascia')[totalCol]).toBe('$84.00');
  });

  it('states no price line under a $0.00 Service or good, and keeps a priced one its own', () => {
    const freeService = archived({
      kind: 'service',
      product_name: 'Free Wash',
      service_price_cents: 0,
      unit: 'ea',
      quantity: 1,
      line_total_cents: 0,
    });
    const freeGood = archived({
      product_name: 'Free Fascia',
      parent_item_id: freeService.id,
      product_price_per_lf_cents: 0,
      unit: 'lf',
      quantity: 12,
      in_total: 0,
      line_total_cents: 0,
    });
    const paidService = archived({
      kind: 'service',
      product_name: 'Paid Wash',
      service_price_cents: 25_000,
      unit: 'ea',
      quantity: 1,
      line_total_cents: 25_000,
    });
    const paidGood = archived({
      product_name: 'Paid Fascia',
      parent_item_id: paidService.id,
      product_price_per_lf_cents: 500,
      unit: 'lf',
      quantity: 12,
      in_total: 0,
      line_total_cents: 6_000,
    });
    renderQuote({
      quote: { ...issuedQuote().quote, total_cents: 25_000 },
      items: [freeService, freeGood, paidService, paidGood],
    });

    const freeServiceRow = screen.getByText('Free Wash').closest('tr')!;
    const freeGoodRow = screen.getByText('Free Fascia').closest('tr')!;
    const paidServiceRow = screen.getByText('Paid Wash').closest('tr')!;
    const paidGoodRow = screen.getByText('Paid Fascia').closest('tr')!;

    // No zero rate is stated anywhere: not under the Service's name, not under the good's.
    expect(freeServiceRow.textContent).not.toContain('($0.00');
    expect(freeGoodRow.textContent).not.toContain('($0.00');
    // The priced rows keep the price lines they were sold with.
    expect(within(paidServiceRow).getByText('($250.00/ea)')).toBeInTheDocument();
    expect(within(paidGoodRow).getByText('($5.00/lf)')).toBeInTheDocument();
  });
});
