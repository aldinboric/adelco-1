/**
 * @vitest-environment jsdom
 *
 * The Customer Quote screen, priced.
 *
 * The server-side journey (`server/routes/pricingJourney.test.ts`) answers what gets stored;
 * this file answers what the seller sees while building it. It renders the real
 * `CustomerQuoteView` over a real catalog shape, types into the inputs a seller types into, and
 * checks the figures on the screen against arithmetic done by hand — then checks that the
 * payload the screen sends carries exactly the choices those figures were computed from.
 */

import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  IssuedQuoteDetail,
  MetalColor,
  MetalProduct,
  QuoteDraftComponent,
  QuoteDraftProductLine,
  QuoteDraftServiceGood,
  QuoteDraftServiceLine,
  QuoteDraftState,
  Service,
} from '../types';
import { CustomerQuoteView } from './CustomerQuoteView';

// The calls the screen makes to the server. Mocked so the test reads the payload the
// screen would send, without a quote being issued anywhere.
const { apiFetchMock, downloadProtectedFileMock } = vi.hoisted(() => ({
  apiFetchMock: vi.fn(),
  downloadProtectedFileMock: vi.fn(),
}));
vi.mock('../utils/api', () => ({
  apiFetch: apiFetchMock,
  downloadProtectedFile: downloadProtectedFileMock,
}));

afterEach(() => {
  cleanup();
  apiFetchMock.mockReset();
  downloadProtectedFileMock.mockReset();
});

const STAMP = '2026-03-15T00:00:00.000Z';

/** A Material Type as the catalog returns it. */
function materialType(
  id: number,
  name: string,
  price: number,
  sizes: Array<{ id: number; price: number; length?: number }> = []
) {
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
    sizes: sizes.map((size, index) => ({
      id: size.id,
      material_id: id,
      price_per_lf_cents: size.price,
      width_in: 5,
      gauge: '26',
      length_ft: size.length ?? null,
      sort_order: index,
      created_at: STAMP,
    })),
  };
}

/** A Product as the catalog returns it; every field the screen reads is stated here. */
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
  {
    id: 22,
    name: 'Galvalume Silver',
    hex_code: '#B8C2CC',
    price_per_lf_cents: 0,
    is_available: 1,
    sort_order: 1,
    created_at: STAMP,
    product_count: 0,
  },
  // Withheld from sale: offered by the Products that name it, and sold to none of them.
  {
    id: 23,
    name: 'Bronze',
    hex_code: '#8C6A4A',
    price_per_lf_cents: 0,
    is_available: 0,
    sort_order: 2,
    created_at: STAMP,
    product_count: 0,
  },
];

const fascia = product({
  id: 1,
  name: 'Fascia',
  unit: 'lf',
  materials: [
    materialType(11, 'Aluminum', 500, [
      { id: 111, price: 500, length: 5 },
      { id: 112, price: 700, length: 10 },
    ]),
    materialType(12, 'Steel', 650, [{ id: 121, price: 650, length: 5 }]),
  ],
  component_ids: [2, 5],
});
const brackets = product({
  id: 2,
  name: 'Brackets',
  unit: 'qty',
  is_component: 1,
  materials: [materialType(21, 'Steel', 125)],
});
const downpipes = product({
  id: 3,
  name: 'Downpipes',
  unit: 'lf',
  materials: [materialType(31, 'Metal', 900)],
});
const steelPlate = product({
  id: 4,
  name: 'Steel Plate',
  unit: 'lbs',
  materials: [materialType(41, 'Steel', 250)],
});
const installation = product({
  id: 5,
  name: 'Installation',
  unit: null,
  is_component: 1,
  materials: [materialType(51, 'Standard', 25_000)],
});
const preview = product({
  id: 6,
  name: 'Ribbed Roof Panel',
  unit: 'lf',
  materials: [],
});
// A Product that offers no Colors at all: its Line is complete without one (ADR-0009).
const bareCap = product({
  id: 7,
  name: 'Bare Cap',
  unit: 'qty',
  all_colors: 0,
  color_ids: [],
  materials: [materialType(71, 'Aluminum', 300)],
});
// The same, sold at a flat amount: no Colors and no quantity, but still one charge.
const bareInstallation = product({
  id: 8,
  name: 'Bare Installation',
  unit: null,
  all_colors: 0,
  color_ids: [],
  materials: [materialType(81, 'Standard', 25_000)],
});
// A part whose own Product offers one Color, and that Color is withheld: there is nothing a
// Line could choose, so it cannot be quoted at all (ADR-0013).
const hoodedVent = product({
  id: 9,
  name: 'Hooded Vent',
  unit: 'qty',
  is_component: 1,
  all_colors: 0,
  color_ids: [23],
  materials: [materialType(91, 'Aluminum', 450)],
});
const ventKit = product({
  id: 10,
  name: 'Vent Kit',
  unit: 'qty',
  component_ids: [9],
  materials: [materialType(101, 'Aluminum', 1000)],
});
const products = [
  fascia,
  brackets,
  downpipes,
  steelPlate,
  installation,
  preview,
  bareCap,
  bareInstallation,
  hoodedVent,
  ventKit,
];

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
    quantity_input: '',
    note_input: '',
    components: [],
    ...over,
  };
}

/** One Service Line as the quote form holds it. */
function serviceLine(
  over: Partial<QuoteDraftServiceLine> & Pick<QuoteDraftServiceLine, 'rowKey'>
): QuoteDraftServiceLine {
  return {
    kind: 'service',
    service_id: 31,
    ceiling_qty: null,
    quantity_input: '',
    note_input: '',
    products: [],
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

function draft(over: Partial<QuoteDraftState> = {}): QuoteDraftState {
  return {
    // A draft the seller is building is a Product Quote (ADR-0021); one just cleared is neither.
    kind: 'product',
    customer_name: '',
    customer_address: '',
    seller_name: '',
    quote_date: '2026-03-15',
    down_payment_pct: null,
    senior_discount_pct: null,
    empty_invoice: false,
    items: [],
    copiedFromQuoteNumber: null,
    ...over,
  };
}

const STAMPED_SERVICE = {
  image_path: null,
  price_cents: 25_000,
  is_available: 1,
  sort_order: 0,
  created_at: STAMP,
  charges: [],
};

/** The Services the Service table quotes from, as the catalog returns them. */
const services: Service[] = [
  // The one shape this build prices: a Service charged in Each by a Price of its own.
  { ...STAMPED_SERVICE, id: 31, name: 'Wall Washing', type: 'inclusive', unit: 'ea' },
  { ...STAMPED_SERVICE, id: 32, name: 'Gutter Cleaning', type: 'inclusive', unit: 'ea', price_cents: 18_000 },
  // Withheld from sale: left out of the picker, and still in every issued quote it was sold on.
  { ...STAMPED_SERVICE, id: 33, name: 'Holiday Lights', type: 'inclusive', unit: 'ea', is_available: 0 },
  // Nothing to bill with: a Preview, and a Preview is never quoted.
  { ...STAMPED_SERVICE, id: 34, name: 'Unpriced Washing', type: 'inclusive', unit: 'ea', price_cents: null },
  // Charged by a measure: its amount is one of its Charges, which the Price column picks.
  {
    ...STAMPED_SERVICE,
    id: 35,
    name: 'Power Wash',
    type: 'inclusive',
    unit: 'sf',
    price_cents: null,
    charges: [
      { id: 1, service_id: 35, ceiling_qty: 1000, price_cents: 15_000, sort_order: 0, created_at: STAMP },
      { id: 2, service_id: 35, ceiling_qty: 1500, price_cents: 28_000, sort_order: 1, created_at: STAMP },
    ],
  },
  // A Labor Service: its Charges are ceilings in hours and each amount is per worker, so a Line
  // of it counts the crew that takes the job rather than the hours.
  {
    ...STAMPED_SERVICE,
    id: 36,
    name: 'Crew Time',
    type: 'labor',
    unit: 'wh',
    price_cents: null,
    charges: [
      { id: 3, service_id: 36, ceiling_qty: 3, price_cents: 20_000, sort_order: 0, created_at: STAMP },
      { id: 4, service_id: 36, ceiling_qty: 4, price_cents: 34_000, sort_order: 1, created_at: STAMP },
    ],
  },
  // Priced whole by a single Charge: there is nothing to choose between, so picking the Service
  // picks its one amount.
  {
    ...STAMPED_SERVICE,
    id: 37,
    name: 'Gutter Wash',
    type: 'inclusive',
    unit: 'lf',
    price_cents: null,
    charges: [
      { id: 5, service_id: 37, ceiling_qty: 120, price_cents: 30_000, sort_order: 0, created_at: STAMP },
    ],
  },
];

interface HarnessProps {
  initial: QuoteDraftState;
  onChangeDraft?: (next: QuoteDraftState) => void;
  onQuoteIssued?: (detail: IssuedQuoteDetail) => void;
  onNotify?: (type: 'success' | 'error', text: string) => void;
  onClearDraftConfirmed?: () => void;
  canViewIssued?: boolean;
}

/** The screen as App mounts it: it owns the draft, and every edit comes back through it. */
function Harness({
  initial,
  onChangeDraft,
  onQuoteIssued,
  onNotify,
  onClearDraftConfirmed,
  canViewIssued = true,
}: HarnessProps) {
  const [current, setCurrent] = useState(initial);
  return (
    <CustomerQuoteView
      draft={current}
      onChangeDraft={(next) => {
        setCurrent(next);
        onChangeDraft?.(next);
      }}
      products={products}
      colors={colors}
      services={services}
      canViewIssued={canViewIssued}
      onQuoteIssued={onQuoteIssued ?? (() => {})}
      onClearDraftConfirmed={onClearDraftConfirmed ?? (() => {})}
      onNotify={onNotify ?? (() => {})}
    />
  );
}

function renderQuote(
  initial: QuoteDraftState,
  props: Omit<HarnessProps, 'initial'> = {}
): { container: HTMLElement } {
  const { container } = render(<Harness initial={initial} {...props} />);
  return { container };
}

/**
 * A Save whose issue half succeeds: the issue answers with its quote, and the download of the
 * issued quote's PDF goes through the mocked `downloadProtectedFile`. The quote the issue
 * answers with must carry its `id`, which is what the download's URL is built from.
 */
function mockSaveSuccess(quote: Record<string, unknown>): void {
  apiFetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({ quote, items: [] }),
  });
  downloadProtectedFileMock.mockResolvedValue(undefined);
}

/** The whole footer as text — its summary, unit totals and the Grand Total block. */
function footerText(container: HTMLElement): string {
  return container.querySelector('tfoot')?.textContent ?? '';
}

/**
 * How many columns the table declares, and how many the footer's spans cover. The two must
 * agree: a footer that spans one column too many gets an implicit extra column from the
 * browser, and the Grand Total drifts off the right edge of the figures it adds up.
 */
function tableColumns(container: HTMLElement): { head: number; body: number; foot: number } {
  const table = container.querySelector('table')!;
  const head = table.querySelectorAll('thead tr > th').length;
  const body = table.querySelector('tbody tr:not([aria-hidden])')!.children.length;
  const foot = Array.from(table.querySelectorAll('tfoot tr > td')).reduce(
    (sum, cell) => sum + (cell as HTMLTableCellElement).colSpan,
    0
  );
  return { head, body, foot };
}

