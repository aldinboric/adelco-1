// The totals bar, read on both surfaces at once: the bar under the table and the bar printed on
// the page are one sentence, for one payload.
//
// Both sides read one rule for which quantities the bar counts (`shared/quoteFooter.ts`,
// ADR-0015) and disagreed only because the screen fed it a different list of rows than the page
// did. This file is the fence around that: one payload goes to the real component and to the real
// builder, and the two sentences are compared to each other — never to two hand-written
// expectations, which could drift apart in exactly the way the code did.
//
// The page is handed the archive's own shape, `depth` and all, because that is what it prints
// from; the route that writes that shape is fenced by `server/routes/pricingJourney.test.ts`,
// which reads a bar off a Service Quote issued through the real API.
//
// It runs in Node rather than jsdom. The screen says what its footer reads without a DOM
// (`renderToStaticMarkup`), and the builder loads its fonts through Node's own `URL` and `fs`,
// which a jsdom `URL` cannot stand in for.

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LineUnit, ServiceUnit } from '../../shared/unit.ts';
import type { ServiceType } from '../../shared/service.ts';
import { CustomerQuoteView } from './CustomerQuoteView';
import {
  buildServiceQuotePdf,
  type ExportServiceQuoteItem,
} from '../../server/pdfServiceQuote.ts';
import { printedText } from '../../server/testPdfText.ts';
import type {
  MetalColor,
  MetalProduct,
  ProductMaterial,
  QuoteDraftServiceGood,
} from '../types';

/** One Product the work uses, as both surfaces are told about it: its measure, and how much. */
interface FixtureRow {
  productId: number;
  name: string;
  unit: LineUnit;
  quantity: number;
  materialType: string;
  colorId: number;
}

/** A good the work uses, and the Components that come in it. */
interface FixtureGood extends FixtureRow {
  components: FixtureRow[];
}

/** One quote, stated once: a Service Line, the goods beneath it and the Components in them. */
interface Fixture {
  service: {
    id: number;
    name: string;
    type: ServiceType;
    unit: ServiceUnit;
    /** The one Price an Each Service charges by; null for a Service that bills by a Charge. */
    priceCents: number | null;
    /** The one Charge a measure-charged Service bills by; null in Each (ADR-0022). */
    charge: { ceilingQty: number; priceCents: number } | null;
    quantity: number;
  };
  goods: FixtureGood[];
}

/**
 * The payload the two tests below read: three Garden Cleanups at $60.00, ten feet of fascia
 * carried inside their amount, and the four brackets that come in the fascia, at $1.25 each.
 */
const garden: Fixture = {
  service: {
    id: 31,
    name: 'Garden Cleanup',
    type: 'inclusive',
    unit: 'ea',
    priceCents: 6_000,
    charge: null,
    quantity: 3,
  },
  goods: [
    {
      productId: 1,
      name: 'Fascia',
      unit: 'lf',
      quantity: 10,
      materialType: 'Aluminum',
      colorId: 21,
      components: [
        { productId: 2, name: 'Brackets', unit: 'qty', quantity: 4, materialType: 'Steel', colorId: 21 },
      ],
    },
  ],
};

const STAMP = '2026-03-15T00:00:00.000Z';

/** A Color both surfaces sell: the goods and the Components are all sold in this one. */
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

/**
 * The one Material Type a row's Product offers. The bar counts measures rather than money or
 * Sizes, so the type states neither a Size nor a figure any assertion here reads.
 */
function materialTypeOf(row: FixtureRow): ProductMaterial {
  return {
    id: row.productId * 10,
    product_id: row.productId,
    name: row.materialType,
    price_per_lf_cents: 500,
    width_in: null,
    gauge: null,
    length_ft: null,
    sort_order: 0,
    created_at: STAMP,
    sizes: [],
  };
}

