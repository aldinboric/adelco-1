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
  QuoteDraftLine,
  QuoteDraftState,
} from '../types';
import { CustomerQuoteView } from './CustomerQuoteView';

// The one call the screen makes to the server. Mocked so the test reads the payload the
// screen would send, without a quote being issued anywhere.
const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }));
vi.mock('../utils/api', () => ({ apiFetch: apiFetchMock }));

afterEach(() => {
  cleanup();
  apiFetchMock.mockReset();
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
function line(over: Partial<QuoteDraftLine> & Pick<QuoteDraftLine, 'rowKey'>): QuoteDraftLine {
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
    without_quantity_and_notes: false,
    items: [],
    copiedFromQuoteNumber: null,
    ...over,
  };
}

interface HarnessProps {
  initial: QuoteDraftState;
  onChangeDraft?: (next: QuoteDraftState) => void;
  onQuoteIssued?: (detail: IssuedQuoteDetail) => void;
  onNotify?: (type: 'success' | 'error', text: string) => void;
}

/** The screen as App mounts it: it owns the draft, and every edit comes back through it. */
function Harness({ initial, onChangeDraft, onQuoteIssued, onNotify }: HarnessProps) {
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
      onQuoteIssued={onQuoteIssued ?? (() => {})}
      onClearDraftConfirmed={() => {}}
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

    fireEvent.click(screen.getByRole('button', { name: /issue quote/i }));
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

    fireEvent.click(screen.getByRole('button', { name: /issue quote/i }));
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
    apiFetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        quote: { quote_number: '2026-0042', total_cents: 7350 },
        items: [],
      }),
    });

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

    fireEvent.click(screen.getByRole('button', { name: /issue quote/i }));
    await waitFor(() => expect(onQuoteIssued).toHaveBeenCalledTimes(1));

    expect(apiFetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = apiFetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/quotes');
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
    expect(onNotify).toHaveBeenCalledWith('success', 'Quote 2026-0042 issued and saved.');
  });

  it('begins holding no kind, and records the product kind as soon as the seller builds one', () => {
    // A draft starts with no table at all: the kind is what the seller picks, and until they
    // pick one nothing is being quoted (ADR-0021). Today the one table there is quotes products,
    // so the first Line is what records the kind.
    const onChangeDraft = vi.fn();
    renderQuote(draft({ kind: null }), { onChangeDraft });

    fireEvent.click(screen.getByRole('button', { name: /add product/i }));

    const recorded = onChangeDraft.mock.calls.at(-1)?.[0] as QuoteDraftState;
    expect(recorded.kind).toBe('product');
    expect(recorded.items).toHaveLength(1);
    // Both the draft and its Line carry the kind, so one reading of a row says which arm it is.
    expect(recorded.items[0].kind).toBe('product');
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

    fireEvent.click(screen.getByRole('button', { name: /issue quote/i }));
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

    fireEvent.click(screen.getByRole('button', { name: /issue quote/i }));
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

    // A quote that records no quantity drops the three columns the switch turns off, and the
    // footer covers the seven that remain whether the rows have reached pricing or not.
    const quiet = renderQuote(
      draft({
        without_quantity_and_notes: true,
        items: [line({ rowKey: 'a', quantity_input: '10' })],
      })
    );
    expect(tableColumns(quiet.container)).toEqual({ head: 7, body: 7, foot: 7 });
    cleanup();

    const quietFilling = renderQuote(
      draft({
        without_quantity_and_notes: true,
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
    expect(screen.getByRole('button', { name: /issue quote/i })).toBeDisabled();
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
    expect(
      screen.getByText('Prices refreshed from current Products and Colors tables.')
    ).toBeInTheDocument();
    expect(screen.getByText(/no longer available, please select a new one/)).toBeInTheDocument();
    // An unresolved Size is not priced by guesswork, so the quote cannot be issued.
    expect(screen.getByRole('button', { name: /issue quote/i })).toBeDisabled();
  });
});

describe('a quote that records no quantity and no note', () => {
  /** The footer's switch, as the seller flips it. */
  function flipSwitch(): void {
    fireEvent.click(screen.getByLabelText('Without quantity and notes'));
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

    // The switch is the draft's, and the three columns it turns off are gone — # through Color
    // and the remove button — with the footer's spans still covering exactly those seven.
    expect(onChangeDraft).toHaveBeenLastCalledWith(
      expect.objectContaining({ without_quantity_and_notes: true })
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

  it('exports the document with no quantity and no note, whatever the rows still hold', async () => {
    // jsdom has no object URLs of its own; the download itself is not what this test reads.
    URL.createObjectURL = vi.fn(() => 'blob:quote');
    URL.revokeObjectURL = vi.fn();
    apiFetchMock.mockResolvedValue({ ok: true, blob: async () => new Blob(['%PDF-1.7']) });

    renderQuote(
      draft({
        without_quantity_and_notes: true,
        down_payment_pct: 40,
        items: [
          line({
            rowKey: 'a',
            quantity_input: '10.5',
            note_input: 'North elevation',
            components: [component({ quantity_input: '40', in_total: true })],
          }),
        ],
      })
    );

    fireEvent.click(screen.getByRole('button', { name: /export pdf/i }));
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
      without_quantity_and_notes: true,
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
  });

  it('closes the Issue Quote button, because an issued Line is one that bills', () => {
    renderQuote(
      draft({ without_quantity_and_notes: true, items: [line({ rowKey: 'a', quantity_input: '10' })] })
    );

    expect(screen.getByRole('button', { name: /issue quote/i })).toBeDisabled();
  });

  it('asks for every other column before exporting', () => {
    renderQuote(
      draft({
        without_quantity_and_notes: true,
        items: [line({ rowKey: 'a', material_type: '', quantity_input: '' })],
      })
    );

    fireEvent.click(screen.getByRole('button', { name: /export pdf/i }));

    expect(screen.getByText('Line #1: Please select a Material Type.')).toBeInTheDocument();
    expect(apiFetchMock).not.toHaveBeenCalled();
  });
});