/**
 * The words over each column, read from the header cells alone. A picker's width floor rides in
 * the same cell — invisible and aria-hidden — and is not a word over the column, so it is read
 * out of the label.
 */
function headerLabels(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('thead th')).map((cell) =>
    Array.from(cell.childNodes)
      .filter((node) => (node as HTMLElement).getAttribute?.('aria-hidden') !== 'true')
      .map((node) => node.textContent ?? '')
      .join('')
  );
}

/** The Product rows, in order: only a Product's row has a note box. */
function productRows(): HTMLElement[] {
  return screen.getAllByLabelText('Additional note').map((note) => note.closest('tr')!);
}

/** A line's Total Price cell, the only green figure inside its row. */
function lineTotal(row: HTMLElement): string {
  return row.querySelector('td.font-mono.text-sm')?.textContent ?? '';
}

describe('the Customer Quote screen, priced', () => {
  it("shows each Line's money and the Grand Total, per Unit and per Fixed Price", () => {
    const { container } = renderQuote(
      draft({
        items: [
          line({ rowKey: 'a', sizeResolution: { size_id: 112, sizeIssue: null, fallbackSizeLabel: null }, quantity_input: '12.5' }),
          line({ rowKey: 'b', color_id: 22, quantity_input: '3.333' }),
          line({
            rowKey: 'c',
            product_id: 3,
            material_type: 'Metal',
            sizeResolution: { size_id: null, sizeIssue: null, fallbackSizeLabel: null },
            quantity_input: '20',
          }),
          line({
            rowKey: 'd',
            product_id: 4,
            material_type: 'Steel',
            sizeResolution: { size_id: null, sizeIssue: null, fallbackSizeLabel: null },
            quantity_input: '7.5',
          }),
          line({
            rowKey: 'e',
            product_id: 5,
            material_type: 'Standard',
            sizeResolution: { size_id: null, sizeIssue: null, fallbackSizeLabel: null },
            color_id: 21,
            quantity_input: '',
          }),
        ],
      })
    );

    const rows = productRows();
    expect(rows).toHaveLength(5);

    // 12.5 lf x $7.00, 3.333 lf x $5.00 (rounded to the cent once), 20 lf x $9.00,
    // 7.5 lb x $2.50, and the Fixed Price $250.00 charged once.
    expect(lineTotal(rows[0])).toBe('$87.50');
    expect(lineTotal(rows[1])).toBe('$16.67');
    expect(lineTotal(rows[2])).toBe('$180.00');
    expect(lineTotal(rows[3])).toBe('$18.75');
    expect(lineTotal(rows[4])).toBe('$250.00');

    // A Fixed Price Line invites no quantity: it shows the dash and no number input.
    expect(within(rows[4]).queryByRole('spinbutton')).toBeNull();
    expect(within(rows[4]).getAllByText('—').length).toBeGreaterThan(0);

    // 8750 + 1667 + 18000 + 1875 + 25000 = 55292.
    expect(footerText(container)).toContain('Grand Total:$552.92');
    expect(footerText(container)).toContain('5 item(s)');
    // Units are totalled side by side, never added across: 35.83 lf and 7.5 lb.
    expect(footerText(container)).toContain('35.83 lf · 7.5 lbs');
  });

  it('counts a Component only when Include in Price, and reprices the total the moment it is toggled', () => {
    const { container } = renderQuote(
      draft({
        items: [
          line({
            rowKey: 'kit',
            quantity_input: '10',
            components: [
              component({ quantity_input: '40', in_total: true }),
              component({ color_id: 22, quantity_input: '12', in_total: false }),
              component({
                product_id: 5,
                material_type: 'Standard',
                quantity_input: '',
                in_total: true,
              }),
            ],
          }),
        ],
      })
    );

    // The parent is $50.00; $50.00 of brackets are charged, $250.00 of installation is
    // charged, and $15.00 of brackets sit inside the Fascia's Price without being added.
    expect(footerText(container)).toContain('Grand Total:$350.00');
    expect(footerText(container)).toContain('1 item(s)');
    // The parts are in the footer by their own Units: 10 lf and 40 + 12 pieces.
    expect(footerText(container)).toContain('10 lf · 52 pcs');

    // The free part still shows its own figure — muted — and says it is not included.
    const freePill = screen.getByRole('button', { name: 'Not included in price' });
    expect(freePill).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getAllByRole('button', { name: 'Included in price' })).toHaveLength(2);

    fireEvent.click(freePill);

    // $350.00 + $15.00 of brackets now charged.
    expect(footerText(container)).toContain('Grand Total:$365.00');
    expect(screen.getAllByRole('button', { name: 'Included in price' })).toHaveLength(3);
    expect(screen.queryByRole('button', { name: 'Not included in price' })).toBeNull();
  });

  it('opens the Components window from the row inside the table and writes the parts back to it', () => {
    const { container } = renderQuote(
      draft({ items: [line({ rowKey: 'fascia', quantity_input: '10' })] })
    );

    // The Product declares Brackets and Installation; the row carries neither yet.
    fireEvent.click(screen.getByRole('button', { name: 'Add components' }));
    const window = screen.getByRole('dialog');

    fireEvent.change(within(window).getByLabelText('Add a Component'), { target: { value: '2' } });
    fireEvent.change(within(window).getByLabelText('Color for Brackets'), {
      target: { value: '21' },
    });
    fireEvent.change(within(window).getByLabelText('Quantity for Brackets'), {
      target: { value: '40' },
    });
    // Nothing sits beneath the row until the window is confirmed, so what follows is the
    // window's answer rather than a row that was already there.
    expect(container.querySelectorAll('tbody tr.ui-table-subrow')).toHaveLength(0);
    fireEvent.click(within(window).getByRole('button', { name: 'Confirm' }));

    // The window closes, and the part lands beneath the row it was opened from: 40 pcs of
    // Brackets at $1.25, still out of the price, so the Grand Total is the Fascia alone.
    expect(screen.queryByRole('dialog')).toBeNull();
    const parts = Array.from(container.querySelectorAll<HTMLElement>('tbody tr.ui-table-subrow'));
    expect(parts).toHaveLength(1);
    expect(within(parts[0]).getByText('Brackets')).toBeInTheDocument();
    expect(within(parts[0]).getByText('$50.00')).toBeInTheDocument();
    expect(footerText(container)).toContain('Grand Total:$50.00');
    expect(screen.getByRole('button', { name: 'Edit components' })).toBeInTheDocument();
    expect(screen.getByText('(1 component)')).toBeInTheDocument();
  });

  it('re-prices the Line and the Grand Total as the seller types a quantity', () => {
    const onChangeDraft = vi.fn();
    const { container } = renderQuote(
      draft({ items: [line({ rowKey: 'a', quantity_input: '10' })] }),
      { onChangeDraft }
    );

    expect(footerText(container)).toContain('Grand Total:$50.00');

    fireEvent.change(screen.getByLabelText('Quantity (lf)'), { target: { value: '12.5' } });

    // 12.5 lf x $5.00.
    expect(footerText(container)).toContain('Grand Total:$62.50');
    expect(lineTotal(productRows()[0])).toBe('$62.50');
    expect(onChangeDraft).toHaveBeenLastCalledWith(
      expect.objectContaining({
        items: [expect.objectContaining({ quantity_input: '12.5' })],
      })
    );

    // Emptied, the Line is worth nothing, and the screen says why it cannot be issued.
    fireEvent.change(screen.getByLabelText('Quantity (lf)'), { target: { value: '' } });
    expect(footerText(container)).toContain('Grand Total:$0.00');

    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    expect(
      screen.getByText('Line #1: Please enter linear feet greater than 0.')
    ).toBeInTheDocument();
    expect(apiFetchMock).not.toHaveBeenCalled();
  });

  it('refuses to issue a fractional piece count before the server has to', () => {
    renderQuote(
      draft({
        items: [
          line({
            rowKey: 'a',
            product_id: 2,
            material_type: 'Steel',
            sizeResolution: { size_id: null, sizeIssue: null, fallbackSizeLabel: null },
            quantity_input: '2.5',
          }),
        ],
      })
    );

    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    expect(screen.getByText('Line #1: Please enter a whole number of pieces.')).toBeInTheDocument();
    expect(apiFetchMock).not.toHaveBeenCalled();
  });

  it('takes the Senior Discount off the Grand Total and leaves the Down Payment out of the arithmetic', () => {
    const onChangeDraft = vi.fn();
    const { container } = renderQuote(
      draft({
        down_payment_pct: 40,
        senior_discount_pct: 20,
        items: [
          line({
            rowKey: 'a',
            sizeResolution: { size_id: 112, sizeIssue: null, fallbackSizeLabel: null },
            quantity_input: '12.5',
          }),
          line({ rowKey: 'b', color_id: 22, quantity_input: '3.333' }),
          line({
            rowKey: 'c',
            product_id: 3,
            material_type: 'Metal',
            sizeResolution: { size_id: null, sizeIssue: null, fallbackSizeLabel: null },
            quantity_input: '20',
          }),
          line({
            rowKey: 'd',
            product_id: 4,
            material_type: 'Steel',
            sizeResolution: { size_id: null, sizeIssue: null, fallbackSizeLabel: null },
            quantity_input: '7.5',
          }),
          line({
            rowKey: 'e',
            product_id: 5,
            material_type: 'Standard',
            sizeResolution: { size_id: null, sizeIssue: null, fallbackSizeLabel: null },
            quantity_input: '',
          }),
        ],
      }),
      { onChangeDraft }
    );

    // 20% of $552.92 is $110.58 off, leaving $442.34 — and both figures are on screen.
    expect(footerText(container)).toContain('Grand Total:$552.92');
    expect(footerText(container)).toContain('(-20%):$442.34');

    const senior = screen.getByLabelText(/Senior Discount/) as HTMLSelectElement;
    const down = screen.getByLabelText(/Down Payment/) as HTMLSelectElement;
    expect(Array.from(senior.options).map((option) => option.textContent)).toEqual([
      'None',
      '10%',
      '20%',
    ]);
    expect(Array.from(down.options).map((option) => option.textContent)).toEqual([
      'None',
      '40%',
      '50%',
    ]);

    // 10% of $552.92 is $55.29 off, leaving $497.63.
    fireEvent.change(senior, { target: { value: '10' } });
    expect(footerText(container)).toContain('(-10%):$497.63');
    expect(onChangeDraft).toHaveBeenLastCalledWith(
      expect.objectContaining({ senior_discount_pct: 10 })
    );

    // Unset, the bar is the Grand Total alone.
    fireEvent.change(senior, { target: { value: '' } });
    expect(footerText(container)).toContain('Grand Total:$552.92');
    expect(footerText(container)).not.toContain('(-');

    // The Down Payment moves no money: the same Grand Total, at 50% as at 40%.
    fireEvent.change(down, { target: { value: '50' } });
    expect(footerText(container)).toContain('Grand Total:$552.92');
    expect(onChangeDraft).toHaveBeenLastCalledWith(
      expect.objectContaining({ down_payment_pct: 50 })
    );
  });

  it('issues the choices the table priced, with the note and both percentages', async () => {
    const onQuoteIssued = vi.fn();
    const onNotify = vi.fn();
    mockSaveSuccess({ id: 42, quote_number: '2026-0042', total_cents: 7350 });

    const { container } = renderQuote(
      draft({
        customer_name: 'Maple Ridge Contracting',
        customer_address: '12 Ridge Rd, Maple Ridge, BC',
        seller_name: 'Adel',
        down_payment_pct: 40,
        senior_discount_pct: 20,
        items: [
          line({
            rowKey: 'a',
            sizeResolution: { size_id: 112, sizeIssue: null, fallbackSizeLabel: null },
            quantity_input: '10.5',
            note_input: '  North elevation  ',
            components: [component({ quantity_input: '40', in_total: true })],
          }),
        ],
      }),
      { onQuoteIssued, onNotify }
    );

    // What the seller reads before issuing: 10.5 lf at $7.00, plus 40 brackets at $1.25.
    expect(footerText(container)).toContain('Grand Total:$123.50');
    expect(footerText(container)).toContain('(-20%):$98.80');

    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(onQuoteIssued).toHaveBeenCalledTimes(1));

    // One click, both halves: the issue first, then the issued quote's own PDF from the archive.
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = apiFetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/quotes');
    expect(downloadProtectedFileMock).toHaveBeenCalledTimes(1);
    expect(downloadProtectedFileMock).toHaveBeenCalledWith(
      '/api/quotes/42/export/pdf',
      'AdelCo-Quote-2026-0042.pdf'
    );
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      kind: 'product',
      quote_date: '2026-03-15',
      customer_name: 'Maple Ridge Contracting',
      customer_address: '12 Ridge Rd, Maple Ridge, BC',
      seller_name: 'Adel',
      down_payment_pct: 40,
      senior_discount_pct: 20,
      items: [
        {
          kind: 'product',
          product_id: 1,
          material_type: 'Aluminum',
          size_id: 112,
          color_id: 21,
          quantity: 10.5,
          note: 'North elevation',
          components: [
            {
              product_id: 2,
              material_type: 'Steel',
              size_id: null,
              color_id: 21,
              quantity: 40,
              in_total: true,
            },
          ],
        },
      ],
    });
    expect(onNotify).toHaveBeenCalledWith(
      'success',
      'Quote 2026-0042 issued and saved, PDF exported.'
    );
  });

  it('still issues the quote when the PDF export fails after it', async () => {
    const onQuoteIssued = vi.fn();
    const onNotify = vi.fn();
    apiFetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        quote: { id: 42, quote_number: '2026-0042', total_cents: 7350 },
        items: [],
      }),
    });
    downloadProtectedFileMock.mockRejectedValueOnce(new Error('Export failed.'));

    renderQuote(draft({ items: [line({ rowKey: 'a', quantity_input: '10' })] }), {
      onQuoteIssued,
      onNotify,
    });

    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    // The quote is issued either way; only its PDF failed, and the seller hears that.
    await waitFor(() => expect(onQuoteIssued).toHaveBeenCalledTimes(1));
    expect(onNotify).toHaveBeenCalledWith('error', 'Export failed.');
  });

  it('downloads no draft-stamped PDF for a seller who cannot read the issued archive', async () => {
    const onQuoteIssued = vi.fn();
    const onNotify = vi.fn();
    mockSaveSuccess({ id: 42, quote_number: '2026-0042', total_cents: 7350 });

    renderQuote(draft({ items: [line({ rowKey: 'a', quantity_input: '10' })] }), {
      onQuoteIssued,
      onNotify,
      canViewIssued: false,
    });

    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    // The issue still happens; the PDF half is skipped rather than answered with a document
    // stamped DRAFT, which is what the draft export would print after an issue.
    await waitFor(() => expect(onQuoteIssued).toHaveBeenCalledTimes(1));
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
    expect(downloadProtectedFileMock).not.toHaveBeenCalled();
    expect(onNotify).toHaveBeenCalledWith('success', 'Quote 2026-0042 issued and saved.');
  });

  it('begins with only the kind choice, before any metadata or table', () => {
    // A draft starts with no table at all: the kind is what the seller picks, and until they
    // pick one nothing is being quoted (ADR-0021).
    renderQuote(draft({ kind: null }));

    expect(
      screen.getByRole('heading', { name: 'What are you quoting?' })
    ).toBeInstanceOf(HTMLHeadingElement);
    expect(screen.getByRole('button', { name: /Product Quote/i })).toBeInstanceOf(
      HTMLButtonElement
    );
    expect(screen.getByRole('button', { name: /Service Quote/i })).toBeInstanceOf(
      HTMLButtonElement
    );
    expect(screen.getByRole('button', { name: /Product Quote/i })).toHaveClass('ui-choice-card');
    expect(screen.getByRole('button', { name: /Service Quote/i })).toHaveClass('ui-choice-card');
    expect(
      screen.getByRole('heading', { name: 'What are you quoting?' }).closest('section')
    ).toHaveClass('ui-card');
    // Each choice arrives with the rules of its own table, not one paragraph serving neither.
    expect(screen.getByText(/the goods a customer buys/i)).toBeTruthy();
    expect(screen.getByText(/Each line: service, charge range/i)).toBeTruthy();
    // The one rule is neutral guidance, said before the choice rather than after it.
    expect(screen.getByText(/One quote has one kind/i)).toBeTruthy();
    // The choice is the whole screen: no quote metadata form and no kind's columns behind it.
    expect(screen.queryByLabelText(/Customer Name/i)).toBeNull();
    expect(screen.queryByLabelText(/Customer Address/i)).toBeNull();
    expect(screen.queryByLabelText(/Seller Name/i)).toBeNull();
    expect(screen.queryByLabelText('Quote Date')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('records the product kind and reveals the quote form as soon as it is chosen', () => {
    const onChangeDraft = vi.fn();
    renderQuote(draft({ kind: null }), { onChangeDraft });

    fireEvent.click(screen.getByRole('button', { name: /Product Quote/i }));

    const recorded = onChangeDraft.mock.calls.at(-1)?.[0] as QuoteDraftState;
    expect(recorded.kind).toBe('product');
    expect(recorded.items).toHaveLength(1);
    // Both the draft and its Line carry the kind, so one reading of a row says which arm it is.
    expect(recorded.items[0].kind).toBe('product');
    expect(screen.getByLabelText(/Customer Name/i)).toBeInstanceOf(HTMLInputElement);
    expect(screen.getByLabelText(/Customer Name/i).closest('.ui-card')).toHaveClass('ui-toolbar');
    expect(screen.getByRole('table')).toBeInstanceOf(HTMLTableElement);
    expect(screen.queryByRole('heading', { name: 'What are you quoting?' })).toBeNull();
  });

  it('prices a Line whose Product offers no Colors, without asking for one', () => {
    const { container } = renderQuote(
      draft({
        items: [
          line({
            rowKey: 'a',
            product_id: 7,
            material_type: 'Aluminum',
            sizeResolution: { size_id: null, sizeIssue: null, fallbackSizeLabel: null },
            color_id: null,
            quantity_input: '3',
          }),
          line({
            rowKey: 'b',
            product_id: 8,
            material_type: 'Standard',
            sizeResolution: { size_id: null, sizeIssue: null, fallbackSizeLabel: null },
            color_id: null,
            quantity_input: '',
          }),
        ],
      })
    );

    const rows = productRows();
    // No Color is required, so the row reaches its quantity: 3 pieces at $3.00.
    expect(screen.getByLabelText('Quantity (pc)')).toHaveValue(3);
    expect(lineTotal(rows[0])).toBe('$9.00');
    // A Fixed Price Product without Colors still shows its one charge.
    expect(within(rows[1]).queryByRole('spinbutton')).toBeNull();
    expect(lineTotal(rows[1])).toBe('$250.00');
    expect(footerText(container)).toContain('Grand Total:$259.00');
    expect(footerText(container)).toContain('3 pcs');
  });

  it('says a Component offers no available colors, and refuses the quote in the words the server uses', () => {
    renderQuote(
      draft({
        items: [
          line({
            rowKey: 'vent',
            product_id: 10,
            material_type: 'Aluminum',
            sizeResolution: { size_id: null, sizeIssue: null, fallbackSizeLabel: null },
            color_id: 21,
            quantity_input: '2',
            components: [
              component({
                product_id: 9,
                material_type: 'Aluminum',
                color_id: null,
                quantity_input: '1',
              }),
            ],
          }),
        ],
      })
    );

    // The part's own offer holds nothing sellable, so its Color cell says which state that is
    // instead of showing an empty picker (ADR-0013).
    expect(screen.getByText('No available colors')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    expect(
      screen.getByText(
        'Line #1: Component "Hooded Vent" offers no available colors, so it cannot be quoted right now - make one of its Colors available again, or remove it in Components.'
      )
    ).toBeInTheDocument();
    expect(apiFetchMock).not.toHaveBeenCalled();
  });

  it('refuses a draft row whose Component the Product no longer declares', () => {
    const { container } = renderQuote(
      draft({
        items: [
          line({
            rowKey: 'stale',
            quantity_input: '10',
            components: [
              component({
                product_id: 3,
                material_type: 'Metal',
                color_id: 21,
                quantity_input: '20',
              }),
            ],
          }),
        ],
      })
    );

    // The copy leaves such a part out rather than handing the draft one the catalog has stopped
    // declaring; a draft that still carries one cannot be priced or issued (ADR-0005).
    expect(screen.getByText('No longer declared for this Product')).toBeInTheDocument();
    expect(footerText(container)).toContain('Grand Total:$50.00');

    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    expect(
      screen.getByText(
        'Line #1: Component "Downpipes" is no longer declared by this Product - declare it again in Products, or remove it in Components.'
      )
    ).toBeInTheDocument();
    expect(apiFetchMock).not.toHaveBeenCalled();
  });

  it('keeps the footer spanning exactly the columns the table declares', () => {
    // A priced Line adds Quantity and Total Price: ten columns, and the Grand Total takes
    // the last two before the remove column, so its right edge is the Total Price's.
    const priced = renderQuote(draft({ items: [line({ rowKey: 'a', quantity_input: '10' })] }));
    expect(tableColumns(priced.container)).toEqual({ head: 10, body: 10, foot: 10 });
    cleanup();

    // A Line still being filled has neither money column: eight columns, and the footer
    // covers all of them without inventing a ninth.
    const filling = renderQuote(
      draft({
        items: [
          line({
            rowKey: 'a',
            product_id: null,
            material_type: '',
            sizeResolution: { size_id: null, sizeIssue: null, fallbackSizeLabel: null },
            color_id: null,
            quantity_input: '',
          }),
        ],
      })
    );
    expect(tableColumns(filling.container)).toEqual({ head: 8, body: 8, foot: 8 });
    cleanup();

    // An Empty invoice drops the three columns the switch turns off, and the
    // footer covers the seven that remain whether the rows have reached pricing or not.
    const quiet = renderQuote(
      draft({
        empty_invoice: true,
        items: [line({ rowKey: 'a', quantity_input: '10' })],
      })
    );
    expect(tableColumns(quiet.container)).toEqual({ head: 7, body: 7, foot: 7 });
    cleanup();

    const quietFilling = renderQuote(
      draft({
        empty_invoice: true,
        items: [line({ rowKey: 'a', product_id: null, material_type: '', color_id: null })],
      })
    );
    expect(tableColumns(quietFilling.container)).toEqual({ head: 7, body: 7, foot: 7 });
  });

  it('stands no row between a Product group and the next', () => {
    // A Product's own rule separates it from the group above it, so the body holds one row per
    // Product plus one per Component and nothing else: no empty band under the Components.
    const { container } = renderQuote(
      draft({
        items: [
          line({ rowKey: 'a', quantity_input: '10', components: [component()] }),
          line({ rowKey: 'b', quantity_input: '5' }),
        ],
      })
    );

    const table = container.querySelector('table')!;
    const rows = Array.from(table.querySelectorAll('tbody tr'));
    const columns = table.querySelectorAll('thead tr > th').length;

    // Two Products and the one Component beneath the first.
    expect(rows).toHaveLength(3);
    expect(rows.filter((row) => row.classList.contains('ui-table-subrow'))).toHaveLength(1);
    // Every row fills the grid on its own, so nothing is left over to stand between groups.
    for (const row of rows) expect(row.children).toHaveLength(columns);
  });

  it('never offers a Preview in the product picker, and names one that a copied draft brought back', () => {
    renderQuote(draft({ items: [line({ rowKey: 'a', quantity_input: '10' })] }));

    // A Preview has no Material Types to price from, so it is not a choice.
    expect(screen.queryByRole('option', { name: /Ribbed Roof Panel/ })).toBeNull();
    expect(screen.getByRole('option', { name: /Fascia/ })).toBeInTheDocument();

    // A draft holding one anyway says why, and cannot be issued.
    cleanup();
    renderQuote(
      draft({
        items: [
          line({
            rowKey: 'a',
            product_id: 6,
            material_type: '',
            sizeResolution: { size_id: null, sizeIssue: null, fallbackSizeLabel: null },
            color_id: null,
            fallbackProductName: 'Ribbed Roof Panel',
          }),
        ],
      })
    );
    expect(
      screen.getByText(
        /Product “Ribbed Roof Panel” has no material types - a Preview cannot be quoted./
      )
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /save/i })).toBeDisabled();
  });

  it('says a Copied Quote re-priced from today, and asks for a replacement for a lost Size', () => {
    renderQuote(
      draft({
        copiedFromQuoteNumber: '2026-0003',
        items: [
          line({
            rowKey: 'a',
            sizeResolution: {
              size_id: null,
              sizeIssue: 'deleted',
              fallbackSizeLabel: '26 ga 5" x 5\'',
            },
            quantity_input: '10',
          }),
        ],
      })
    );

    expect(screen.getByText(/Copied from Quote 2026-0003/)).toBeInTheDocument();
    // The note names the catalog rather than one of its tables: a copy re-reads a Service's
    // amount as well as a Product's Price (ADR-0022).
    expect(
      screen.getByText('Prices refreshed from the catalog as it stands today.')
    ).toBeInTheDocument();
    expect(screen.getByText(/no longer available, please select a new one/)).toBeInTheDocument();
    // An unresolved Size is not priced by guesswork, so the quote cannot be issued.
    expect(screen.getByRole('button', { name: /save/i })).toBeDisabled();
  });

  it('marks a Copied Line whose Material Type was renamed, and asks for a replacement by its old name', () => {
    // The quote was issued on Aluminum, and the catalog has since renamed that Material Type:
    // the copy carries the name it was sold under, which matches none of the Product's own.
    renderQuote(
      draft({
        copiedFromQuoteNumber: '2026-0004',
        items: [
          line({
            rowKey: 'a',
            material_type: 'Galvanized',
            sizeResolution: { size_id: null, sizeIssue: null, fallbackSizeLabel: null },
            quantity_input: '10',
          }),
        ],
      })
    );

    // No option matches the name it was sold under, so the picker offers none of them — and the
    // cell is marked rather than reading as a choice nobody has made yet.
    const [row] = productRows();
    const materialPicker = within(row)
      .getAllByRole('combobox')
      .find(
        (picker) =>
          within(picker).queryByRole('option', { name: '-- Select material type --' }) !== null
      )!;
    expect(materialPicker.className).toContain('border-red-500');

    // Nothing about the row is silently worth nothing: pressing Issue names the Material Type
    // the catalog lost, instead of letting the seller hear it from the server afterwards.
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    expect(
      screen.getByText(
        'Line #1: Material Type "Galvanized" is no longer offered - please select a replacement.'
      )
    ).toBeInTheDocument();
    expect(apiFetchMock).not.toHaveBeenCalled();
  });
});