/** The catalog the screen prices the payload's goods from, read off the payload itself. */
function catalogOf(fixture: Fixture): { products: MetalProduct[]; colors: MetalColor[] } {
  const products: MetalProduct[] = fixture.goods.flatMap((good) => {
    const goodProduct: MetalProduct = {
      id: good.productId,
      name: good.name,
      image_path: null,
      unit: good.unit,
      material_type: null,
      price_per_lf_cents: 0,
      is_available: 1,
      is_component: 0,
      all_colors: 1,
      sort_order: 0,
      created_at: STAMP,
      materials: [materialTypeOf(good)],
      // The goods declare the Components that come in them, which is what lets a Component be
      // priced at all (ADR-0005).
      component_ids: good.components.map((component) => component.productId),
      color_ids: [],
    };
    const componentProducts: MetalProduct[] = good.components.map((component) => ({
      id: component.productId,
      name: component.name,
      image_path: null,
      unit: component.unit,
      material_type: null,
      price_per_lf_cents: 0,
      is_available: 1,
      is_component: 1,
      all_colors: 1,
      sort_order: 0,
      created_at: STAMP,
      materials: [materialTypeOf(component)],
      component_ids: [],
      color_ids: [],
    }));
    return [goodProduct, ...componentProducts];
  });
  return { products, colors };
}

/** The Service the screen quotes the payload's work from. */
function serviceOf(fixture: Fixture) {
  const { id, name, type, unit, priceCents, charge } = fixture.service;
  return {
    id,
    name,
    image_path: null,
    type,
    unit,
    price_cents: priceCents,
    is_available: 1,
    sort_order: 0,
    created_at: STAMP,
    charges:
      charge === null
        ? []
        : [
            {
              id: 1,
              service_id: id,
              ceiling_qty: charge.ceilingQty,
              price_cents: charge.priceCents,
              sort_order: 0,
              created_at: STAMP,
            },
          ],
  };
}

/** The draft the screen holds, read off the payload. */
function draftOf(fixture: Fixture) {
  const goods: QuoteDraftServiceGood[] = fixture.goods.map((good) => ({
    kind: 'product',
    rowKey: `good-${good.productId}`,
    product_id: good.productId,
    material_type: good.materialType,
    sizeResolution: { size_id: null, sizeIssue: null, fallbackSizeLabel: null },
    color_id: good.colorId,
    quantity_input: String(good.quantity),
    note_input: '',
    in_total: true,
    components: good.components.map((component) => ({
      product_id: component.productId,
      material_type: component.materialType,
      size_id: null,
      color_id: component.colorId,
      quantity_input: String(component.quantity),
      in_total: false,
    })),
  }));

  return {
    kind: 'service' as const,
    customer_name: '',
    customer_address: '',
    seller_name: '',
    quote_date: '2026-03-15',
    down_payment_pct: null,
    senior_discount_pct: null,
    without_quantity_and_notes: false,
    copiedFromQuoteNumber: null,
    items: [
      {
        kind: 'service' as const,
        rowKey: 'line',
        service_id: fixture.service.id,
        ceiling_qty: fixture.service.charge?.ceilingQty ?? null,
        quantity_input: String(fixture.service.quantity),
        note_input: '',
        products: goods,
      },
    ],
  };
}

/** One good or Component, as the archive keeps it under the Service above it. */
function archiveRow(row: FixtureRow, depth: 1 | 2, inTotal: 0 | 1): ExportServiceQuoteItem {
  return {
    product_name: row.name,
    product_image_path: null,
    service_type: null,
    unit: row.unit,
    service_price_cents: null,
    service_range: null,
    quantity: row.quantity,
    note: null,
    // The bar counts a measure whether or not the row was charged, so no figure of money is
    // read here; what the rows add up to on the page is the builder's own business.
    line_total_cents: 0,
    depth,
    in_total: inTotal,
    material_type: row.materialType,
    width_in: null,
    gauge: null,
    length_ft: null,
    color_name: null,
    color_hex: null,
  };
}

/** The archive the page prints, read off the same payload: Service, then good, then Component. */
function archiveOf(fixture: Fixture): ExportServiceQuoteItem[] {
  const { service } = fixture;
  return [
    {
      product_name: service.name,
      product_image_path: null,
      service_type: service.type,
      unit: service.unit,
      service_price_cents: service.priceCents,
      service_range:
        service.charge === null ? null : `Up to ${service.charge.ceilingQty} ${service.unit}`,
      quantity: service.quantity,
      note: null,
      line_total_cents: 0,
      depth: 0,
      in_total: 1,
    },
    ...fixture.goods.flatMap((good) => [
      archiveRow(good, 1, 1),
      ...good.components.map((component) => archiveRow(component, 2, 0)),
    ]),
  ];
}