describe('an Empty invoice', () => {
  /** The footer's switch, as the seller flips it. */
  function flipSwitch(): void {
    fireEvent.click(screen.getByLabelText('Empty invoice'));
  }

  it('turns the Quantity, Notes and Total Price columns off, and leaves the rest of the table standing', () => {
    const onChangeDraft = vi.fn();
    const { container } = renderQuote(
      draft({
        items: [
          line({
            rowKey: 'a',
            quantity_input: '10',
            note_input: 'North elevation',
            components: [component({ quantity_input: '40' })],
          }),
        ],
      }),
      { onChangeDraft }
    );

    // As it has always been: ten columns, 10 lf at $5.00 plus 40 brackets at $1.25.
    expect(tableColumns(container)).toEqual({ head: 10, body: 10, foot: 10 });
    expect(footerText(container)).toContain('Grand Total:$100.00');
    expect(screen.getByLabelText('Additional note')).toBeInTheDocument();

    flipSwitch();

    // The switch is the draft's, and the three columns it turns off are gone — # through
    // Components and the remove button — with the footer's spans still covering exactly those
    // seven.
    expect(onChangeDraft).toHaveBeenLastCalledWith(
      expect.objectContaining({ empty_invoice: true })
    );
    expect(tableColumns(container)).toEqual({ head: 7, body: 7, foot: 7 });
    expect(screen.queryByText('Quantity')).toBeNull();
    expect(screen.queryByText('Notes')).toBeNull();
    expect(screen.queryByText('Total Price')).toBeNull();
    expect(screen.queryByLabelText('Additional note')).toBeNull();
    expect(screen.queryByLabelText('Quantity (lf)')).toBeNull();
    expect(screen.queryByLabelText('Quantity for Brackets')).toBeNull();

    // Nothing is billed, so the bar keeps its label and its colon and states no amount — and
    // the measures the columns would have added up are gone with them.
    expect(footerText(container)).toContain('1 item(s)');
    expect(footerText(container)).toContain('Grand Total:');
    expect(footerText(container)).not.toContain('$');
  });

  it('exports an Empty invoice document, whatever the rows still hold', async () => {
    // jsdom has no object URLs of its own; the download itself is not what this test reads.
    URL.createObjectURL = vi.fn(() => 'blob:quote');
    URL.revokeObjectURL = vi.fn();
    apiFetchMock.mockResolvedValue({ ok: true, blob: async () => new Blob(['%PDF-1.7']) });
    const onQuoteIssued = vi.fn();
    const onNotify = vi.fn();

    renderQuote(
      draft({
        empty_invoice: true,
        down_payment_pct: 40,
        items: [
          line({
            rowKey: 'a',
            quantity_input: '10.5',
            note_input: 'North elevation',
            components: [component({ quantity_input: '40', in_total: true })],
          }),
        ],
      }),
      { onQuoteIssued, onNotify }
    );

    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledTimes(1));

    const [url, init] = apiFetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/quotes/draft/export/pdf');
    expect(JSON.parse(String(init.body))).toEqual({
      kind: 'product',
      quote_date: '2026-03-15',
      customer_name: null,
      customer_address: null,
      seller_name: null,
      down_payment_pct: 40,
      senior_discount_pct: null,
      empty_invoice: true,
      items: [
        {
          kind: 'product',
          product_id: 1,
          material_type: 'Aluminum',
          size_id: 111,
          color_id: 21,
          quantity: null,
          note: null,
          components: [
            {
              product_id: 2,
              material_type: 'Steel',
              size_id: null,
              color_id: 21,
              quantity: null,
              in_total: true,
            },
          ],
        },
      ],
    });
    // The switch turns Save into an export-only path: one call, no issue, and the seller is told.
    expect(onQuoteIssued).not.toHaveBeenCalled();
    expect(onNotify).toHaveBeenCalledWith(
      'success',
      'PDF exported. The quote remains a draft - it was not issued.'
    );
  });

  it('exports a Service Quote’s own document, kind and all', async () => {
    // The switch-on Save is the one path that still posts a draft export, so it is where the
    // payload's kind is read: it names the kind whose table the server lays out, so a Service
    // Quote is never printed through a Product's columns. (A Save that issues downloads the
    // issued quote's own PDF from the archive instead — no payload is posted for it.)
    const onQuoteIssued = vi.fn();
    const onNotify = vi.fn();
    URL.createObjectURL = vi.fn(() => 'blob:quote');
    URL.revokeObjectURL = vi.fn();
    apiFetchMock.mockResolvedValue({ ok: true, blob: async () => new Blob(['%PDF-1.7']) });

    renderQuote(
      draft({
        kind: 'service',
        empty_invoice: true,
        items: [serviceLine({ rowKey: 'a', quantity_input: '2' })],
      }),
      { onQuoteIssued, onNotify }
    );

    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledTimes(1));

    const [url, init] = apiFetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/quotes/draft/export/pdf');
    expect(JSON.parse(String(init.body))).toEqual({
      kind: 'service',
      quote_date: '2026-03-15',
      customer_name: null,
      customer_address: null,
      seller_name: null,
      down_payment_pct: null,
      senior_discount_pct: null,
      empty_invoice: true,
      items: [
        {
          kind: 'service',
          service_id: 31,
          ceiling_qty: null,
          quantity: null,
          note: null,
          products: [],
        },
      ],
    });
    expect(onQuoteIssued).not.toHaveBeenCalled();
    expect(downloadProtectedFileMock).not.toHaveBeenCalled();
  });

  it('keeps Save open with the switch on, as the export-only path', () => {
    renderQuote(
      draft({ empty_invoice: true, items: [line({ rowKey: 'a', quantity_input: '10' })] })
    );

    // An issued Line is one that bills, so the switch turns Save into an export-only path
    // rather than closing it.
    expect(screen.getByRole('button', { name: /save/i })).toBeEnabled();
  });

  it('asks for every other column before exporting', () => {
    renderQuote(
      draft({
        empty_invoice: true,
        items: [line({ rowKey: 'a', material_type: '', quantity_input: '' })],
      })
    );

    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    expect(screen.getByText('Line #1: Please select a Material Type.')).toBeInTheDocument();
    expect(apiFetchMock).not.toHaveBeenCalled();
  });
});