/**
 * The bar's words as one sentence: the screen sets one gap around the separator between the item
 * count and the measures, the page sets two, and neither gap is a figure.
 */
function oneSentence(text: string): string {
  return text.replace(/\s*·\s*/g, ' · ').replace(/\s+/g, ' ').trim();
}

/**
 * The bar's own sentence out of a footer or a page: from the item count to the Grand Total,
 * which is the one label both surfaces state after it.
 */
function barFrom(text: string, grandTotalLabel: string): string {
  const from = text.search(/\d+\s*item\(s\)/);
  if (from === -1) return '';
  const to = text.indexOf(grandTotalLabel, from);
  return oneSentence(text.slice(from, to === -1 ? undefined : to));
}

/** The footer's own words, out of the markup the component rendered. */
function footerText(html: string): string {
  const footer = html.match(/<tfoot[\s\S]*?<\/tfoot>/)?.[0] ?? '';
  // The bar's words are plain — an item count, measure symbols and a dot — so no entity in them
  // reaches the text the tags leave behind.
  return footer.replace(/<[^>]*>/g, '');
}

/** What the bar under the table says, read out of the footer the component rendered. */
function screenBar(fixture: Fixture): string {
  const { products } = catalogOf(fixture);
  const html = renderToStaticMarkup(
    <CustomerQuoteView
      draft={draftOf(fixture)}
      onChangeDraft={() => {}}
      products={products}
      colors={colors}
      services={[serviceOf(fixture)]}
      onQuoteIssued={() => {}}
      onClearDraftConfirmed={() => {}}
      onRequestKindChange={() => {}}
      onNotify={() => {}}
    />
  );
  return barFrom(footerText(html), 'Grand Total');
}

/** What the bar printed on the page says, read back out of the bytes the builder produced. */
async function pageBar(fixture: Fixture): Promise<string> {
  const pdf = await buildServiceQuotePdf({
    quote_number: 'DRAFT',
    quote_date: '2026-12-16',
    customer_name: 'Maple Ridge Contracting',
    seller_name: 'Aldin Basic',
    total_cents: 0,
    items: archiveOf(fixture),
  });
  // Found by its own words rather than by a page index: a goods block that moves to the next
  // page takes the bar with it.
  const page = printedText(pdf)
    .flat()
    .find((line) => line.includes('item(s)'));
  return barFrom(page ?? '', 'GRAND TOTAL');
}

describe('the totals bar, under the table and on the page', () => {
  it('states one sentence for one payload', async () => {
    expect(screenBar(garden)).toBe(await pageBar(garden));
  });

  it('counts the goods and their Components beside the Each, each in its own measure', async () => {
    // Worked by hand from the payload: three washes, ten feet of fascia and four brackets. The
    // three read side by side, never added into one figure, and the fascia counts in the bar
    // although its cost sits inside the Service's amount.
    const bar = '1 item(s) · 10 lf · 4 pcs · 3 ea';
    expect(screenBar(garden)).toBe(bar);
    expect(await pageBar(garden)).toBe(bar);
  });

  it('leaves a Line whose Charge is not counted in Each out of both bars', async () => {
    // A crew is a composition of the work rather than an amount of it, so a Labor Line lends the
    // bar no measure at all (ADR-0022) — and the goods it carries still do.
    const crew: Fixture = {
      ...garden,
      service: {
        ...garden.service,
        id: 36,
        name: 'Crew Time',
        type: 'labor',
        unit: 'wh',
        priceCents: null,
        charge: { ceilingQty: 4, priceCents: 34_000 },
        quantity: 2,
      },
    };

    const bar = '1 item(s) · 10 lf · 4 pcs';
    const screen = screenBar(crew);
    expect(screen).toBe(await pageBar(crew));
    expect(screen).toBe(bar);
  });
});