describe('the Customer Quote screen, priced in Each', () => {
  /** The Service rows, in order: only a Service's row has a note box named for it. */
  function serviceRows(): HTMLElement[] {
    return screen.getAllByLabelText('Service note').map((note) => note.closest('tr')!);
  }

  /** A Service Line's Total Price cell, the only green figure inside its row. */
  function serviceLineTotal(row: HTMLElement): string {
    return row.querySelector('td.font-mono.text-sm')?.textContent ?? '';
  }

  it('bills one Each at the Price and two more, and states the Each in the totals bar', () => {
    const { container } = renderQuote(
      draft({
        kind: 'service',
        // The shares of the Grand Total are the quote's, not the table's, so they still apply.
        down_payment_pct: 40,
        senior_discount_pct: 20,
        items: [
          serviceLine({ rowKey: 'a', quantity_input: '1' }),
          serviceLine({ rowKey: 'b', service_id: 32, quantity_input: '2' }),
        ],
      })
    );

    const [once, twice] = serviceRows();
    // $250.00 for washing the wall once, and $360.00 for two gutter cleanings at $180.00.
    expect(serviceLineTotal(once)).toContain('$250.00');
    expect(serviceLineTotal(twice)).toContain('$360.00');

    // Every figure on the screen adds up by hand: $250.00 + $360.00 = $610.00.
    expect(footerText(container)).toContain('$610.00');
    // The bar counts the work in Each, beside the products' own measures (ADR-0021).
    expect(footerText(container)).toContain('3 ea');
    // The Type is stated on the row, and the amount the catalog holds stands beside it.
    expect(once.textContent).toContain('All-inclusive');
    expect(once.textContent).toContain('$250.00/ea');

    // The Senior Discount behaves here exactly as it does on a Product Quote: 20% of $610.00 is
    // $122.00 off, leaving $488.00.
    expect(footerText(container)).toContain('(-20%)');
    expect(footerText(container)).toContain('$488.00');
  });

  it('prices a row as the seller types the count, and bills nothing before it', () => {
    const { container } = renderQuote(
      draft({ kind: 'service', items: [serviceLine({ rowKey: 'a' })] })
    );

    const [row] = serviceRows();
    expect(serviceLineTotal(row)).toContain('$0.00');

    fireEvent.change(within(row).getByLabelText('Quantity (ea)'), { target: { value: '2' } });
    expect(serviceLineTotal(serviceRows()[0])).toContain('$500.00');
    expect(footerText(container)).toContain('$500.00');
  });

  it('offers every Service that is sold and complete, whether it charges in Each or by a measure', () => {
    renderQuote(
      draft({ kind: 'service', items: [serviceLine({ rowKey: 'a' })] })
    );

    const picker = screen.getByRole('combobox', { name: 'Service' }) as HTMLSelectElement;
    const offered = Array.from(picker.options).map((option) => option.textContent);

    // The name is offered with the amount the catalog holds: an Each Service's one Price, and
    // the least a measure-charged Service asks, since its schedule names a range per amount.
    expect(offered).toEqual([
      '-- Select service --',
      'Wall Washing ($250.00/ea)',
      'Gutter Cleaning ($180.00/ea)',
      'Power Wash (from $150.00)',
      'Crew Time (from $200.00)',
      'Gutter Wash (from $300.00)',
    ]);
    // Withheld and a Preview are both left out (ADR-0018): neither has work to quote.
    expect(offered.join(' ')).not.toContain('Holiday Lights');
    expect(offered.join(' ')).not.toContain('Unpriced Washing');
  });

  it('draws the Service table, not the Product one', () => {
    const { container } = renderQuote(
      draft({ kind: 'service', items: [serviceLine({ rowKey: 'a', quantity_input: '1' })] })
    );

    const headers = headerLabels(container);
    expect(headers).toEqual([
      '#',
      'Service',
      'Type',
      'Quantity',
      'Products & Components',
      'Notes',
      'Total Price',
      '',
    ]);
    // No Material Type, Size or Color anywhere: a Service holds none of the three.
    expect(container.textContent).not.toContain('Material Type');
    expect(container.textContent).not.toContain('Select color');
  });

  it('sizes its columns from content and holds only the two pickers to the catalog floor', () => {
    const { container } = renderQuote(
      draft({ kind: 'service', items: [serviceLine({ rowKey: 'a', quantity_input: '1' })] })
    );

    // No width is declared on any column: the table sizes them from their content, as the
    // Product table does.
    expect(container.querySelectorAll('colgroup col')).toHaveLength(0);

    // The two pickers hold their columns to the longest choice the catalog offers, read from
    // the same labels the pickers state: the Service picker and the Charge picker, which lives
    // in the Quantity column and states the range alone (ADR-0027).
    const floors = Array.from(
      container.querySelectorAll('thead th span[aria-hidden="true"]')
    ).map((span) => span.textContent);
    expect(floors).toEqual(['Gutter Cleaning ($180.00/ea)', '1000 – 1500 sf']);

    // The footer covers exactly the columns the header declares: no implicit extra column for
    // the Grand Total to drift into.
    expect(tableColumns(container)).toEqual({ head: 8, body: 8, foot: 8 });
  });

  it('sends a Service Quote payload: the kind, each Service, its count of work and its note', async () => {
    mockSaveSuccess({ id: 3, quote_number: '2026-0010', quote_date: '2026-03-15', total_cents: 75_000 });

    renderQuote(
      draft({
        kind: 'service',
        customer_name: 'Maple Ridge Contracting',
        down_payment_pct: 40,
        senior_discount_pct: 20,
        items: [
          serviceLine({ rowKey: 'a', quantity_input: '1', note_input: 'Front wall' }),
          serviceLine({ rowKey: 'b', quantity_input: '2' }),
        ],
      })
    );

    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledTimes(1));
    const [path, init] = apiFetchMock.mock.calls[0];
    expect(path).toBe('/api/quotes');
    // The second half of the Save downloads the issued quote's own PDF from the archive.
    expect(downloadProtectedFileMock).toHaveBeenCalledWith(
      '/api/quotes/3/export/pdf',
      'AdelCo-Quote-2026-0010.pdf'
    );

    const sent = JSON.parse((init as RequestInit).body as string);
    expect(sent.kind).toBe('service');
    expect(sent.customer_name).toBe('Maple Ridge Contracting');
    // Both shares of the Grand Total travel as they do on a Product Quote.
    expect(sent.down_payment_pct).toBe(40);
    expect(sent.senior_discount_pct).toBe(20);
    // An Each Line names no ceiling: its amount is a Price per unit, not a range of work.
    expect(sent.items).toEqual([
      {
        kind: 'service',
        service_id: 31,
        ceiling_qty: null,
        quantity: 1,
        note: 'Front wall',
        products: [],
      },
      { kind: 'service', service_id: 31, ceiling_qty: null, quantity: 2, note: null, products: [] },
    ]);
  });

  it('refuses half a count of work on the screen, before the server is asked', async () => {
    renderQuote(
      draft({ kind: 'service', items: [serviceLine({ rowKey: 'a', quantity_input: '1.5' })] })
    );

    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    expect(await screen.findByText(/whole count of work/i)).toBeTruthy();
    expect(apiFetchMock).not.toHaveBeenCalled();
  });

  it('offers no door to the other kind: the kind is taken once', () => {
    renderQuote(
      draft({ kind: 'service', items: [serviceLine({ rowKey: 'a', quantity_input: '1' })] })
    );

    // The kind is taken in the empty state, by the card that owns the draft. This card changes
    // none of it, so nothing beside Go Back offers the other table (ADR-0021).
    expect(screen.queryByRole('button', { name: /change the kind of quote/i })).toBeNull();
    expect(screen.queryByText(/^Change$/)).toBeNull();
  });

  it('keeps Go Back in reach when the draft names a kind and holds no row', () => {
    const onClearDraftConfirmed = vi.fn();
    renderQuote(draft({ kind: 'product', items: [] }), { onClearDraftConfirmed });

    // A draft that holds only its kind has still chosen something to lose, and clearing it is
    // the one way back to the empty state where the other table is offered.
    fireEvent.click(screen.getByRole('button', { name: /go back/i }));

    expect(onClearDraftConfirmed).toHaveBeenCalledTimes(1);
  });

  it('records the service kind as soon as the seller chooses a Service Quote', () => {
    const onChangeDraft = vi.fn();
    renderQuote(draft({ kind: null }), { onChangeDraft });

    fireEvent.click(screen.getByRole('button', { name: /Service Quote/i }));

    const recorded = onChangeDraft.mock.calls.at(-1)?.[0] as QuoteDraftState;
    expect(recorded.kind).toBe('service');
    expect(recorded.items).toHaveLength(1);
    expect(recorded.items[0].kind).toBe('service');
  });

  it('keeps the Type read, and leaves the Quantity column without a count for an Empty invoice', () => {
    const { container } = renderQuote(
      draft({
        kind: 'service',
        empty_invoice: true,
        items: [serviceLine({ rowKey: 'a', quantity_input: '2' })],
      })
    );

    const headers = headerLabels(container);
    // The switch turns the note and the total off together and leaves the Quantity column
    // standing: it holds the Charge picker a measure-charged Line is priced from (ADR-0027).
    expect(headers).toEqual(['#', 'Service', 'Type', 'Quantity', 'Products & Components', '']);
    expect(tableColumns(container)).toEqual({ head: 6, body: 6, foot: 6 });

    // The Type still says what the work is, and the goods door stands in its own column.
    const cells = Array.from(container.querySelectorAll('tbody tr td'));
    expect(cells).toHaveLength(6);
    expect(cells[2].textContent).toBe('All-inclusive');
    // An Each Line names no range and the switch asks for no count, so its Quantity cell
    // states nothing: no picker, no input, and none of the catalog's figures.
    expect(cells[3].textContent?.trim()).toBe('');
    expect(cells[3].textContent).not.toContain('$250.00');
    expect(cells[4].textContent).toContain('Add products');
  });
});

describe('the Customer Quote screen, priced by a Charge', () => {
  /** The Service rows, in order: only a Service's row has a note box named for it. */
  function serviceRows(): HTMLElement[] {
    return screen.getAllByLabelText('Service note').map((note) => note.closest('tr')!);
  }

  /** A Service Line's Total Price cell, the only green figure inside its row. */
  function serviceLineTotal(row: HTMLElement): string {
    return row.querySelector('td.font-mono.text-sm')?.textContent ?? '';
  }

  it('bills the Charge the seller picks once per worker, and names it by its range', () => {
    const { container } = renderQuote(
      draft({
        kind: 'service',
        items: [
          serviceLine({ rowKey: 'a', service_id: 36, ceiling_qty: 4, quantity_input: '2' }),
        ],
      })
    );

    const [row] = serviceRows();
    // Two workers on the 3 – 4 wh Charge at $340.00 owe $680.00 by hand, and the Quantity
    // column's picker says which Charge bought that figure — by its range alone, with no
    // amount beside it (ADR-0027). Where the crew multiplies the Charge's amount, the row
    // states that amount per unit beside the Service's name — `($340.00/wh)` — using the same
    // per-unit amount the document prints beneath its name (ADR-0028).
    expect(row.textContent).toContain('3 – 4 wh');
    expect(row.textContent).toContain('($340.00/wh)');
    // The price sits beside the Service's name in the one flex line, as the Products table
    // places a Product's price beside its name — not on a line of its own beneath it.
    expect(within(row).getByText('($340.00/wh)').parentElement).toBe(
      within(row).getByText('Crew Time').parentElement
    );
    const quantityCell = within(row).getByLabelText('Charge range').closest('td')!;
    expect(quantityCell.textContent).toContain('3 – 4 wh');
    expect(quantityCell.textContent).not.toContain('$340.00');
    expect(serviceLineTotal(row)).toContain('$680.00');
    expect(footerText(container)).toContain('$680.00');
    // The Type says what the amount already contains, and the crew is drawn as a crew beneath
    // the range picker.
    expect(row.textContent).toContain('Labor');
    expect(within(row).getByLabelText('Workers')).toHaveValue(2);
    expect(row.textContent).toContain('Workers ×');
    // A crew is a composition of the work and not an amount of it, so the bar counts no measure.
    expect(footerText(container)).not.toContain('2 wh');
    expect(footerText(container)).not.toContain('2 ea');
  });

  it('re-prices the row the moment the seller picks another Charge', () => {
    const { container } = renderQuote(
      draft({
        kind: 'service',
        items: [
          serviceLine({ rowKey: 'a', service_id: 36, ceiling_qty: 4, quantity_input: '2' }),
        ],
      })
    );

    const [row] = serviceRows();
    // The picker offers the schedule, each point written as its range alone.
    const picker = within(row).getByLabelText('Charge range') as HTMLSelectElement;
    expect(Array.from(picker.options).map((option) => option.textContent)).toEqual([
      '-- Select charge --',
      'Up to 3 wh',
      '3 – 4 wh',
    ]);

    fireEvent.change(picker, { target: { value: '3' } });
    // Two workers on the cheaper Charge are $400.00, worked out by hand.
    expect(serviceLineTotal(serviceRows()[0])).toContain('$400.00');
    expect(footerText(container)).toContain('$400.00');
  });

  it('bills a job by the square foot its picked amount once, and asks for no count of it', () => {
    const { container } = renderQuote(
      draft({
        kind: 'service',
        items: [
          serviceLine({ rowKey: 'a', service_id: 35, ceiling_qty: 1500, quantity_input: '40' }),
        ],
      })
    );

    const [row] = serviceRows();
    // $280.00 covers 1000 – 1500 sf, and the 40 the row still holds multiplies nothing. The
    // picker states the range alone; the amount answers to Total Price (ADR-0027), so the one
    // $280.00 on the row is the total, never a figure beside the range.
    expect(row.textContent).toContain('1000 – 1500 sf');
    expect(row.textContent?.match(/\$280\.00/g)).toHaveLength(1);
    expect(serviceLineTotal(row)).toContain('$280.00');
    expect(footerText(container)).toContain('$280.00');
    // There is no count to type, and no crew: the picked Charge is the whole of the row's money.
    expect(within(row).queryByLabelText('Workers')).toBeNull();
    expect(within(row).queryByLabelText('Quantity (ea)')).toBeNull();
  });

  it('sends the Charge each row picked, and no count where the row asks for none', async () => {
    mockSaveSuccess({ id: 8, quote_number: '2026-0011', quote_date: '2026-03-15', total_cents: 96_000 });

    renderQuote(
      draft({
        kind: 'service',
        items: [
          serviceLine({ rowKey: 'a', service_id: 36, ceiling_qty: 4, quantity_input: '2' }),
          serviceLine({ rowKey: 'b', service_id: 35, ceiling_qty: 1000, quantity_input: '' }),
        ],
      })
    );

    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledTimes(1));
    const [, init] = apiFetchMock.mock.calls[0];
    const sent = JSON.parse((init as RequestInit).body as string);
    // A crew of two names the Charge by its ceiling; a job priced whole names one and no count.
    expect(sent.items).toEqual([
      { kind: 'service', service_id: 36, ceiling_qty: 4, quantity: 2, note: null, products: [] },
      { kind: 'service', service_id: 35, ceiling_qty: 1000, quantity: null, note: null, products: [] },
    ]);
  });

  it('prices a Service holding a single Charge, which leaves nothing to choose between', async () => {
    mockSaveSuccess({ id: 9, quote_number: '2026-0012', quote_date: '2026-03-15', total_cents: 30_000 });

    const { container } = renderQuote(
      draft({ kind: 'service', items: [serviceLine({ rowKey: 'a', service_id: 37 })] })
    );

    const [row] = serviceRows();
    // The one Charge states its range alone, and the row bills it once.
    expect(row.textContent).toContain('Up to 120 lf');
    expect(serviceLineTotal(row)).toContain('$300.00');
    expect(within(row).queryByLabelText('Charge range')).toBeNull();
    expect(footerText(container)).toContain('$300.00');

    // The Charge travels as the point the row was priced at, even though nobody had to pick it.
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledTimes(1));
    const [, init] = apiFetchMock.mock.calls[0];
    const sent = JSON.parse((init as RequestInit).body as string);
    expect(sent.items).toEqual([
      { kind: 'service', service_id: 37, ceiling_qty: 120, quantity: null, note: null, products: [] },
    ]);
  });

  it('marks nothing red on a Service Line whose Charge nobody has picked yet', () => {
    // The seller starts a Service quote and picks the work; the Charge that prices the job is his
    // to choose, and until he chooses it the row waits the way a Product's row waits for a Size.
    renderQuote(draft({ kind: null, items: [] }));

    fireEvent.click(screen.getByRole('button', { name: /Service Quote/i }));
    fireEvent.change(screen.getByLabelText('Service'), { target: { value: '36' } });

    const [row] = serviceRows();
    const picker = within(row).getByLabelText('Charge range');
    // Nothing anywhere in the row is red and nothing is said: an unpicked Charge is not a mistake.
    expect(picker.className).not.toContain('border-red-500');
    expect(picker.closest('td')?.className).not.toContain('bg-red-50');
    expect(row.querySelector('.bg-red-50')).toBeNull();
    expect(row.querySelector('.text-red-700')).toBeNull();
    expect(within(row).queryByText(/Pick the charge that prices this job/i)).toBeNull();
    // The picker still states every Charge the Service offers, one of them yet to be chosen.
    expect((picker as HTMLSelectElement).value).toBe('');
    expect(picker.textContent).toContain('3 – 4 wh');
  });

  it('asks for a Charge before issuing, rather than billing a row nobody priced', async () => {
    renderQuote(
      draft({ kind: 'service', items: [serviceLine({ rowKey: 'a', service_id: 36, quantity_input: '2' })] })
    );

    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    expect(await screen.findByText(/Please pick the charge that prices this job/i)).toBeTruthy();
    expect(apiFetchMock).not.toHaveBeenCalled();
  });

  it('refuses half a worker sooner than the server would', async () => {
    renderQuote(
      draft({
        kind: 'service',
        items: [serviceLine({ rowKey: 'a', service_id: 36, ceiling_qty: 4, quantity_input: '1.5' })],
      })
    );

    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    expect(await screen.findByText(/whole number of workers/i)).toBeTruthy();
    expect(apiFetchMock).not.toHaveBeenCalled();
  });

  it('keeps the range and drops the amount for an Empty invoice', () => {
    const { container } = renderQuote(
      draft({
        kind: 'service',
        empty_invoice: true,
        items: [
          serviceLine({ rowKey: 'a', service_id: 35, ceiling_qty: 1500, quantity_input: '' }),
        ],
      })
    );

    const cells = Array.from(container.querySelectorAll('tbody tr td'));
    // The Quantity column keeps the range and states no amount. Under the switch it is the
    // fourth cell — #, Service, Type, Quantity — and it holds the picker alone (ADR-0027).
    expect(cells[3].textContent).toContain('1000 – 1500 sf');
    expect(cells[3].textContent).not.toContain('$280.00');
    // An issued Line is one that bills, so with the switch on Save is the export-only path
    // rather than a closed door.
    expect(screen.getByRole('button', { name: /save/i })).toBeEnabled();
  });
});

describe('a Copied Service Quote', () => {
  /** The Service rows, in order: only a Service's row has a note box named for it. */
  function serviceRows(): HTMLElement[] {
    return screen.getAllByLabelText('Service note').map((note) => note.closest('tr')!);
  }

  /** A Service Line's Total Price cell, the only green figure inside its row. */
  function serviceLineTotal(row: HTMLElement): string {
    return row.querySelector('td.font-mono.text-sm')?.textContent ?? '';
  }

  it('keeps the amount of a Charge the catalog has dropped, and refuses to issue until it is re-picked', () => {
    const { container } = renderQuote(
      draft({
        kind: 'service',
        copiedFromQuoteNumber: '2026-0007',
        items: [
          serviceLine({
            rowKey: 'a',
            // Sold at a 3 – 4 wh Charge of $400.00. The catalog states 3 – 4 wh at $340.00 today
            // and holds no ceiling of 4 that the quote's own ceiling names, so the row keeps the
            // figure the quote carries and says why.
            service_id: 36,
            ceiling_qty: 7,
            quantity_input: '2',
            chargeIssue: 'dropped',
            carriedAmountCents: 40_000,
            carriedRange: '3 – 4 wh',
          }),
        ],
      })
    );

    const [row] = serviceRows();
    // Two workers on the amount the quote carries: $800.00 by hand, and the range it was sold
    // at — stated alone in the Quantity column, marked as the one the catalog no longer holds,
    // with no amount beside it (ADR-0027). The carried amount itself prints beside the
    // Service's name as the Price per Unit, using the same figure the issued document prints
    // from the archive (ADR-0028).
    expect(row.textContent).toContain('3 – 4 wh');
    expect(row.textContent).toContain('(no longer held)');
    expect(row.textContent).toContain('($400.00/wh)');
    const quantityCell = within(row).getByLabelText('Charge range').closest('td')!;
    expect(quantityCell.textContent).not.toContain('$400.00');
    expect(serviceLineTotal(row)).toContain('$800.00');
    expect(footerText(container)).toContain('$800.00');
    expect(
      screen.getByText('The catalog no longer holds this charge - please pick another.')
    ).toBeInTheDocument();
    // The row cannot go out as it stands: the server prices a Charge it holds, and this one it
    // does not.
    expect(screen.getByRole('button', { name: /save/i })).toBeDisabled();

    // Picking the Charge the catalog does hold settles the row on today's figure — $340.00 a
    // worker, not the $400.00 the quote carries — and clears the flag with it.
    fireEvent.change(within(row).getByLabelText('Charge range'), { target: { value: '4' } });
    const [settled] = serviceRows();
    expect(settled.textContent).toContain('3 – 4 wh');
    expect(settled.textContent).not.toContain('$400.00');
    expect(settled.textContent).toContain('($340.00/wh)');
    expect(serviceLineTotal(settled)).toContain('$680.00');
    expect(
      screen.queryByText('The catalog no longer holds this charge - please pick another.')
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /save/i })).toBeEnabled();
  });

  it('names a Service the catalog has lost, and asks for a replacement', () => {
    renderQuote(
      draft({
        kind: 'service',
        copiedFromQuoteNumber: '2026-0008',
        items: [
          serviceLine({
            rowKey: 'a',
            service_id: null,
            quantity_input: '1',
            serviceIssue: 'deleted',
            fallbackServiceName: 'Temporary Work',
          }),
        ],
      })
    );

    const [row] = serviceRows();
    // The work the customer bought is still named, and the cell says what to do about it.
    expect(row.textContent).toContain(
      'Service “Temporary Work” is no longer available - please select a replacement.'
    );
    expect(serviceLineTotal(row)).toContain('$0.00');
    expect(screen.getByRole('button', { name: /save/i })).toBeDisabled();
  });

  it('flags a Service that changed how it charges, and prices it in today’s measure', () => {
    const { container } = renderQuote(
      draft({
        kind: 'service',
        copiedFromQuoteNumber: '2026-0009',
        items: [
          serviceLine({
            rowKey: 'a',
            // Sold by the worker-hour; the catalog sells the work by the each now, at $250.00.
            service_id: 31,
            ceiling_qty: null,
            quantity_input: '2',
            chargeIssue: 'unit-changed',
            fallbackServiceName: 'Wall Washing',
          }),
        ],
      })
    );

    const [row] = serviceRows();
    // The range is gone rather than carried, since a ceiling of hours prices no count of work;
    // the row bills the measure the catalog states today, and says the measure changed.
    expect(
      screen.getByText(/This service bills by Each now, so the range it was sold at was dropped/)
    ).toBeInTheDocument();
    expect(row.textContent).not.toContain('wh');
    expect(serviceLineTotal(row)).toContain('$500.00');
    expect(footerText(container)).toContain('$500.00');
    // The row bills in the measure the catalog states today, so nothing on it is missing: the
    // notice is there to be read, and a measure-charged row refuses the issue itself until it is
    // given the Charge it now bills by.
    expect(screen.getByRole('button', { name: /save/i })).toBeEnabled();
  });

  it('flags a Service withdrawn from sale, and keeps the Charge it was sold at', () => {
    renderQuote(
      draft({
        kind: 'service',
        copiedFromQuoteNumber: '2026-0010',
        items: [
          serviceLine({
            rowKey: 'a',
            // Holiday Lights is withheld from sale and still states its one Price.
            service_id: 33,
            quantity_input: '1',
            serviceIssue: 'unavailable',
            fallbackServiceName: 'Holiday Lights',
          }),
        ],
      })
    );

    const [row] = serviceRows();
    expect(row.textContent).toContain(
      'Service “Holiday Lights” is no longer available - please select a replacement.'
    );
    expect(screen.getByRole('button', { name: /save/i })).toBeDisabled();
  });
});

describe('the products a Service carries', () => {
  /** One good beneath a Service, as the draft holds it: a Product Line, with Include in Price. */
  function good(
    over: Partial<QuoteDraftServiceGood> & Pick<QuoteDraftServiceGood, 'rowKey'>
  ): QuoteDraftServiceGood {
    return {
      ...line({ rowKey: over.rowKey }),
      in_total: false,
      ...over,
    };
  }

  /** The goods rows the card drew: the rows beneath a Service, at either level. */
  function nestedRows(container: HTMLElement): HTMLElement[] {
    return Array.from(container.querySelectorAll('tbody tr.ui-table-subrow'));
  }

  /** The Include in Price control on a good's row. */
  function includeControl(container: HTMLElement): HTMLElement {
    return within(nestedRows(container)[0]).getByRole('button', {
      name: /include in price for/i,
    });
  }

  it('states product and component totals below each Service edit action', () => {
    renderQuote(
      draft({
        kind: 'service',
        items: [
          serviceLine({
            rowKey: 'a',
            quantity_input: '1',
            products: [good({ rowKey: 'g1', quantity_input: '12' })],
          }),
          serviceLine({
            rowKey: 'b',
            quantity_input: '1',
            products: [
              good({
                rowKey: 'g2',
                quantity_input: '12',
                components: [component(), component()],
              }),
              good({
                rowKey: 'g3',
                quantity_input: '12',
                components: [component()],
              }),
            ],
          }),
        ],
      })
    );

    const editButtons = screen.getAllByRole('button', {
      name: /edit products & components/i,
    });
    expect(editButtons).toHaveLength(2);
    for (const button of editButtons) {
      const pencil = button.querySelector('svg.lucide-pencil');
      expect(pencil).not.toBeNull();
      expect(pencil?.getAttribute('aria-hidden')).toBe('true');
    }
    const noComponents = screen.getByText('(1 product · 0 components)');
    const threeComponents = screen.getByText('(2 products · 3 components)');
    expect(noComponents.className).toContain('text-[10px]');
    expect(threeComponents.className).toContain('text-[10px]');
    expect(editButtons[0].nextElementSibling).toBe(noComponents);
    expect(editButtons[1].nextElementSibling).toBe(threeComponents);
  });

  it('lists a Product beneath the Service, a cell under each header it answers to, at 90%', () => {
    const { container } = renderQuote(
      draft({
        kind: 'service',
        items: [
          serviceLine({
            rowKey: 'a',
            quantity_input: '1',
            // 12 lf of Fascia at $5.00 the foot: $60.00, listed and not charged.
            products: [good({ rowKey: 'g1', quantity_input: '12' })],
          }),
        ],
      })
    );

    // Seven cells: the row number's column stands empty; the name block spans the Service and
    // Type columns; then the quantity under Quantity, the Include in Price control under
    // Products & Components, an empty note, the amount — and the remove column. There is no
    // Price column (ADR-0027).
    const [goodRow] = nestedRows(container);
    const cell = goodRow.querySelectorAll('td');
    expect(cell).toHaveLength(7);
    expect(cell[0].textContent).toBe('');
    expect(cell[1].getAttribute('colspan')).toBe('2');
    // The lead, the name block and the five cells after it cover the eight columns the table
    // declares, so every figure stands under the header it answers to.
    expect(
      Array.from(cell).reduce((sum, c) => sum + (c as HTMLTableCellElement).colSpan, 0)
    ).toBe(8);

    // It is set at 90% of the Service's own row, and carries no caption of its own.
    expect(goodRow.className).toContain('text-[0.9em]');

    // The name block reads as the Products table reads a Product: the Photo tile, and beside it
    // one above the other — the name with its Color after a middle dot (no swatch of its own),
    // the Material Type and Size, and the Price per Unit.
    expect(within(cell[1]).getByLabelText('Fascia')).toBeInTheDocument();
    expect(cell[1].textContent).toContain('Fascia · Charcoal Slate');
    expect(cell[1].textContent).toContain('Aluminum (26 ga 5" x 5\')');
    expect(cell[1].textContent).toContain('($5.00/lf)');
    // Its quantity under Quantity, the control under Products & Components, an empty note, and
    // its amount under Total Price — grey, because it is out of the price.
    expect(cell[2].textContent).toContain('12 lf');
    expect(
      within(cell[3]).getByRole('button', { name: /include in price for fascia/i })
    ).toBeInTheDocument();
    expect(cell[4].textContent).toBe('');
    const amount = within(cell[5]).getByText('$60.00');
    expect(amount.className).toContain('text-slate-400');
    expect(amount.className).not.toContain('text-[#2a6f3b]');

    // The Service bills $250.00 and the goods are inside that amount, so the Grand Total is the
    // Service's alone.
    expect(footerText(container)).toContain('$250.00');
    expect(footerText(container)).not.toContain('$310.00');
  });

  it('counts the goods a Service carries, and their Components, in its footer bar', () => {
    // The footer used to offer the bar only the Each a Service bills, so the fascia the job
    // hangs and the brackets in it vanished from the one place their measures are added up.
    const { container } = renderQuote(
      draft({
        kind: 'service',
        items: [
          serviceLine({
            rowKey: 'a',
            quantity_input: '3',
            products: [
              good({
                rowKey: 'g1',
                quantity_input: '10',
                components: [component({ quantity_input: '4' })],
              }),
            ],
          }),
        ],
      })
    );

    // Three washes, ten feet of fascia and four brackets, read beside each other as the printed
    // bar reads them — and never as one figure the three were added into.
    expect(footerText(container)).toContain('10 lf · 4 pcs · 3 ea');
    expect(footerText(container)).not.toContain('17 ');
    // The goods are still inside the Service's amount, which is where the money and the bar part
    // ways: a measure counts whether or not the good it belongs to was charged.
    expect(footerText(container)).toContain('$750.00');
  });

  it('adds a good’s own total to the Grand Total when it moves into the price, and takes it out again', () => {
    const { container } = renderQuote(
      draft({
        kind: 'service',
        items: [
          serviceLine({
            rowKey: 'a',
            quantity_input: '1',
            products: [good({ rowKey: 'g1', quantity_input: '12' })],
          }),
        ],
      })
    );

    // $250.00 of work, and nothing charged for the goods inside it.
    expect(footerText(container)).toContain('$250.00');
    expect(includeControl(container)).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(includeControl(container));

    // $250.00 + $60.00 of fascia, and the amount turns green because it now counts.
    expect(footerText(container)).toContain('$310.00');
    expect(includeControl(container)).toHaveAttribute('aria-pressed', 'true');
    const amount = within(nestedRows(container)[0]).getByText('$60.00');
    expect(amount.className).toContain('text-[#2a6f3b]');

    fireEvent.click(includeControl(container));
    expect(footerText(container)).toContain('$250.00');
  });

  it('starts a good out of the price beneath an All-inclusive Service', () => {
    renderQuote(
      draft({ kind: 'service', items: [serviceLine({ rowKey: 'a', quantity_input: '1' })] })
    );

    // The column holds one button, which adds the goods while the Line carries none.
    expect(screen.getByRole('button', { name: /add products/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /add products/i }));

    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: /add product/i }));
    fireEvent.change(dialog.getAllByRole('combobox')[0], { target: { value: '1' } });
    fireEvent.change(dialog.getAllByRole('combobox')[1], { target: { value: 'Aluminum' } });
    fireEvent.change(dialog.getAllByRole('combobox')[2], { target: { value: '111' } });
    fireEvent.change(dialog.getAllByRole('combobox')[3], { target: { value: '21' } });
    fireEvent.change(dialog.getByLabelText('Quantity (lf)'), { target: { value: '12' } });
    fireEvent.click(dialog.getByRole('button', { name: /confirm/i }));

    // Beneath an All-inclusive amount the goods are already paid for, so they start out of it.
    const merged = screen.getByRole('button', { name: /include in price for Fascia/i });
    expect(merged).toHaveAttribute('aria-pressed', 'false');
    // And the column says it edits rather than starts, in yellow rather than the old green.
    const editGoods = screen.getByRole('button', { name: /edit products & components/i });
    expect(editGoods).toBeInTheDocument();
    expect(editGoods.className).toContain('bg-yellow-50');
    expect(editGoods.className).toContain('text-yellow-800');
    expect(editGoods.className).not.toContain('bg-[#edf6f0]');
    expect(screen.getByText('(1 product · 0 components)')).toBeInTheDocument();
  });

  it('starts a good in the price beneath a Labor Service', () => {
    renderQuote(
      draft({
        kind: 'service',
        items: [
          serviceLine({ rowKey: 'a', service_id: 36, ceiling_qty: 4, quantity_input: '2' }),
        ],
      })
    );

    fireEvent.click(screen.getByRole('button', { name: /add products/i }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: /add product/i }));
    fireEvent.change(dialog.getAllByRole('combobox')[0], { target: { value: '1' } });
    fireEvent.change(dialog.getAllByRole('combobox')[1], { target: { value: 'Aluminum' } });
    fireEvent.change(dialog.getAllByRole('combobox')[2], { target: { value: '111' } });
    fireEvent.change(dialog.getAllByRole('combobox')[3], { target: { value: '21' } });
    fireEvent.change(dialog.getByLabelText('Quantity (lf)'), { target: { value: '12' } });
    fireEvent.click(dialog.getByRole('button', { name: /confirm/i }));

    // A Labor amount covers a worker's time alone, so the goods are outside it and billed.
    const merged = screen.getByRole('button', { name: /include in price for Fascia/i });
    expect(merged).toHaveAttribute('aria-pressed', 'true');
  });

  it('draws a good’s own parts a level smaller again, and keeps them out of the price with it', () => {
    const { container } = renderQuote(
      draft({
        kind: 'service',
        items: [
          serviceLine({
            rowKey: 'a',
            quantity_input: '1',
            products: [
              good({
                rowKey: 'g1',
                quantity_input: '12',
                // The good is inside the amount, and its part says it counts — the row still
                // reads it as carried, and the Grand Total still adds nothing for it.
                in_total: false,
                components: [
                  component({ product_id: 2, material_type: 'Steel', quantity_input: '6', in_total: true }),
                ],
              }),
            ],
          }),
        ],
      })
    );

    const [goodRow, partRow] = nestedRows(container);
    // Three tiers on screen, as on paper: the Service, the good at 90%, its part at 80%.
    expect(goodRow.className).toContain('text-[0.9em]');
    expect(partRow.className).toContain('text-[0.8em]');
    expect(partRow.textContent).toContain('Brackets');
    // 6 brackets at $1.25 each is $7.50, drawn grey: a cost sits inside one amount at a time.
    const partAmount = within(partRow).getByText('$7.50');
    expect(partAmount.className).toContain('text-slate-400');
    expect(footerText(container)).toContain('$250.00');
  });

  it('adds a declared Component to a good inside the Service, a level smaller again and indented past it', () => {
    const { container } = renderQuote(
      draft({ kind: 'service', items: [serviceLine({ rowKey: 'a', quantity_input: '1' })] })
    );

    // A good inside the Service, chosen exactly as a product quote's own row is chosen.
    fireEvent.click(screen.getByRole('button', { name: /add products/i }));
    const goods = within(screen.getByRole('dialog'));
    fireEvent.click(goods.getByRole('button', { name: /add product/i }));
    fireEvent.change(goods.getAllByRole('combobox')[0], { target: { value: '1' } });
    fireEvent.change(goods.getAllByRole('combobox')[1], { target: { value: 'Aluminum' } });
    fireEvent.change(goods.getAllByRole('combobox')[2], { target: { value: '111' } });
    fireEvent.change(goods.getAllByRole('combobox')[3], { target: { value: '21' } });
    fireEvent.change(goods.getByLabelText('Quantity (lf)'), { target: { value: '12' } });

    // And its Components opened from that row, inside the window, as they are on the card: the
    // window offers the two the Fascia declares and asks for one of them.
    fireEvent.click(goods.getByRole('button', { name: 'Add components' }));
    const parts = within(screen.getAllByRole('dialog')[1]);
    // Only what the good's own Product declares is on offer — the two the Fascia names, and
    // nothing else the catalog holds (ADR-0005).
    expect(
      Array.from((parts.getByLabelText('Add a Component') as HTMLSelectElement).options)
        .filter((option) => option.value !== '' && !option.disabled)
        .map((option) => option.textContent)
    ).toEqual(['Brackets', 'Installation']);
    fireEvent.change(parts.getByLabelText('Add a Component'), { target: { value: '2' } });
    fireEvent.change(parts.getByLabelText('Color for Brackets'), { target: { value: '21' } });
    fireEvent.change(parts.getByLabelText('Quantity for Brackets'), { target: { value: '6' } });
    fireEvent.click(parts.getByRole('button', { name: 'Confirm' }));

    // The parts window closes and its part lands in the goods window's own table, where the row
    // states what it would bill — and the card behind it still carries no good at all.
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(within(goods.getByText('Brackets').closest('tr')!).getByText('$7.50')).toBeInTheDocument();
    const onTheCard = Array.from(container.querySelectorAll('tbody tr.ui-table-subrow')).filter(
      (row) => row.closest('[role="dialog"]') === null
    );
    expect(onTheCard).toHaveLength(0);
    fireEvent.click(goods.getByRole('button', { name: 'Confirm' }));

    const [goodRow, partRow] = nestedRows(container);
    const goodName = within(goodRow).getByText('Fascia');
    const partName = within(partRow).getByText('Brackets');
    // Three levels at the sizes the document prints them: the good at 90%, its part at 80%.
    expect(goodRow.className).toContain('text-[0.9em]');
    expect(partRow.className).toContain('text-[0.8em]');
    // The name sits inside the indent the level gives it: the good one step in, the part two —
    // three elements up from the name span: the title, the stack, the indented row block.
    expect(goodName.parentElement!.parentElement!.parentElement!.className).toContain('pl-6');
    expect(partName.parentElement!.parentElement!.parentElement!.className).toContain('pl-12');
    // 12 lf of fascia at $5.00, and 6 brackets at $1.25: both sit inside the Service's $250.00,
    // so both read grey and the Grand Total is the Service alone.
    expect(within(goodRow).getByText('$60.00').className).toContain('text-slate-400');
    expect(within(partRow).getByText('$7.50').className).toContain('text-slate-400');
    expect(footerText(container)).toContain('$250.00');
  });

  it('closes a good’s parts out of the price the moment the good leaves it, on the window’s own rows', () => {
    const { container } = renderQuote(
      draft({
        kind: 'service',
        items: [
          serviceLine({
            rowKey: 'a',
            service_id: 36,
            ceiling_qty: 4,
            quantity_input: '2',
            products: [
              good({
                rowKey: 'g1',
                quantity_input: '12',
                // Outside a Labor amount, so the good is billed and its part may be too.
                in_total: true,
                components: [
                  component({ product_id: 2, material_type: 'Steel', quantity_input: '6', in_total: false }),
                ],
              }),
            ],
          }),
        ],
      })
    );

    // While the good is in the price, its part's control stands open and still moves the part in.
    fireEvent.click(screen.getByRole('button', { name: /edit products & components/i }));
    let goods = within(screen.getByRole('dialog'));
    fireEvent.click(goods.getByRole('button', { name: 'Edit components' }));
    let parts = within(screen.getAllByRole('dialog')[1]);
    fireEvent.click(parts.getByRole('checkbox', { name: 'Include in price for Brackets' }));
    fireEvent.click(parts.getByRole('button', { name: 'Confirm' }));
    fireEvent.click(goods.getByRole('button', { name: 'Confirm' }));

    // Now move the good itself out of the price, on the card's own row: one cost sits inside one
    // amount, so the part goes out with it.
    fireEvent.click(includeControl(container));
    expect(includeControl(container)).toHaveAttribute('aria-pressed', 'false');

    // Reopened, the good's part reads closed: its control is out of reach, says why, and the
    // figure it would bill is drawn grey rather than green.
    fireEvent.click(screen.getByRole('button', { name: /edit products & components/i }));
    goods = within(screen.getByRole('dialog'));
    fireEvent.click(goods.getByRole('button', { name: 'Edit components' }));
    parts = within(screen.getAllByRole('dialog')[1]);
    const partControl = parts.getByRole('checkbox', { name: 'Include in price for Brackets' });
    expect(partControl).not.toBeChecked();
    expect(partControl).toBeDisabled();
    expect(partControl).toHaveAttribute(
      'title',
      'The Product above is out of the price, so its parts are out of it too'
    );
    expect(parts.getByText('$7.50')).toHaveClass('text-slate-400');

    // The row the window draws beneath the good says the same, without opening the window again:
    // one closed control, and the amount it would have billed drawn grey.
    fireEvent.click(parts.getByRole('button', { name: 'Cancel' }));
    const partRow = goods.getByText('Brackets').closest('tr')!;
    const partPill = within(partRow).getByRole('button', { name: 'Not included in price' });
    expect(partPill).toBeDisabled();
    expect(within(partRow).getByText('$7.50')).toHaveClass('text-slate-400');
  });

  it('asks for the Service before a good can be added, since its Type decides the default', () => {
    // A Line whose Service nobody has picked yet: its Type is what says whether its goods start
    // in the price, so the window asks for it rather than taking a default nobody chose.
    renderQuote(
      draft({
        kind: 'service',
        items: [serviceLine({ rowKey: 'a', service_id: null, quantity_input: '1' })],
      })
    );

    fireEvent.click(screen.getByRole('button', { name: /add products/i }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: /add product/i }));

    expect(
      dialog.getByText(/Choose the Service on the quote first/)
    ).toBeInTheDocument();
  });

  it('sends the goods each Service carries, with their own Include in Price and parts', async () => {
    mockSaveSuccess({ id: 7, quote_number: '2026-0011', quote_date: '2026-03-15', total_cents: 60_000 });

    renderQuote(
      draft({
        kind: 'service',
        items: [
          serviceLine({
            rowKey: 'a',
            quantity_input: '1',
            products: [
              good({
                rowKey: 'g1',
                quantity_input: '12',
                in_total: true,
                components: [component({ product_id: 2, material_type: 'Steel', quantity_input: '6', in_total: true })],
              }),
            ],
          }),
        ],
      })
    );

    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledTimes(1));

    const [, init] = apiFetchMock.mock.calls[0];
    const sent = JSON.parse((init as RequestInit).body as string);
    expect(sent.items).toEqual([
      {
        kind: 'service',
        service_id: 31,
        ceiling_qty: null,
        quantity: 1,
        note: null,
        products: [
          {
            kind: 'product',
            product_id: 1,
            material_type: 'Aluminum',
            size_id: 111,
            color_id: 21,
            quantity: 12,
            note: null,
            in_total: true,
            components: [
              {
                product_id: 2,
                material_type: 'Steel',
                size_id: null,
                color_id: 21,
                quantity: 6,
                in_total: true,
              },
            ],
          },
        ],
      },
    ]);
  });

  it('refuses a good that names a Preview, in the words a product line is refused in', async () => {
    renderQuote(
      draft({
        kind: 'service',
        items: [
          serviceLine({
            rowKey: 'a',
            quantity_input: '1',
            products: [good({ rowKey: 'g1', product_id: 6, material_type: '', quantity_input: '1' })],
          }),
        ],
      })
    );

    // A good the catalog cannot sell closes the door that issues, exactly as a broken product
    // row does.
    expect(screen.getByRole('button', { name: /save/i })).toBeDisabled();

    // The export still states why, naming the good and the Service it hangs beneath: with the
    // switch on, Save is the export-only path, and its validation names the good.
    fireEvent.click(screen.getByLabelText('Empty invoice'));
    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    expect(await screen.findByText(/Line #1: Product "Ribbed Roof Panel":/)).toBeInTheDocument();
    expect(apiFetchMock).not.toHaveBeenCalled();
  });
});
