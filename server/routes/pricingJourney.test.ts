// One journey through the whole pricing story, driven through the real API.
//
// The unit tests each answer one rule; this file answers the question a seller actually asks:
// "does this quote add up?" It boots the auth, catalog and quote routers on an ephemeral port
// against a throwaway data directory through the shared harness, then builds a catalog, issues
// quotes from it, reads them back, prints them, changes the catalog underneath them and copies
// them, checking the money at every step against the prices the catalog states.
//
// Every figure below is worked out by hand from the catalog, not read from the code, so a
// change that makes the app disagree with the arithmetic fails here rather than agreeing with
// itself. All amounts are cents.

import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import { lineTotalCents } from '../../shared/lineTotal.ts';
import { serviceLineTotalCents } from '../../shared/serviceLine.ts';
import { startTestApp } from './testServer.ts';

const { api, apiBuffer, login, baseUrl, dataDir } = await startTestApp({
  label: 'adelco-pricing-journey-',
  routers: async () => {
    const { createCatalogRouter } = await import('./catalogRoutes.ts');
    const { createQuoteRouter } = await import('./quoteRoutes.ts');
    const { createServicesRouter } = await import('./servicesRoutes.ts');
    return [createCatalogRouter(), createQuoteRouter(), createServicesRouter()];
  },
});

const { printedText } = await import('../testPdfText.ts');

/** The date every quote in this journey is issued on, so the numbers do not move with the clock. */
const QUOTE_DATE = '2026-03-15';

let adminCookie: string;

/** One Color as the catalog returns it (it carries no money — ADR-0007). */
interface ColorRow {
  id: number;
  name: string;
  hex_code: string;
}

/** A Material Type's Size, as the catalog returns it. */
interface SizeRow {
  id: number;
  price_per_lf_cents: number;
  gauge: string | null;
  width_in: number | null;
  length_ft: number | null;
}

/** A Material Type, as the catalog returns it. */
interface MaterialRow {
  id: number;
  name: string;
  price_per_lf_cents: number;
  sizes: SizeRow[];
}

/** A Product, as the catalog returns it. */
interface ProductRow {
  id: number;
  name: string;
  unit: string | null;
  materials: MaterialRow[];
  component_ids: number[];
  all_colors: number;
  color_ids: number[];
}

/** An archived Line, as `GET /quotes/:id` returns it. */
interface IssuedItemRow {
  id: number;
  parent_item_id: number | null;
  in_total: number;
  /** The kind of Line the row is: a Product's, or a Service's (ADR-0023). */
  kind: 'product' | 'service';
  /** The Service the row was sold from, or null for a Product's Line. */
  source_service_id: number | null;
  /** What the Service's amount already contains, or null for a Product's Line. */
  service_type: string | null;
  /** The amount a Service's Line bills per unit, or null for a Product's Line. */
  service_price_cents: number | null;
  /** The ceiling of the Charge a Service's Line took, or null in Each and for a Product's. */
  service_ceiling_qty: number | null;
  /** The range that Charge covers, written out at issue; null in Each and for a Product's. */
  service_range: string | null;
  product_image_path: string | null;
  source_product_id: number | null;
  source_color_id: number | null;
  product_name: string;
  material_type: string | null;
  gauge: string | null;
  width_in: number | null;
  length_ft: number | null;
  color_name: string;
  color_hex: string;
  product_price_per_lf_cents: number;
  color_price_per_lf_cents: number;
  combined_price_per_lf_cents: number;
  unit: string | null;
  quantity: number | null;
  note: string | null;
  line_total_cents: number;
}

interface IssuedQuoteRow {
  id: number;
  quote_number: string;
  quote_date: string;
  customer_name: string | null;
  seller_name: string | null;
  down_payment_pct: number | null;
  senior_discount_pct: number | null;
  total_cents: number;
}

interface QuoteDetail {
  quote: IssuedQuoteRow;
  items: IssuedItemRow[];
}

beforeAll(async () => {
  // Every request below is made by the signed-in admin.
  adminCookie = await login('admin', 'admin');
});

async function createColor(name: string, hex: string): Promise<ColorRow> {
  const res = await api('/colors', {
    method: 'POST',
    cookie: adminCookie,
    body: { name, hex_code: hex },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  // A Color carries no money of its own: the catalog writes zero, and no price is offered.
  expect(res.body.price_per_lf_cents).toBe(0);
  return res.body as ColorRow;
}

interface ProductFields {
  name: string;
  /** Omitted sells by the foot; `'none'` is Fixed Price (ADR-0011). */
  unit?: string;
  materials?: unknown[];
  components?: number[];
  isComponent?: boolean;
  allColors?: boolean;
  colors?: number[];
  saveAsPreview?: boolean;
}

/** Creates a Product through `POST /products`, or saves an edit through `PUT /products/:id`. */
async function saveProduct(fields: ProductFields, id?: number): Promise<ProductRow> {
  const form = new FormData();
  form.append('name', fields.name);
  if (fields.unit !== undefined) form.append('unit', fields.unit);
  form.append('materials', JSON.stringify(fields.materials ?? []));
  if (fields.components !== undefined) form.append('components', JSON.stringify(fields.components));
  if (fields.isComponent) form.append('is_component', 'true');
  if (fields.allColors !== undefined) form.append('all_colors', String(fields.allColors));
  if (fields.colors !== undefined) form.append('colors', JSON.stringify(fields.colors));
  if (fields.saveAsPreview) form.append('saveAsPreview', 'true');

  const res = await api(id === undefined ? '/products' : `/products/${id}`, {
    method: id === undefined ? 'POST' : 'PUT',
    form,
    cookie: adminCookie,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(id === undefined ? 201 : 200);
  return res.body as ProductRow;
}

/** The Material Type a Product carries under a name; the catalog must have it. */
function materialOf(product: ProductRow, name: string): MaterialRow {
  const material = product.materials.find((entry) => entry.name === name);
  expect(material, `${product.name} has no Material Type "${name}"`).toBeDefined();
  return material!;
}

/** The Size identified by its length; used to name the row a Line is sold at. */
function sizeOf(product: ProductRow, materialName: string, lengthFt: number): SizeRow {
  const size = materialOf(product, materialName).sizes.find(
    (entry) => entry.length_ft === lengthFt
  );
  expect(size, `${product.name} / ${materialName} has no Size ${lengthFt}'`).toBeDefined();
  return size!;
}

function issueQuote(body: Record<string, unknown>) {
  return api('/quotes', {
    method: 'POST',
    cookie: adminCookie,
    // The payload names the one kind it is, as the quote form sends it (ADR-0021).
    body: { kind: 'product', quote_date: QUOTE_DATE, ...body },
  });
}

/** The files the quote's own image store holds on disk. */
function quoteImageFiles(): string[] {
  const dir = path.join(dataDir, 'images', 'quotes');
  return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
}

/**
 * A copied draft as the quote form submits it: the parent Line's Size is carried in
 * `sizeResolution`, while a Component's row carries its `size_id` outright. The form flattens
 * the first into the second before issuing, and so does this.
 */
function draftItemsFromCopy(items: any[]): Record<string, unknown>[] {
  return items.map((item) => ({
    product_id: item.product_id,
    material_type: item.material_type,
    size_id: item.sizeResolution?.size_id ?? null,
    color_id: item.color_id,
    quantity: item.quantity,
    note: item.note,
    ...(item.components === undefined
      ? {}
      : {
          components: item.components.map((component: any) => ({
            product_id: component.product_id,
            material_type: component.material_type,
            size_id: component.size_id,
            color_id: component.color_id,
            quantity: component.quantity,
            in_total: component.in_total,
          })),
        }),
  }));
}

async function quoteDetail(id: number): Promise<QuoteDetail> {
  const res = await api(`/quotes/${id}`, { cookie: adminCookie });
  expect(res.status).toBe(200);
  return res.body as QuoteDetail;
}

/** Everything a quote document drew, page by page, as the reader would see it. */
async function quotePdfText(id: number): Promise<string> {
  const res = await apiBuffer(`/quotes/${id}/export/pdf`, adminCookie);
  expect(res.status).toBe(200);
  expect(res.contentType).toContain('application/pdf');
  return printedText(res.buf).join('\n');
}

/** The same reading of a draft document, built from a quote form's payload before it is issued. */
async function draftPdfText(body: Record<string, unknown>): Promise<string> {
  const res = await fetch(`${baseUrl}/api/quotes/draft/export/pdf`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    // A draft document is built from the same payload the form sends, kind and all.
    body: JSON.stringify({ kind: 'product', ...body }),
  });
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('application/pdf');
  return printedText(Buffer.from(await res.arrayBuffer())).join('\n');
}

/** The Grand Total and, when a discount was agreed, the reduced amount, as the bar prints them. */
function totalsPrinted(text: string): string[] {
  return text.match(/GRAND TOTAL:\$[\d,]+\.\d{2}(\(-\d+%\):\$[\d,]+\.\d{2})?/g) ?? [];
}

// The catalog this journey prices from. Prices are deliberately uneven, and every Unit the app
// sells in appears: linear feet with two Sizes, linear feet with a general Price only, pieces,
// pounds and one Fixed Price Product.
let charcoal: ColorRow;
let galvalume: ColorRow;
let fascia: ProductRow;
let brackets: ProductRow;
let installation: ProductRow;
let downpipes: ProductRow;
let steelPlate: ProductRow;
let cap: ProductRow;
let bareCap: ProductRow;
let preview: ProductRow;

let plainQuote: QuoteDetail;
let discountQuote: QuoteDetail;
/** The five Lines the discount is taken off, kept so the draft prints the same order. */
let discountItems: Record<string, unknown>[];

describe('pricing, end to end', () => {
  beforeAll(async () => {
    charcoal = await createColor('Charcoal Slate', '#36414C');
    galvalume = await createColor('Galvalume Silver', '#B8C2CC');

    // Brackets: a counted part, $1.25 a piece, offered as a Component (ADR-0005).
    brackets = await saveProduct({
      name: 'Brackets',
      unit: 'qty',
      isComponent: true,
      allColors: true,
      materials: [{ name: 'Steel', price_per_lf_cents: 125 }],
    });

    // Installation: no Unit at all, which is Fixed Price — $250.00 once, whatever is typed.
    installation = await saveProduct({
      name: 'Installation',
      unit: 'none',
      isComponent: true,
      allColors: true,
      materials: [{ name: 'Standard', price_per_lf_cents: 25_000 }],
    });

    // Fascia: two Material Types, one with two Sizes at different Prices. $5.00 and $7.00 a
    // foot for Aluminum, $6.50 for Steel, and both parts declared beneath it.
    fascia = await saveProduct({
      name: 'Fascia',
      unit: 'lf',
      allColors: true,
      components: [brackets.id, installation.id],
      materials: [
        {
          name: 'Aluminum',
          sizes: [
            { price_per_lf_cents: 500, gauge: '26', width_in: 5, length_ft: 5 },
            { price_per_lf_cents: 700, gauge: '26', width_in: 5, length_ft: 10 },
          ],
        },
        {
          name: 'Steel',
          sizes: [{ price_per_lf_cents: 650, gauge: '24', width_in: 5, length_ft: 5 }],
        },
      ],
    });

    // Downpipes: one Material Type with a general Price and no Sizes, so the Material Type's
    // figure is what its Lines bill at — $9.00 a foot.
    downpipes = await saveProduct({
      name: 'Downpipes',
      unit: 'lf',
      allColors: true,
      materials: [{ name: 'Metal', price_per_lf_cents: 900 }],
    });

    // Steel Plate is weighed: $2.50 a pound, and 7.5 pounds is an honest sale.
    steelPlate = await saveProduct({
      name: 'Steel Plate',
      unit: 'lbs',
      allColors: true,
      materials: [{ name: 'Steel', price_per_lf_cents: 250 }],
    });

    // Cap: five pieces at $4.00 each. Later the catalog turns it into a Fixed Price Product,
    // which is how a Copied Quote follows a Product changing how it sells.
    cap = await saveProduct({
      name: 'Cap',
      unit: 'qty',
      allColors: true,
      materials: [{ name: 'Aluminum', price_per_lf_cents: 400 }],
    });

    // Bare Cap offers no Colors, so its Lines carry none and nothing is printed beside them.
    bareCap = await saveProduct({
      name: 'Bare Cap',
      unit: 'qty',
      allColors: false,
      materials: [{ name: 'Aluminum', price_per_lf_cents: 300 }],
    });

    // A Preview: saved for completion later, with no Material Types, so it is not sellable.
    preview = await saveProduct({
      name: 'Ribbed Roof Panel',
      unit: 'lf',
      saveAsPreview: true,
    });
  });

  it('prices every Line from its own Size, Material Type and Unit', async () => {
    const size5x10 = sizeOf(fascia, 'Aluminum', 10);
    const size5x5 = sizeOf(fascia, 'Aluminum', 5);
    const steel5x5 = sizeOf(fascia, 'Steel', 5);

    const issued = await issueQuote({
      customer_name: 'Maple Ridge Contracting',
      seller_name: 'Adel',
      items: [
        // A Size's Price wins over its Material Type's: 12.5 lf at $7.00, not $5.00. The Unit
        // the payload claims is ignored: the catalog's `lf` is what the Line bills in.
        {
          product_id: fascia.id,
          material_type: 'Aluminum',
          size_id: size5x10.id,
          color_id: charcoal.id,
          quantity: 12.5,
          unit: 'qty',
          note: 'North elevation',
        },
        // A half-cent lands on the cent: 3.333 lf x $5.00 = $16.665, rounded once per Line.
        {
          product_id: fascia.id,
          material_type: 'Aluminum',
          size_id: size5x5.id,
          color_id: galvalume.id,
          quantity: 3.333,
        },
        // No Sizes: the Material Type's $9.00 general Price covers the Line.
        { product_id: downpipes.id, material_type: 'Metal', color_id: charcoal.id, quantity: 20 },
        // A weight, with a fraction of a pound.
        { product_id: steelPlate.id, material_type: 'Steel', color_id: charcoal.id, quantity: 7.5 },
        // Fixed Price: the quantity is ignored, because there is none to multiply.
        {
          product_id: installation.id,
          material_type: 'Standard',
          color_id: charcoal.id,
          quantity: 3,
        },
      ],
    });

    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    plainQuote = issued.body as QuoteDetail;

    // 8750 + 1667 + 18000 + 1875 + 25000.
    expect(plainQuote.quote.total_cents).toBe(55_292);
    expect(plainQuote.quote.quote_number).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{5}$/);

    const [fasciaLong, fasciaShort, downpipe, plate, install] = plainQuote.items;
    expect(fasciaLong).toMatchObject({
      product_name: 'Fascia',
      material_type: 'Aluminum',
      gauge: '26',
      width_in: 5,
      length_ft: 10,
      unit: 'lf',
      quantity: 12.5,
      product_price_per_lf_cents: 700,
      color_price_per_lf_cents: 0,
      combined_price_per_lf_cents: 700,
      line_total_cents: 8750,
      note: 'North elevation',
      parent_item_id: null,
      in_total: 1,
      color_name: 'Charcoal Slate',
      color_hex: '#36414C',
    });
    expect(fasciaShort).toMatchObject({
      product_price_per_lf_cents: 500,
      quantity: 3.333,
      unit: 'lf',
      line_total_cents: 1667,
      color_name: 'Galvalume Silver',
    });
    expect(downpipe).toMatchObject({
      product_name: 'Downpipes',
      unit: 'lf',
      quantity: 20,
      product_price_per_lf_cents: 900,
      line_total_cents: 18_000,
    });
    expect(plate).toMatchObject({
      product_name: 'Steel Plate',
      unit: 'lbs',
      quantity: 7.5,
      product_price_per_lf_cents: 250,
      line_total_cents: 1875,
    });
    expect(install).toMatchObject({
      product_name: 'Installation',
      unit: null,
      quantity: null,
      product_price_per_lf_cents: 25_000,
      line_total_cents: 25_000,
    });

    // Rounding is per Line, not on the sum: two Lines of 3.333 lf at $5.00 are $16.67 each,
    // and the quote says $33.34 rather than the $33.33 a rounded sum would give.
    const rounding = await issueQuote({
      items: [
        {
          product_id: fascia.id,
          material_type: 'Aluminum',
          size_id: size5x5.id,
          color_id: charcoal.id,
          quantity: 3.333,
        },
        {
          product_id: fascia.id,
          material_type: 'Aluminum',
          size_id: size5x5.id,
          color_id: galvalume.id,
          quantity: 3.333,
        },
      ],
    });
    expect(rounding.status, JSON.stringify(rounding.body)).toBe(201);
    expect(rounding.body.items.map((item: IssuedItemRow) => item.line_total_cents)).toEqual([
      1667, 1667,
    ]);
    expect(rounding.body.quote.total_cents).toBe(3334);

    // The same Lines without either percentage cost the same: neither choice touches the
    // Grand Total, only what is printed beneath it.
    const withoutChoices = await issueQuote({
      items: [
        {
          product_id: fascia.id,
          material_type: 'Steel',
          size_id: steel5x5.id,
          color_id: charcoal.id,
          quantity: 10.5,
        },
      ],
    });
    expect(withoutChoices.status).toBe(201);
    expect(withoutChoices.body.quote.total_cents).toBe(6825);
  });

  it('bills a Component in its own Unit, and counts it only when Include in Price', async () => {
    const size5x5 = sizeOf(fascia, 'Aluminum', 5);

    const issued = await issueQuote({
      customer_name: 'Maple Ridge Contracting',
      items: [
        {
          product_id: fascia.id,
          material_type: 'Aluminum',
          size_id: size5x5.id,
          color_id: charcoal.id,
          quantity: 10,
          components: [
            // 40 pieces at $1.25: its own Unit and its own Price, not the Fascia's $5.00.
            {
              product_id: brackets.id,
              material_type: 'Steel',
              color_id: charcoal.id,
              quantity: 40,
              in_total: true,
            },
            // Supplied with the Fascia but already inside its Price: listed, never charged.
            {
              product_id: brackets.id,
              material_type: 'Steel',
              color_id: galvalume.id,
              quantity: 12,
              in_total: false,
            },
            // A Fixed Price part joins the Grand Total once, however many are typed.
            {
              product_id: installation.id,
              material_type: 'Standard',
              color_id: charcoal.id,
              quantity: 1,
              in_total: true,
            },
          ],
        },
      ],
    });

    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    const quote = issued.body as QuoteDetail;

    // 10 lf at $5.00, plus $50.00 of brackets and $250.00 of installation; the $15.00 of
    // brackets supplied inside the Fascia's Price is not added.
    expect(quote.quote.total_cents).toBe(35_000);
    expect(quote.items.map((item) => item.line_total_cents)).toEqual([
      5_000, 5_000, 1_500, 25_000,
    ]);

    const [parent, charged, free, fixedPart] = quote.items;
    expect(parent).toMatchObject({ parent_item_id: null, in_total: 1, unit: 'lf', quantity: 10 });
    expect(charged).toMatchObject({
      parent_item_id: parent.id,
      in_total: 1,
      unit: 'qty',
      quantity: 40,
      product_price_per_lf_cents: 125,
      line_total_cents: 5000,
      note: null,
    });
    expect(free).toMatchObject({
      parent_item_id: parent.id,
      in_total: 0,
      unit: 'qty',
      quantity: 12,
      line_total_cents: 1500,
    });
    expect(fixedPart).toMatchObject({
      parent_item_id: parent.id,
      in_total: 1,
      unit: null,
      quantity: null,
      line_total_cents: 25_000,
    });

    // The flags are the whole difference: the same parts, none of them charged, total the
    // Fascia alone.
    const noneCharged = await issueQuote({
      items: [
        {
          product_id: fascia.id,
          material_type: 'Aluminum',
          size_id: size5x5.id,
          color_id: charcoal.id,
          quantity: 10,
          components: [
            {
              product_id: brackets.id,
              material_type: 'Steel',
              color_id: charcoal.id,
              quantity: 40,
              in_total: false,
            },
            {
              product_id: installation.id,
              material_type: 'Standard',
              color_id: charcoal.id,
              quantity: 1,
              in_total: false,
            },
          ],
        },
      ],
    });
    expect(noneCharged.status).toBe(201);
    expect(noneCharged.body.quote.total_cents).toBe(5_000);

    // The archive records what the flag said then, even after the same parts are charged on
    // another quote.
    const stored = await quoteDetail(quote.quote.id);
    expect(stored.items.filter((item) => item.parent_item_id !== null).map((item) => item.in_total))
      .toEqual([1, 0, 1]);
  });

  it('charges a Component its own Price within its own Line, and refuses what would double-bill it', async () => {
    const size5x5 = sizeOf(fascia, 'Aluminum', 5);

    const partLine = (over: Record<string, unknown> = {}) => ({
      product_id: brackets.id,
      material_type: 'Steel',
      color_id: charcoal.id,
      quantity: 4,
      in_total: true,
      ...over,
    });
    const parentLine = (components: unknown[]) => ({
      product_id: fascia.id,
      material_type: 'Aluminum',
      size_id: size5x5.id,
      color_id: charcoal.id,
      quantity: 10,
      components,
    });

    // A part has no note: a note on a Component would print nowhere the seller could see it.
    const noted = await issueQuote({
      items: [parentLine([partLine({ note: 'Fitted by the crew' })])],
    });
    expect(noted.status).toBe(400);
    expect(noted.body.error).toBe(
      'Component "Brackets" cannot carry a note: a Component\'s Line is the part and nothing else.'
    );

    // A quote expands exactly one level: a part cannot carry parts of its own.
    const nested = await issueQuote({
      items: [parentLine([partLine({ components: [partLine()] })])],
    });
    expect(nested.status).toBe(400);
    expect(nested.body.error).toContain('cannot carry Components of its own');

    // A Product the Fascia does not declare cannot be smuggled in beneath its Line.
    const undeclared = await issueQuote({
      items: [parentLine([partLine({ product_id: cap.id })])],
    });
    expect(undeclared.status).toBe(400);
    expect(undeclared.body.error).toContain('does not declare "Cap" as a Component');

    // The same part in the same Size and Color twice would bill it twice.
    const repeated = await issueQuote({ items: [parentLine([partLine(), partLine()])] });
    expect(repeated.status).toBe(400);
    expect(repeated.body.error).toBe(
      'Component row 2 (Brackets) repeats an earlier row: the same Component billed twice needs a different Material Type, Size or Color.'
    );

    // A different Color is a different variant, and both are charged.
    const variant = await issueQuote({
      items: [parentLine([partLine(), partLine({ color_id: galvalume.id })])],
    });
    expect(variant.status).toBe(201);
    // The Fascia's 10 lf at $5.00 plus two charged parts at 4 x $1.25 each.
    expect(variant.body.quote.total_cents).toBe(6000);
  });

  it('takes the Senior Discount off the Grand Total without rewriting it', async () => {
    const size5x5 = sizeOf(fascia, 'Aluminum', 5);
    const line = {
      product_id: fascia.id,
      material_type: 'Aluminum',
      size_id: size5x5.id,
      color_id: charcoal.id,
      quantity: 10,
    };

    // The Lines the discount is taken off. Authored once here so the draft document, the
    // issued quote and the 10% case all price the same order.
    discountItems = [
      {
        product_id: fascia.id,
        material_type: 'Aluminum',
        size_id: sizeOf(fascia, 'Aluminum', 10).id,
        color_id: charcoal.id,
        quantity: 12.5,
      },
      {
        product_id: fascia.id,
        material_type: 'Aluminum',
        size_id: size5x5.id,
        color_id: galvalume.id,
        quantity: 3.333,
      },
      { product_id: downpipes.id, material_type: 'Metal', color_id: charcoal.id, quantity: 20 },
      { product_id: steelPlate.id, material_type: 'Steel', color_id: charcoal.id, quantity: 7.5 },
      {
        product_id: installation.id,
        material_type: 'Standard',
        color_id: charcoal.id,
        quantity: 3,
      },
    ];

    // 20% of $552.92 is $110.584, printed as $110.58 off, leaving $442.34. The quote keeps
    // stating $552.92: the reduced figure is a document line, not a second total.
    const withDiscount = await issueQuote({
      customer_name: 'Maple Ridge Contracting',
      seller_name: 'Adel',
      down_payment_pct: 40,
      senior_discount_pct: 20,
      items: discountItems,
    });
    expect(withDiscount.status, JSON.stringify(withDiscount.body)).toBe(201);
    discountQuote = withDiscount.body as QuoteDetail;
    expect(discountQuote.quote.total_cents).toBe(55_292);
    expect(discountQuote.quote.senior_discount_pct).toBe(20);
    expect(discountQuote.quote.down_payment_pct).toBe(40);

    // 10% of $552.92 is $55.292, printed as $55.29 off, leaving $497.63.
    const tenPercent = await issueQuote({
      senior_discount_pct: 10,
      items: discountItems,
    });
    expect(tenPercent.status).toBe(201);
    expect(tenPercent.body.quote.total_cents).toBe(55_292);
    expect(tenPercent.body.quote.senior_discount_pct).toBe(10);
    expect(await quotePdfText(tenPercent.body.quote.id)).toContain(
      'GRAND TOTAL:$552.92(-10%):$497.63'
    );

    // The other offered share is stored the same way, and it too leaves the total alone.
    const halfDown = await issueQuote({ down_payment_pct: 50, items: discountItems });
    expect(halfDown.status).toBe(201);
    expect(halfDown.body.quote.down_payment_pct).toBe(50);
    expect(halfDown.body.quote.total_cents).toBe(55_292);

    // Neither percentage is ever zero, and nothing outside the offered values is stored.
    for (const bad of [0, 5, 15, 30, 100, '10.5']) {
      const res = await issueQuote({ senior_discount_pct: bad, items: [line] });
      expect(res.status, `senior_discount_pct: ${JSON.stringify(bad)}`).toBe(400);
      expect(res.body.error).toBe('Senior Discount must be 10% or 20%, or left unset.');
    }
    for (const bad of [0, 10, 25, 100]) {
      const res = await issueQuote({ down_payment_pct: bad, items: [line] });
      expect(res.status, `down_payment_pct: ${JSON.stringify(bad)}`).toBe(400);
      expect(res.body.error).toBe('Down Payment must be 40% or 50%, or left unset.');
    }
  });

  it('prints the archive it stored, Line by Line, with the discount beneath the Grand Total', async () => {
    const printed = await quotePdfText(discountQuote.quote.id);

    // The table's figures, each the one the archive holds.
    for (const amount of ['$87.50', '$16.67', '$180.00', '$18.75', '$250.00']) {
      expect(printed, `printed quote is missing ${amount}`).toContain(amount);
    }
    // The bar, and the Senior Discount's pair under it: the total, then the reduced amount.
    expect(printed).toContain('GRAND TOTAL:$552.92');
    expect(printed).toContain('(-20%):$442.34');
    expect(totalsPrinted(printed)).toEqual(['GRAND TOTAL:$552.92(-20%):$442.34']);

    // The Down Payment is stated as a share of that total, and never changes it.
    expect(printed).toContain('DOWN PAYMENT');
    expect(printed).toContain('40%');

    // A Fixed Price Line has no quantity to state, so the column reads the dash and the
    // Total Price is the catalog Price once.
    expect(printed).toContain('—');

    // A draft and the quote it becomes are priced by the same rule, so the two documents
    // print the same total for the same Lines — the one the form hands over and the one the
    // archive stores.
    const draft = await draftPdfText({
      quote_date: QUOTE_DATE,
      customer_name: 'Maple Ridge Contracting',
      seller_name: 'Adel',
      down_payment_pct: 40,
      senior_discount_pct: 20,
      items: discountItems,
    });
    expect(totalsPrinted(draft)).toEqual(totalsPrinted(printed));
    expect(draft).toContain('$87.50');
    expect(draft).toContain('$250.00');
  });

  it('keeps an Issued Quote at the prices it was issued with when the catalog moves', async () => {
    const size5x5 = sizeOf(fascia, 'Aluminum', 5);
    const size5x10 = sizeOf(fascia, 'Aluminum', 10);
    const steel5x5 = sizeOf(fascia, 'Steel', 5);

    // The catalog raises Aluminum to $6.00 and $9.00 a foot. Sizes are rebuilt, so their ids
    // change too — which is exactly what a copy has to survive.
    fascia = await saveProduct(
      {
        name: 'Fascia',
        unit: 'lf',
        allColors: true,
        components: [brackets.id, installation.id],
        materials: [
          {
            name: 'Aluminum',
            sizes: [
              { price_per_lf_cents: 600, gauge: '26', width_in: 5, length_ft: 5 },
              { price_per_lf_cents: 900, gauge: '26', width_in: 5, length_ft: 10 },
            ],
          },
          {
            name: 'Steel',
            sizes: [{ price_per_lf_cents: 650, gauge: '24', width_in: 5, length_ft: 5 }],
          },
        ],
      },
      fascia.id
    );
    // Every Size is a new row now: the ids the issued quote never stored are gone, and only
    // its Dimensions survived.
    expect(sizeOf(fascia, 'Aluminum', 10).id).not.toBe(size5x10.id);
    expect(sizeOf(fascia, 'Aluminum', 5).id).not.toBe(size5x5.id);
    expect(sizeOf(fascia, 'Steel', 5).id).not.toBe(steel5x5.id);

    // The issued quote still states what it stated yesterday, down to each row's Price.
    const stored = await quoteDetail(plainQuote.quote.id);
    expect(stored.quote.total_cents).toBe(55_292);
    expect(stored.items[0]).toMatchObject({
      product_price_per_lf_cents: 700,
      combined_price_per_lf_cents: 700,
      line_total_cents: 8750,
      quantity: 12.5,
      gauge: '26',
      width_in: 5,
      length_ft: 10,
    });
    expect(stored.items[1]).toMatchObject({
      product_price_per_lf_cents: 500,
      line_total_cents: 1667,
    });

    // And so does the document printed from it.
    const printed = await quotePdfText(plainQuote.quote.id);
    expect(printed).toContain('GRAND TOTAL:$552.92');
    expect(printed).toContain('$87.50');
    expect(printed).not.toContain('$112.50');
  });

  it('re-prices a Copied Quote from the catalog as it stands, and never from the snapshot', async () => {
    const copy = await api(`/quotes/${discountQuote.quote.id}/copy`, {
      method: 'POST',
      cookie: adminCookie,
    });
    expect(copy.status, JSON.stringify(copy.body)).toBe(200);
    expect(copy.body.source_quote_number).toBe(discountQuote.quote.quote_number);
    expect(copy.body.customer_name).toBe('Maple Ridge Contracting');
    expect(copy.body.down_payment_pct).toBe(40);
    expect(copy.body.senior_discount_pct).toBe(20);
    expect(copy.body.items).toHaveLength(5);

    // Each Line comes back holding today's Size id for the same Dimensions, not the one the
    // quote was issued with.
    expect(copy.body.items[0]).toMatchObject({
      product_id: fascia.id,
      material_type: 'Aluminum',
      sizeResolution: {
        size_id: sizeOf(fascia, 'Aluminum', 10).id,
        sizeIssue: null,
        fallbackSizeLabel: null,
      },
      color_id: charcoal.id,
      quantity: 12.5,
      productIssue: null,
      colorIssue: null,
    });
    expect(copy.body.items[1].sizeResolution.size_id).toBe(sizeOf(fascia, 'Aluminum', 5).id);

    // Re-issued unchanged, the copy bills today's prices: 12.5 x $9.00, 3.333 x $6.00, and
    // the Lines the catalog did not move stay where they were.
    const reissued = await issueQuote({
      customer_name: copy.body.customer_name,
      seller_name: copy.body.seller_name,
      down_payment_pct: copy.body.down_payment_pct,
      senior_discount_pct: copy.body.senior_discount_pct,
      items: draftItemsFromCopy(copy.body.items),
    });
    expect(reissued.status, JSON.stringify(reissued.body)).toBe(201);
    expect(reissued.body.items[0]).toMatchObject({
      product_price_per_lf_cents: 900,
      line_total_cents: 11_250,
      quantity: 12.5,
    });
    expect(reissued.body.items[1]).toMatchObject({
      product_price_per_lf_cents: 600,
      line_total_cents: 2000, // 3.333 x $6.00 = $19.998
    });
    // 11250 + 2000 + 18000 + 1875 + 25000.
    expect(reissued.body.quote.total_cents).toBe(58_125);
    expect(reissued.body.quote.id).not.toBe(discountQuote.quote.id);

    // The source quote is untouched: a copy is a new document, not a revision.
    expect((await quoteDetail(discountQuote.quote.id)).quote.total_cents).toBe(55_292);

    // 20% of $581.25 is $116.25 off, leaving $465.00 — and the document says both.
    const printed = await quotePdfText(reissued.body.quote.id);
    expect(printed).toContain('GRAND TOTAL:$581.25');
    expect(printed).toContain('(-20%):$465.00');
  });

  it('re-prices a Copied Quote\'s Components too, and carries each one\'s Include in Price', async () => {
    const size5x5 = sizeOf(fascia, 'Aluminum', 5);

    const issued = await issueQuote({
      items: [
        {
          product_id: fascia.id,
          material_type: 'Aluminum',
          size_id: size5x5.id,
          color_id: charcoal.id,
          quantity: 10,
          components: [
            {
              product_id: brackets.id,
              material_type: 'Steel',
              color_id: charcoal.id,
              quantity: 40,
              in_total: true,
            },
            {
              product_id: brackets.id,
              material_type: 'Steel',
              color_id: galvalume.id,
              quantity: 12,
              in_total: false,
            },
          ],
        },
      ],
    });
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    // $60.00 of Fascia and $50.00 of brackets; the other twelve are supplied free.
    expect(issued.body.quote.total_cents).toBe(11_000);

    // The part goes up from $1.25 to $1.50 a piece.
    brackets = await saveProduct(
      {
        name: 'Brackets',
        unit: 'qty',
        isComponent: true,
        allColors: true,
        materials: [{ name: 'Steel', price_per_lf_cents: 150 }],
      },
      brackets.id
    );

    const copy = await api(`/quotes/${issued.body.quote.id}/copy`, {
      method: 'POST',
      cookie: adminCookie,
    });
    expect(copy.status, JSON.stringify(copy.body)).toBe(200);
    const copiedParts = copy.body.items[0].components;
    expect(copiedParts).toHaveLength(2);
    expect(copiedParts[0]).toMatchObject({
      product_id: brackets.id,
      material_type: 'Steel',
      size_id: null,
      quantity: 40,
      in_total: true,
      productIssue: null,
    });
    expect(copiedParts[1]).toMatchObject({ quantity: 12, in_total: false });

    const reissued = await issueQuote({ items: draftItemsFromCopy(copy.body.items) });
    expect(reissued.status, JSON.stringify(reissued.body)).toBe(201);
    // 10 lf at $6.00, plus 40 charged pieces at $1.50; the free twelve stay out.
    expect(reissued.body.quote.total_cents).toBe(12_000);
    const partRows = reissued.body.items.filter((item: IssuedItemRow) => item.parent_item_id !== null);
    expect(partRows.map((item: IssuedItemRow) => item.line_total_cents)).toEqual([6000, 1800]);
    expect(partRows.map((item: IssuedItemRow) => item.in_total)).toEqual([1, 0]);

    // The source quote keeps the prices it charged at the time.
    expect((await quoteDetail(issued.body.quote.id)).quote.total_cents).toBe(11_000);
  });

  it('follows a Product that changes how it sells, from pieces to a Fixed Price', async () => {
    const issued = await issueQuote({
      items: [
        { product_id: cap.id, material_type: 'Aluminum', color_id: charcoal.id, quantity: 5 },
      ],
    });
    expect(issued.status).toBe(201);
    expect(issued.body.quote.total_cents).toBe(2000); // 5 x $4.00

    // The catalog turns Cap into a Fixed Price Product at $9.00: no Unit, no quantity, one
    // charge however many the old quote sold.
    cap = await saveProduct(
      {
        name: 'Cap',
        unit: 'none',
        allColors: true,
        materials: [{ name: 'Aluminum', price_per_lf_cents: 900 }],
      },
      cap.id
    );
    expect(cap.unit).toBeNull();

    const copy = await api(`/quotes/${issued.body.quote.id}/copy`, {
      method: 'POST',
      cookie: adminCookie,
    });
    expect(copy.status).toBe(200);
    expect(copy.body.items[0]).toMatchObject({
      product_id: cap.id,
      material_type: 'Aluminum',
      quantity: null,
      color_id: charcoal.id,
    });

    const reissued = await issueQuote({ items: draftItemsFromCopy(copy.body.items) });
    expect(reissued.status, JSON.stringify(reissued.body)).toBe(201);
    expect(reissued.body.quote.total_cents).toBe(900);
    expect(reissued.body.items[0]).toMatchObject({
      unit: null,
      quantity: null,
      product_price_per_lf_cents: 900,
      line_total_cents: 900,
    });

    // The issued quote still says five pieces at $4.00: history does not follow the catalog.
    const stored = await quoteDetail(issued.body.quote.id);
    expect(stored.quote.total_cents).toBe(2000);
    expect(stored.items[0]).toMatchObject({ unit: 'qty', quantity: 5, line_total_cents: 2000 });
  });

  it('refuses to bill a Line at any figure the catalog cannot back', async () => {
    const size5x10 = sizeOf(fascia, 'Aluminum', 10);
    const badLine = (over: Record<string, unknown> = {}) => ({
      product_id: fascia.id,
      material_type: 'Aluminum',
      size_id: size5x10.id,
      color_id: charcoal.id,
      quantity: 10,
      ...over,
    });

    // A Preview has no Material Types, so it has no Price any Line could be quoted at.
    const previewLine = await issueQuote({
      items: [
        { product_id: preview.id, material_type: 'Aluminum', color_id: charcoal.id, quantity: 10 },
      ],
    });
    expect(previewLine.status).toBe(400);
    expect(previewLine.body.error).toBe(
      'Product "Ribbed Roof Panel" has no material types yet, so it cannot be quoted.'
    );

    // A Line bills in its Product's Unit, so a piece count is whole and every quantity is
    // positive; a half-typed Line is refused rather than priced as nothing.
    const cases: Array<{ line: Record<string, unknown>; error: string }> = [
      {
        line: badLine({ quantity: 0 }),
        error: 'Every quote line must have linear feet between 0 and 1000000.',
      },
      {
        line: badLine({ quantity: -4 }),
        error: 'Every quote line must have linear feet between 0 and 1000000.',
      },
      {
        line: badLine({ quantity: 1_000_001 }),
        error: 'Every quote line must have linear feet between 0 and 1000000.',
      },
      {
        line: { product_id: brackets.id, material_type: 'Steel', color_id: charcoal.id, quantity: 2.5 },
        error: 'Every quote line billed in pieces must have a whole number of pieces.',
      },
      {
        line: badLine({ material_type: 'Copper' }),
        error: 'Material Type "Copper" is not defined for product "Fascia".',
      },
      {
        line: badLine({ size_id: undefined }),
        error:
          'Every quote line for "Fascia" whose Material Type "Aluminum" has sizes must have a Size selected.',
      },
      {
        line: badLine({ size_id: 999_999 }),
        error:
          'Size #999999 is not defined for Material Type "Aluminum" of product "Fascia".',
      },
      {
        line: badLine({ color_id: undefined }),
        error: 'Every quote line for "Fascia" must have a Color selected.',
      },
    ];
    for (const { line, error } of cases) {
      const res = await issueQuote({ items: [line] });
      expect(res.status, JSON.stringify(line)).toBe(400);
      expect(res.body.error, JSON.stringify(line)).toBe(error);
    }

    // A Product that offers no Colors has nothing to pick, so a Line that names one is
    // refused and one that names none prints no swatch.
    const colorOnColorless = await issueQuote({
      items: [
        { product_id: bareCap.id, material_type: 'Aluminum', color_id: charcoal.id, quantity: 3 },
      ],
    });
    expect(colorOnColorless.status).toBe(400);
    expect(colorOnColorless.body.error).toBe(
      'Product "Bare Cap" offers no colors, so its line cannot carry one.'
    );

    const colorless = await issueQuote({
      items: [{ product_id: bareCap.id, material_type: 'Aluminum', quantity: 3 }],
    });
    expect(colorless.status, JSON.stringify(colorless.body)).toBe(201);
    expect(colorless.body.items[0]).toMatchObject({
      source_color_id: null,
      color_name: '',
      color_hex: '',
      line_total_cents: 900,
    });

    // Nothing to price at all.
    const empty = await issueQuote({ items: [] });
    expect(empty.status).toBe(400);
    expect(empty.body.error).toBe('Add at least one complete product line.');

    // More than 200 Lines is refused before one of them is priced.
    const tooMany = await issueQuote({
      items: Array.from({ length: 201 }, () => badLine()),
    });
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.error).toBe('A single quote cannot exceed 200 line items.');

    // A refusal writes nothing: the list of issued quotes is the same length afterwards.
    const before = await api('/quotes', { cookie: adminCookie });
    const refused = await issueQuote({ items: [badLine({ quantity: 0 })] });
    expect(refused.status).toBe(400);
    const after = await api('/quotes', { cookie: adminCookie });
    expect(after.body).toHaveLength(before.body.length);
  });

  it('stops quoting a Product that goes Unavailable, and keeps every quote that already names it', async () => {
    const unavailable = await api(`/products/${downpipes.id}/availability`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { is_available: false },
    });
    expect(unavailable.status).toBe(200);

    const refused = await issueQuote({
      items: [
        { product_id: downpipes.id, material_type: 'Metal', color_id: charcoal.id, quantity: 20 },
      ],
    });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe('One or more selected products are unavailable or deleted.');

    // History keeps the Line it recorded, and so does the document printed from it.
    const stored = await quoteDetail(plainQuote.quote.id);
    const downpipeRow = stored.items.find((item) => item.product_name === 'Downpipes')!;
    expect(downpipeRow).toMatchObject({ quantity: 20, line_total_cents: 18_000 });
    expect(await quotePdfText(plainQuote.quote.id)).toContain('$180.00');

    // A copy names the part as unavailable and asks for a replacement instead of pricing it.
    const copy = await api(`/quotes/${plainQuote.quote.id}/copy`, {
      method: 'POST',
      cookie: adminCookie,
    });
    expect(copy.status).toBe(200);
    const copiedDownpipe = copy.body.items.find(
      (item: { material_type: string }) => item.material_type === 'Metal'
    );
    expect(copiedDownpipe).toMatchObject({
      product_id: null,
      productIssue: 'unavailable',
      fallbackProductName: 'Downpipes',
    });

    const restored = await api(`/products/${downpipes.id}/availability`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { is_available: true },
    });
    expect(restored.status).toBe(200);
  });

  it('refuses a Product Quote whose rows, the parts beneath them included, outrun the document', async () => {
    const colour = await createColor('Limit Slate', '#36414C');
    const washer = await saveProduct({
      name: 'Limit Washer',
      unit: 'qty',
      isComponent: true,
      materials: [{ name: 'Steel', price_per_lf_cents: 100 }],
    });
    const panel = await saveProduct({
      name: 'Limit Panel',
      unit: 'lf',
      components: [washer.id],
      materials: [{ name: 'Aluminum', price_per_lf_cents: 500 }],
    });

    // 101 lines, each with one Component of its own: 202 rows, past the 200 a document may
    // hold, even though the payload's own list is only 101 long (ADR-0021).
    const items = Array.from({ length: 101 }, () => ({
      product_id: panel.id,
      material_type: 'Aluminum',
      size_id: null,
      color_id: colour.id,
      quantity: 1,
      components: [
        {
          product_id: washer.id,
          material_type: 'Steel',
          size_id: null,
          color_id: colour.id,
          quantity: 1,
          in_total: false,
        },
      ],
    }));

    const refused = await issueQuote({ items });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toContain('200');
  });

  it('never states a total other than the sum of the rows that count', async () => {
    const list = await api('/quotes', { cookie: adminCookie });
    expect(list.status).toBe(200);
    expect(list.body.length).toBeGreaterThanOrEqual(9);

    for (const row of list.body as IssuedQuoteRow[]) {
      const detail = await quoteDetail(row.id);
      const { quote, items } = detail;

      // Every row's money is the one expression the app prices with: quantity times Price,
      // or the Price once for a Fixed Price row.
      for (const item of items) {
        expect(
          item.line_total_cents,
          `${quote.quote_number} / ${item.product_name}`
        ).toBe(
          lineTotalCents({
            quantity: item.quantity,
            pricePerUnitCents: item.product_price_per_lf_cents,
          })
        );
        expect(item.color_price_per_lf_cents).toBe(0);
      }

      // A Product's row always counts; a Component's only when it was In Total.
      const counted = items
        .filter((item) => item.parent_item_id === null || item.in_total === 1)
        .reduce((sum, item) => sum + item.line_total_cents, 0);
      expect(counted, `${quote.quote_number} total`).toBe(quote.total_cents);
      // The list the Issued Quotes table shows reads the same stored figure.
      expect(row.total_cents, `${quote.quote_number} list total`).toBe(quote.total_cents);

      // The tree is two levels deep: a Component hangs off a Product's row and never off
      // another Component.
      const rootIds = new Set(items.filter((item) => item.parent_item_id === null).map((i) => i.id));
      for (const item of items) {
        if (item.parent_item_id === null) {
          expect(item.in_total).toBe(1);
        } else {
          expect(rootIds.has(item.parent_item_id)).toBe(true);
        }
      }
    }
  });
});

// A Service Quote is the second kind of quote (ADR-0021), and this is the same journey through
// it: build Services in the catalog, quote the work, read the invoice back, and check that the
// money on it is the money the catalog states.
describe('a Service Quote, priced end to end', () => {
  /** A Service as the Services card saves one: a name, a Type, a measure and its amount. */
  interface ServiceRow {
    id: number;
    name: string;
    type: string;
    unit: string;
    price_cents: number | null;
    image_path: string | null;
  }

  /** Saves a Service through the multipart endpoint the Services card uses. */
  async function saveService(
    fields: Record<string, string>,
    photo?: Buffer
  ): Promise<ServiceRow> {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    if (photo) {
      form.append('image', new Blob([Uint8Array.from(photo)], { type: 'image/png' }), 'photo.png');
    }
    const res = await api('/services', { method: 'POST', form, cookie: adminCookie });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as ServiceRow;
  }

  /** A Service as the quote form picks it: an Each Service's one Price, in cents. */
  function eachService(name: string, priceCents: number, type = 'inclusive') {
    return saveService({ name, type, unit: 'ea', price_cents: String(priceCents) });
  }

  function issueServiceQuote(body: Record<string, unknown>) {
    return api('/quotes', {
      method: 'POST',
      cookie: adminCookie,
      body: { kind: 'service', quote_date: QUOTE_DATE, ...body },
    });
  }

  /**
   * A PNG the panel accepts, since the stored Photo is a thumbnail of it. The colour is what the
   * picture is: a case that counts the files in the quote's store picks one no earlier case has
   * stored, because two Photos with the same bytes are the same file there.
   */
  async function pngBytes(
    background = { r: 8, g: 64, b: 145 }
  ): Promise<Buffer> {
    return sharp({ create: { width: 600, height: 400, channels: 3, background } })
      .png()
      .toBuffer();
  }

  it('bills one Each at the Price and two more, and reads the invoice back as it was sold', async () => {
    const wallWashing = await eachService('Wall Washing', 25_000);
    const issued = await issueServiceQuote({
      customer_name: 'Maple Ridge Contracting',
      senior_discount_pct: 20,
      items: [
        { service_id: wallWashing.id, quantity: 1, note: 'Front wall, two storeys' },
        { service_id: wallWashing.id, quantity: 2 },
      ],
    });

    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    // $250.00 to wash the wall once, $500.00 to wash it twice; nothing else on the quote.
    expect(issued.body.quote.total_cents).toBe(75_000);
    // The shares of the Grand Total are stored exactly as a Product Quote stores them.
    expect(issued.body.quote).toMatchObject({
      customer_name: 'Maple Ridge Contracting',
      senior_discount_pct: 20,
      down_payment_pct: null,
      total_cents: 75_000,
    });

    const [once, twice] = issued.body.items as IssuedItemRow[];
    expect(once).toMatchObject({
      kind: 'service',
      source_service_id: wallWashing.id,
      source_product_id: null,
      source_color_id: null,
      product_name: 'Wall Washing',
      service_type: 'inclusive',
      unit: 'ea',
      quantity: 1,
      note: 'Front wall, two storeys',
      service_price_cents: 25_000,
      // The Product's price columns hold none of a Service's amount (ADR-0023).
      product_price_per_lf_cents: 0,
      combined_price_per_lf_cents: 0,
      line_total_cents: 25_000,
      parent_item_id: null,
      in_total: 1,
    });
    expect(twice).toMatchObject({ quantity: 2, line_total_cents: 50_000, note: null });

    // What the archive read back is the invoice the seller built: the same names, Type, Unit,
    // Price, quantity and note, and the same money.
    const detail = await quoteDetail(issued.body.quote.id);
    expect(detail.items.map((item) => [item.kind, item.product_name, item.quantity])).toEqual([
      ['service', 'Wall Washing', 1],
      ['service', 'Wall Washing', 2],
    ]);
    const counted = detail.items.reduce((sum, item) => sum + item.line_total_cents, 0);
    expect(counted).toBe(detail.quote.total_cents);

    // Every row agrees with the shared arithmetic, read by hand from the catalog it was sold at.
    for (const item of detail.items) {
      expect(
        item.line_total_cents,
        `${detail.quote.quote_number} / ${item.product_name}`
      ).toBe(
        serviceLineTotalCents({
          unit: 'ea',
          pricePerUnitCents: item.service_price_cents,
          charges: [],
          ceilingQty: item.service_ceiling_qty,
          quantity: item.quantity,
        })
      );
    }
  });

  it("keeps the Service's Photo with the quote, in the quote's own image store", async () => {
    const pressureWashing = await saveService(
      { name: 'Pressure Washing', type: 'inclusive', unit: 'ea', price_cents: '18000' },
      await pngBytes()
    );
    expect(pressureWashing.image_path).toBeTruthy();

    const issued = await issueServiceQuote({
      items: [{ service_id: pressureWashing.id, quantity: 1 }],
    });
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);

    const [line] = issued.body.items as IssuedItemRow[];
    // The row points at the quote's own copy, not at the catalog's file, so deleting the
    // Service afterwards leaves the invoice looking as it did (ADR-0023).
    expect(line.product_image_path).toMatch(/^quotes\//);
    expect(line.product_image_path).not.toBe(pressureWashing.image_path);
    expect(fs.existsSync(path.join(dataDir, 'images', line.product_image_path!))).toBe(true);
  });

  it('keeps one file for the Photo two Service Quotes carry, named by its content', async () => {
    const pressureWashing = await saveService(
      { name: 'Shared Photo Pressure Washing', type: 'inclusive', unit: 'ea', price_cents: '18000' },
      await pngBytes({ r: 180, g: 24, b: 96 })
    );
    expect(pressureWashing.image_path).toBeTruthy();
    const filesBefore = quoteImageFiles();

    const first = await issueServiceQuote({ items: [{ service_id: pressureWashing.id, quantity: 1 }] });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const second = await issueServiceQuote({ items: [{ service_id: pressureWashing.id, quantity: 1 }] });
    expect(second.status, JSON.stringify(second.body)).toBe(201);

    const [firstLine] = first.body.items as IssuedItemRow[];
    const [secondLine] = second.body.items as IssuedItemRow[];
    // One catalog Photo, one file: the second quote names what the first already wrote, so the
    // store grows with the catalog and no longer with the number of quotes.
    expect(firstLine.product_image_path).toMatch(/^quotes\//);
    expect(firstLine.product_image_path).toBe(secondLine.product_image_path);
    expect(quoteImageFiles()).toHaveLength(filesBefore.length + 1);

    // The copy is the Service's thumbnail byte for byte, not a re-encode of it, and the route
    // that serves every stored photo serves it.
    const snapshot = fs.readFileSync(path.join(dataDir, 'images', firstLine.product_image_path!));
    const catalog = fs.readFileSync(path.join(dataDir, 'images', pressureWashing.image_path!));
    expect(snapshot.equals(catalog)).toBe(true);
    const served = await apiBuffer(`/images/${firstLine.product_image_path}`, adminCookie);
    expect(served.status).toBe(200);
    expect(served.buf.equals(snapshot)).toBe(true);
  });

  it('keeps the Service’s Photo after the Service leaves the catalog', async () => {
    const pressureWashing = await saveService(
      { name: 'Vanished Photo Pressure Washing', type: 'inclusive', unit: 'ea', price_cents: '18000' },
      await pngBytes({ r: 40, g: 120, b: 200 })
    );
    const issued = await issueServiceQuote({ items: [{ service_id: pressureWashing.id, quantity: 1 }] });
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    const [line] = issued.body.items as IssuedItemRow[];
    const snapshot = path.join(dataDir, 'images', line.product_image_path!);
    const kept = fs.readFileSync(snapshot);

    const deleted = await api(`/services/${pressureWashing.id}`, { method: 'DELETE', cookie: adminCookie });
    expect(deleted.status).toBe(200);

    // The catalog's own file went with the row; the quote's copy did not (ADR-0023), and the route
    // that serves a stored photo still serves it.
    expect(fs.existsSync(path.join(dataDir, 'images', pressureWashing.image_path!))).toBe(false);
    const served = await apiBuffer(`/images/${line.product_image_path}`, adminCookie);
    expect(served.status).toBe(200);
    expect(served.buf.equals(kept)).toBe(true);

    // The invoice reads back the row it sold, and its document still carries the picture.
    const detail = await quoteDetail(issued.body.quote.id);
    expect(detail.items[0].product_image_path).toBe(line.product_image_path);
    const pdf = await apiBuffer(`/quotes/${issued.body.quote.id}/export/pdf`, adminCookie);
    expect(pdf.status).toBe(200);
    // The header's lockup is one picture on the page; the Service's Photo is the one beyond it.
    expect((pdf.buf.toString('latin1').match(/\/Subtype \/Image/g) ?? []).length).toBeGreaterThan(1);
  });

  it('prints the Service’s Photo where it prints a Product’s, from the quote’s own copy', async () => {
    const pressureWashing = await saveService(
      { name: 'Pressure Washing Photo', type: 'inclusive', unit: 'ea', price_cents: '18000' },
      await pngBytes()
    );
    const dryWashing = await eachService('Dry Washing No Photo', 18_000);

    /** How many pictures the produced document carries. */
    const imagesIn = async (serviceId: number): Promise<number> => {
      const issued = await issueServiceQuote({ items: [{ service_id: serviceId, quantity: 1 }] });
      expect(issued.status, JSON.stringify(issued.body)).toBe(201);
      const pdf = await apiBuffer(`/quotes/${issued.body.quote.id}/export/pdf`, adminCookie);
      expect(pdf.status).toBe(200);
      // The header's lockup is one picture on the page; a Service's Photo is the one beyond it.
      return (pdf.buf.toString('latin1').match(/\/Subtype \/Image/g) ?? []).length;
    };

    // The same quote, priced the same way, twice: the only difference is whether the Service
    // was saved with a Photo — and the paper says so.
    const withPhoto = await imagesIn(pressureWashing.id);
    const without = await imagesIn(dryWashing.id);
    expect(withPhoto).toBe(without + 1);
  });

  it('bills a Labor Line its picked Charge once per worker, and keeps the range it was sold at', async () => {
    // A crew job priced by the hour: up to three hours is $200.00, three to four is $340.00 a
    // worker. The seller picks the second, and two workers take it.
    const crew = await saveService({
      name: 'Crew Time',
      type: 'labor',
      unit: 'wh',
      charges: JSON.stringify([
        { ceiling_qty: 3, price_cents: 20_000 },
        { ceiling_qty: 4, price_cents: 34_000 },
      ]),
    });

    const issued = await issueServiceQuote({
      customer_name: 'Maple Ridge Contracting',
      items: [
        { service_id: crew.id, ceiling_qty: 4, quantity: 2, note: 'Two workers, four hours' },
        { service_id: crew.id, ceiling_qty: 3, quantity: 1 },
      ],
    });

    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    // Two workers on the 3 – 4 wh job owe $680.00, and one on the 3 wh job owes $200.00: $880.00
    // by hand.
    expect(issued.body.quote.total_cents).toBe(88_000);

    const [crewOfTwo, oneWorker] = issued.body.items as IssuedItemRow[];
    expect(crewOfTwo).toMatchObject({
      kind: 'service',
      source_service_id: crew.id,
      service_type: 'labor',
      unit: 'wh',
      // The picked Charge, named by the ceiling that identifies it, and the words it was sold at.
      service_ceiling_qty: 4,
      service_range: '3 – 4 wh',
      service_price_cents: 34_000,
      // A Labor Line's quantity is a number of workers, not an hour count nobody worked out.
      quantity: 2,
      note: 'Two workers, four hours',
      line_total_cents: 68_000,
    });
    expect(oneWorker).toMatchObject({
      service_ceiling_qty: 3,
      service_range: 'Up to 3 wh',
      service_price_cents: 20_000,
      quantity: 1,
      line_total_cents: 20_000,
    });

    // The invoice the customer receives prints the range in the Quantity column with the crew
    // beneath it, and no amount beside the range: the billed figure answers to Total Price
    // alone (ADR-0027). Where the crew multiplies the Charge's amount, the document states
    // that amount per unit under the Service's name — `($340.00/wh)`, `($200.00/wh)` — the
    // true rate the customer verifies the total by (ADR-0028).
    const printed = await quotePdfText(issued.body.quote.id);
    expect(printed).toContain('($340.00/wh)');
    expect(printed).toContain('($200.00/wh)');
    // Each amount prints inside its price line and, where it is the Line's total, in Total
    // Price — never as a bare figure beside the range. $340.00 bills $680.00 once multiplied,
    // so it prints only inside its price line; $200.00 is one worker's whole bill and prints
    // twice, in its price line and in Total Price.
    expect(printed.match(/\$340\.00/g)).toHaveLength(1);
    expect(printed.match(/\$200\.00/g)).toHaveLength(2);
    expect(printed).toContain('3 – 4 wh');
    expect(printed).toContain('×2');
    expect(printed).toContain('Labor');
    expect(printed).toContain('$680.00');
    expect(totalsPrinted(printed)).toEqual(['GRAND TOTAL:$880.00']);

    // Editing the catalog afterwards cannot rewrite an invoice already issued.
    await api(`/services/${crew.id}`, {
      method: 'PUT',
      cookie: adminCookie,
      form: (() => {
        const form = new FormData();
        form.append('name', 'Crew Time');
        form.append('type', 'labor');
        form.append('unit', 'wh');
        form.append(
          'charges',
          JSON.stringify([
            { ceiling_qty: 3, price_cents: 90_000 },
            { ceiling_qty: 4, price_cents: 99_000 },
          ])
        );
        return form;
      })(),
    });
    const reread = await quoteDetail(issued.body.quote.id);
    expect(reread.items.map((item) => [item.service_range, item.service_price_cents])).toEqual([
      ['3 – 4 wh', 34_000],
      ['Up to 3 wh', 20_000],
    ]);
    expect(reread.quote.total_cents).toBe(88_000);
    expect(await quotePdfText(issued.body.quote.id)).toContain('3 – 4 wh');
  });

  it('bills a Service by the square foot its picked amount once, and states no count of it', async () => {
    const pressureWashing = await saveService({
      name: 'Pressure Washing',
      type: 'inclusive',
      unit: 'sf',
      charges: JSON.stringify([
        { ceiling_qty: 1000, price_cents: 15_000 },
        { ceiling_qty: 1500, price_cents: 28_000 },
      ]),
    });

    const issued = await issueServiceQuote({
      items: [{ service_id: pressureWashing.id, ceiling_qty: 1500 }],
    });
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);

    const [line] = issued.body.items as IssuedItemRow[];
    // $280.00 covers 1000 – 1500 sf, and nothing multiplies it: a job priced whole is not a rate.
    expect(line).toMatchObject({
      unit: 'sf',
      service_ceiling_qty: 1500,
      service_range: '1000 – 1500 sf',
      service_price_cents: 28_000,
      quantity: null,
      line_total_cents: 28_000,
    });
    expect(issued.body.quote.total_cents).toBe(28_000);

    // A measure typed into the payload is not what the row bills, and the row stores none.
    const withMeasure = await issueServiceQuote({
      items: [{ service_id: pressureWashing.id, ceiling_qty: 1000, quantity: 40 }],
    });
    expect(withMeasure.status, JSON.stringify(withMeasure.body)).toBe(201);
    expect(withMeasure.body.items[0]).toMatchObject({
      quantity: null,
      service_price_cents: 15_000,
      line_total_cents: 15_000,
    });
  });

  it('refuses a Charge the Service does not hold, and a crew that is not a whole number', async () => {
    const crew = await saveService({
      name: 'Crew Time Refused',
      type: 'labor',
      unit: 'wh',
      charges: JSON.stringify([{ ceiling_qty: 4, price_cents: 34_000 }]),
    });
    const area = await saveService({
      name: 'Area Refused',
      type: 'inclusive',
      unit: 'sf',
      charges: JSON.stringify([{ ceiling_qty: 1500, price_cents: 28_000 }]),
    });

    // A Charge belongs to the Service that states it, so a ceiling it never held prices nothing.
    for (const [service, ceiling] of [
      [crew, 9],
      [crew, 4.5],
      [area, 900],
    ] as const) {
      const refused = await issueServiceQuote({
        items: [{ service_id: service.id, ceiling_qty: ceiling, quantity: 1 }],
      });
      expect(refused.status, `ceiling ${ceiling}`).toBe(400);
      expect(refused.body.error, `ceiling ${ceiling}`).toContain('no charge');
    }

    // A row that names no Charge at all has nothing to bill with, and says so before the total.
    const unpicked = await issueServiceQuote({
      items: [{ service_id: crew.id, quantity: 1 }],
    });
    expect(unpicked.status).toBe(400);
    expect(unpicked.body.error).toContain('no charge');

    // A crew is a whole number of workers: half a man is a figure typed into the wrong column.
    const halfCrew = await issueServiceQuote({
      items: [{ service_id: crew.id, ceiling_qty: 4, quantity: 1.5 }],
    });
    expect(halfCrew.status).toBe(400);
    expect(halfCrew.body.error).toBe(
      'A Labor line bills a whole number of workers, one or more.'
    );
  });

  it('keeps the range and drops the amount on a Service Quote as an Empty invoice', async () => {
    const pressureWashing = await saveService({
      name: 'Pressure Washing Scope',
      type: 'inclusive',
      unit: 'sf',
      charges: JSON.stringify([{ ceiling_qty: 1500, price_cents: 28_000 }]),
    });

    const draft = await draftPdfText({
      kind: 'service',
      quote_date: QUOTE_DATE,
      empty_invoice: true,
      items: [{ service_id: pressureWashing.id, ceiling_qty: 1500, note: 'North elevation' }],
    });

    // The Price column is where a Service's money stands, so an Empty invoice keeps the
    // range alone there: what is quoted for, and nothing it costs.
    expect(draft).toContain('Up to 1500 sf');
    expect(draft).not.toContain('$280.00');
    expect(draft).toContain('GRAND TOTAL:');
    expect(draft).not.toMatch(/GRAND TOTAL:\$/);
    // No DRAFT under the title either: an Empty invoice wears no draft stamp.
    expect(draft).not.toContain('DRAFT');
  });

  it('refuses a count of work that is not a whole one', async () => {
    const wallWashing = await eachService('Wall Washing Half', 25_000);

    for (const quantity of [1.5, 0.5, 2.25]) {
      const refused = await issueServiceQuote({
        items: [{ service_id: wallWashing.id, quantity }],
      });
      expect(refused.status, `quantity ${quantity}`).toBe(400);
      expect(refused.body.error, `quantity ${quantity}`).toBe(
        'Every quote line billed in Each must be a whole count of work.'
      );
    }

    // A count of none at all is refused before the whole-number rule: a row nobody filled in is
    // not a row of half a job.
    const empty = await issueServiceQuote({ items: [{ service_id: wallWashing.id }] });
    expect(empty.status).toBe(400);
    expect(empty.body.error).toBe('Every quote line must have a count of work between 0 and 1000000.');
  });

  it('refuses a Service that is withheld, a Preview, or gone from the catalog', async () => {
    const withheld = await eachService('Withheld Washing', 25_000);
    const hidden = await api(`/services/${withheld.id}/availability`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { is_available: false },
    });
    expect(hidden.status, JSON.stringify(hidden.body)).toBe(200);

    const refusedWithheld = await issueServiceQuote({
      items: [{ service_id: withheld.id, quantity: 1 }],
    });
    expect(refusedWithheld.status).toBe(400);
    expect(refusedWithheld.body.error).toBe(
      'One or more selected services are unavailable or deleted.'
    );

    // A Service saved for completion later has nothing to bill with, and a Preview is never quoted.
    const preview = await saveService({
      name: 'Unpriced Washing',
      type: 'inclusive',
      unit: 'ea',
      saveAsPreview: 'true',
    });
    const refusedPreview = await issueServiceQuote({
      items: [{ service_id: preview.id, quantity: 1 }],
    });
    expect(refusedPreview.status).toBe(400);
    expect(refusedPreview.body.error).toBe(
      'Service "Unpriced Washing" has no price yet, so it cannot be quoted.'
    );

    const refusedGone = await issueServiceQuote({ items: [{ service_id: 999_999, quantity: 1 }] });
    expect(refusedGone.status).toBe(400);
    expect(refusedGone.body.error).toBe(
      'One or more selected services are unavailable or deleted.'
    );
  });

  it('prints the Service Quote: the same Service, Type and money the screen states', async () => {
    const wallWashing = await eachService('Wall Washing Print', 25_000);
    const rackInstall = await eachService('Rack Install Print', 125_000);
    const issued = await issueServiceQuote({
      customer_name: 'Maple Ridge Contracting',
      seller_name: 'Aldin Basic',
      items: [
        { service_id: wallWashing.id, quantity: 2, note: 'Front wall, two storeys' },
        { service_id: rackInstall.id, quantity: 1 },
      ],
    });
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    // Two washings at $250.00 and one rack at $1,250.00: $1,750.00, worked out by hand.
    expect(issued.body.quote.total_cents).toBe(175_000);

    // The invoice the customer receives prints what the archive states, column for column — five
    // columns now: the Type prints under the Service's name, and there is no Price column
    // (ADR-0027).
    const printed = await quotePdfText(issued.body.quote.id);
    expect(printed).toContain('#ServiceQuantityNotesTotal');
    expect(printed).toContain('Wall Washing Print');
    expect(printed).toContain('Rack Install Print');
    // Every Service this catalog can quote charges in Each, so every Type states All-inclusive.
    expect(printed).toContain('All-inclusive');
    // Each Line's count multiplies its Price, so the document states the Price per Unit under
    // the Service's name — `($250.00/ea)`, `($1,250.00/ea)` — while the billed amounts still
    // answer to Total Price alone, with no amount beside the count (ADR-0028, amending
    // ADR-0027).
    expect(printed).toContain('($250.00/ea)');
    expect(printed).toContain('($1,250.00/ea)');
    expect(printed).toContain('$500.00');
    expect(printed).toContain('$1,250.00');
    expect(printed).toContain('2 ea');
    expect(printed).toContain('Front wall, two storeys');
    expect(printed).toContain('2 service(s)');
    expect(printed).toContain('0 item(s)');
    expect(printed).toContain('3 ea');
    expect(totalsPrinted(printed)).toEqual(['GRAND TOTAL:$1,750.00']);

    // The draft prints the same way, from the same payload the form sends.
    const draft = await draftPdfText({
      kind: 'service',
      quote_date: QUOTE_DATE,
      customer_name: 'Maple Ridge Contracting',
      items: [
        { service_id: wallWashing.id, quantity: 2, note: 'Front wall, two storeys' },
        { service_id: rackInstall.id, quantity: 1 },
      ],
    });
    expect(draft).toContain('DRAFT');
    expect(draft).toContain('Wall Washing Print');
    // The draft prints the same Price per Unit under the Service's name (ADR-0028).
    expect(draft).toContain('($250.00/ea)');
    expect(draft).toContain('($1,250.00/ea)');
    expect(draft).toContain('$500.00');
    expect(totalsPrinted(draft)).toEqual(['GRAND TOTAL:$1,750.00']);
  });

  it('prints a Service Quote as an Empty invoice', async () => {
    const wallWashing = await eachService('Wall Washing Scope', 25_000);
    // A scope sent before the money is settled: the document keeps the columns and the table,
    // and an Empty invoice prints no quantity, note or billing figure.
    const draft = await draftPdfText({
      kind: 'service',
      quote_date: QUOTE_DATE,
      empty_invoice: true,
      items: [{ service_id: wallWashing.id, quantity: 1 }],
    });

    expect(draft).toContain('Wall Washing Scope');
    expect(draft).not.toContain('$250.00');
    expect(draft).toContain('GRAND TOTAL:');
    expect(draft).not.toMatch(/GRAND TOTAL:\$/);
    // The title stands alone: no DRAFT is printed under it.
    expect(draft).not.toContain('DRAFT');
  });

  it('lists the goods a Service carries beneath it, bills the ones in the price, and prints them', async () => {
    const charcoal = await createColor('Charcoal Slate', '#36414C');
    const brackets = await saveProduct({
      name: 'Bracket Kit',
      unit: 'qty',
      isComponent: true,
      materials: [{ name: 'Steel', price_per_lf_cents: 1_200 }],
    });
    const fascia = await saveProduct({
      name: 'Fascia Board',
      unit: 'lf',
      components: [brackets.id],
      materials: [{ name: 'Aluminum', price_per_lf_cents: 500 }],
    });
    // The work: an All-inclusive job whose amount already covers the goods, and a crew paid for
    // its time alone, whose goods are outside it.
    const wallWashing = await eachService('Wall Washing Goods', 25_000);
    const crew = await saveService({
      name: 'Crew Time Goods',
      type: 'labor',
      unit: 'wh',
      charges: JSON.stringify([{ ceiling_qty: 3, price_cents: 20_000 }]),
    });

    const good = (inTotal: boolean, quantity: number, components: unknown[] = []) => ({
      product_id: fascia.id,
      material_type: 'Aluminum',
      size_id: null,
      color_id: charcoal.id,
      quantity,
      in_total: inTotal,
      components,
    });

    // 12 lf of fascia at $5.00 the foot is $60.00, and 6 brackets at $12.00 each is $72.00: both
    // worked out by hand from the catalog this test built.
    const bracketRun = (inTotal: boolean) => [
      { product_id: brackets.id, material_type: 'Steel', size_id: null, color_id: charcoal.id, quantity: 6, in_total: inTotal },
    ];
    const issued = await issueServiceQuote({
      customer_name: 'Maple Ridge Contracting',
      items: [
        {
          service_id: wallWashing.id,
          quantity: 1,
          // Inside an All-inclusive amount: the goods and their parts are carried, not charged.
          products: [good(false, 12, bracketRun(false))],
        },
        {
          service_id: crew.id,
          ceiling_qty: 3,
          quantity: 2,
          // Outside a Labor amount: the goods and their parts are charged beside it.
          products: [good(true, 12, bracketRun(true))],
        },
      ],
    });
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);

    // $250.00 of washing, with the fascia inside that amount and so not charged again; then two
    // workers on the 3 wh job at $200.00 each, with the $60.00 of fascia and the $72.00 of
    // brackets outside it: $250.00 + $400.00 + $60.00 + $72.00 = $782.00.
    expect(issued.body.quote.total_cents).toBe(78_200);

    const items = issued.body.items as IssuedItemRow[];
    const washing = items.find((row) => row.product_name === 'Wall Washing Goods')!;
    const crewLine = items.find((row) => row.product_name === 'Crew Time Goods')!;
    const washingFascia = items.find(
      (row) => row.parent_item_id === washing.id && row.product_name === 'Fascia Board'
    )!;
    const crewFascia = items.find(
      (row) => row.parent_item_id === crewLine.id && row.product_name === 'Fascia Board'
    )!;
    const partOfWashingFascia = items.find((row) => row.parent_item_id === washingFascia.id)!;

    // A good is a Product's row written under the Service that uses it, at the figures the
    // catalog held when it was quoted.
    expect(washingFascia).toMatchObject({
      kind: 'product',
      source_product_id: fascia.id,
      material_type: 'Aluminum',
      color_name: 'Charcoal Slate',
      unit: 'lf',
      quantity: 12,
      in_total: 0,
      line_total_cents: 6_000,
    });
    expect(crewFascia).toMatchObject({ parent_item_id: crewLine.id, in_total: 1, line_total_cents: 6_000 });
    // And its own Component beneath it, one level further down — carried inside the washing,
    // charged beneath the crew, since a part follows the good it comes with.
    expect(partOfWashingFascia).toMatchObject({
      product_name: 'Bracket Kit',
      unit: 'qty',
      quantity: 6,
      in_total: 0,
      line_total_cents: 7_200,
    });

    // The invoice prints the goods as a block beneath the Service, a level smaller each step,
    // and says `incl.` where a row came inside the amount above it.
    const printed = await quotePdfText(issued.body.quote.id);
    expect(printed).toContain('Fascia Board');
    expect(printed).toContain('Bracket Kit');
    expect(printed).toContain('incl.');
    expect(printed).toContain('$60.00');
    expect(totalsPrinted(printed)).toEqual(['GRAND TOTAL:$782.00']);

    // The totals bar above the Grand Total counts the Services and the goods beneath them, then
    // the goods and their Components beside the Each the work was done in: 12 lf + 12 lf of
    // fascia and 6 pcs + 6 pcs of brackets, read from the archive the route just wrote. A crew's
    // 2 wh is a composition of the work and no amount of it, so the bar never names one (ADR-0022).
    expect(printed).toContain('2 service(s)  ·  4 item(s)  ·  24 lf · 12 pcs · 1 ea');

    // The draft prints the same block, from the same payload the form sends.
    const draft = await draftPdfText({
      kind: 'service',
      quote_date: QUOTE_DATE,
      customer_name: 'Maple Ridge Contracting',
      items: [
        {
          service_id: crew.id,
          ceiling_qty: 3,
          quantity: 2,
          products: [good(true, 12, bracketRun(true))],
        },
      ],
    });
    expect(draft).toContain('Fascia Board');
    expect(draft).toContain('Bracket Kit');
    expect(draft).toContain('$60.00');
    expect(totalsPrinted(draft)).toEqual(['GRAND TOTAL:$532.00']);
    // The draft bar reads the same way from the same form: the crew lends it no measure, and the
    // good and its Component keep their own.
    expect(draft).toContain('1 service(s)  ·  2 item(s)  ·  12 lf · 6 pcs');
  });

  it('refuses a good the catalog cannot sell, and a part charged beneath a good that is not', async () => {
    const charcoal = await createColor('Budget Bronze', '#8C6A4A');
    const preview = await saveProduct({
      name: 'Unfinished Panel',
      unit: 'lf',
      saveAsPreview: true,
    });
    const cap = await saveProduct({
      name: 'End Cap',
      unit: 'qty',
      isComponent: true,
      materials: [{ name: 'Steel', price_per_lf_cents: 300 }],
    });
    const gutter = await saveProduct({
      name: 'Gutter Run',
      unit: 'lf',
      components: [cap.id],
      materials: [{ name: 'Aluminum', price_per_lf_cents: 400 }],
    });
    const wallWashing = await eachService('Wall Washing Refusals', 25_000);

    // A Preview has no Material Types to price it from, so it is refused in the words a product
    // line is refused in (ADR-0013).
    const previewed = await issueServiceQuote({
      items: [
        {
          service_id: wallWashing.id,
          quantity: 1,
          products: [
            {
              product_id: preview.id,
              material_type: 'Aluminum',
              size_id: null,
              color_id: charcoal.id,
              quantity: 1,
              in_total: false,
            },
          ],
        },
      ],
    });
    expect(previewed.status).toBe(400);
    expect(previewed.body.error).toContain('Unfinished Panel');

    // A part cannot be charged beneath a good that is not: one cost sits inside one amount.
    const doubleBilled = await issueServiceQuote({
      items: [
        {
          service_id: wallWashing.id,
          quantity: 1,
          products: [
            {
              product_id: gutter.id,
              material_type: 'Aluminum',
              size_id: null,
              color_id: charcoal.id,
              quantity: 10,
              in_total: false,
              components: [
                {
                  product_id: cap.id,
                  material_type: 'Steel',
                  size_id: null,
                  color_id: charcoal.id,
                  quantity: 4,
                  in_total: true,
                },
              ],
            },
          ],
        },
      ],
    });
    expect(doubleBilled.status).toBe(400);
    expect(doubleBilled.body.error).toContain('Include in Price');

    // And a part carries no note beneath a Service either: the row it prints is the part and
    // nothing else, exactly as on a product line.
    const notedPart = await issueServiceQuote({
      items: [
        {
          service_id: wallWashing.id,
          quantity: 1,
          products: [
            {
              product_id: gutter.id,
              material_type: 'Aluminum',
              size_id: null,
              color_id: charcoal.id,
              quantity: 10,
              in_total: true,
              components: [
                {
                  product_id: cap.id,
                  material_type: 'Steel',
                  size_id: null,
                  color_id: charcoal.id,
                  quantity: 4,
                  in_total: false,
                  note: 'Fitted by the crew',
                },
              ],
            },
          ],
        },
      ],
    });
    expect(notedPart.status).toBe(400);
    expect(notedPart.body.error).toBe(
      'Component "End Cap" cannot carry a note: a Component\'s Line is the part and nothing else.'
    );

    // A part the good's own Product does not declare is refused exactly as it is on a product
    // line, since a good obeys every rule a product line obeys.
    const undeclared = await issueServiceQuote({
      items: [
        {
          service_id: wallWashing.id,
          quantity: 1,
          products: [
            {
              product_id: gutter.id,
              material_type: 'Aluminum',
              size_id: null,
              color_id: charcoal.id,
              quantity: 10,
              in_total: true,
              components: [
                {
                  product_id: preview.id,
                  material_type: 'Aluminum',
                  size_id: null,
                  color_id: charcoal.id,
                  quantity: 1,
                  in_total: false,
                },
              ],
            },
          ],
        },
      ],
    });
    expect(undeclared.status).toBe(400);
    expect(undeclared.body.error).toContain('does not declare');
  });

  it('refuses a Service Quote whose rows, nested ones included, outrun the document', async () => {
    const charcoal = await createColor('Counted Cap', '#B8C2CC');
    const cap = await saveProduct({
      name: 'Counted Cap',
      unit: 'qty',
      isComponent: true,
      materials: [{ name: 'Steel', price_per_lf_cents: 300 }],
    });
    const runner = await saveProduct({
      name: 'Counted Runner',
      unit: 'lf',
      components: [cap.id],
      materials: [{ name: 'Aluminum', price_per_lf_cents: 400 }],
    });
    const longJob = await saveService({
      name: 'Long Job',
      type: 'labor',
      unit: 'wh',
      charges: JSON.stringify([{ ceiling_qty: 3, price_cents: 20_000 }]),
    });

    // 70 services, each with a good and a part of its own: 210 rows, past the 200 a document
    // may hold, even though the payload's own list is only 70 long (ADR-0021).
    const items = Array.from({ length: 70 }, () => ({
      service_id: longJob.id,
      ceiling_qty: 3,
      quantity: 1,
      products: [
        {
          product_id: runner.id,
          material_type: 'Aluminum',
          size_id: null,
          color_id: charcoal.id,
          quantity: 1,
          in_total: false,
          components: [
            {
              product_id: cap.id,
              material_type: 'Steel',
              size_id: null,
              color_id: charcoal.id,
              quantity: 1,
              in_total: false,
            },
          ],
        },
      ],
    }));

    const refused = await issueServiceQuote({ items });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toContain('200');
  });

  /** Saves an edit to a Service through the endpoint the Services panel puts. */
  async function editService(fields: Record<string, string>, id: number): Promise<ServiceRow> {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    const res = await api(`/services/${id}`, { method: 'PUT', form, cookie: adminCookie });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as ServiceRow;
  }

  /**
   * A copied Service draft as the quote form submits it: each good beneath a Service is a Product
   * Line's own row — read by the same flattening a Product Quote's rows are — with the one thing
   * a Line of its own never states, where its cost sits (GLOSSARY: Include in Price).
   */
  function serviceDraftItemsFromCopy(items: any[]): Record<string, unknown>[] {
    return items.map((item) => ({
      service_id: item.service_id,
      ceiling_qty: item.ceiling_qty,
      quantity: item.quantity,
      note: item.note,
      products: draftItemsFromCopy(item.products).map((good, index) => ({
        ...good,
        in_total: item.products[index].in_total,
      })),
    }));
  }

  it('copies a Service Quote as a Service Quote, re-priced from the catalog as it stands', async () => {
    const charcoal = await createColor('Copy Charcoal', '#36414C');
    const brackets = await saveProduct({
      name: 'Copy Brackets',
      unit: 'qty',
      isComponent: true,
      materials: [{ name: 'Steel', price_per_lf_cents: 1_200 }],
    });
    const fascia = await saveProduct({
      name: 'Copy Fascia',
      unit: 'lf',
      components: [brackets.id],
      materials: [{ name: 'Aluminum', price_per_lf_cents: 500 }],
    });
    const washing = await eachService('Copy Wall Washing', 25_000);
    const crew = await saveService({
      name: 'Copy Crew Time',
      type: 'labor',
      unit: 'wh',
      charges: JSON.stringify([
        { ceiling_qty: 3, price_cents: 20_000 },
        { ceiling_qty: 4, price_cents: 34_000 },
      ]),
    });

    const issued = await issueServiceQuote({
      customer_name: 'Maple Ridge Contracting',
      items: [
        { service_id: washing.id, quantity: 2, note: 'Front wall, two storeys' },
        {
          service_id: crew.id,
          ceiling_qty: 4,
          quantity: 2,
          products: [
            {
              product_id: fascia.id,
              material_type: 'Aluminum',
              size_id: null,
              color_id: charcoal.id,
              quantity: 12,
              in_total: true,
              components: [
                {
                  product_id: brackets.id,
                  material_type: 'Steel',
                  size_id: null,
                  color_id: charcoal.id,
                  quantity: 6,
                  in_total: true,
                },
              ],
            },
          ],
        },
      ],
    });
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    // 2 × $250.00 of washing, 2 workers × $340.00, 12 lf of fascia at $5.00 and 6 brackets at
    // $12.00: $1,312.00 by hand.
    expect(issued.body.quote.total_cents).toBe(131_200);

    // The catalog moves after the invoice went out: the work is dearer, and the fascia has
    // stopped declaring the brackets it used to come with.
    await editService({ name: 'Copy Wall Washing', type: 'inclusive', unit: 'ea', price_cents: '26500' }, washing.id);
    await editService(
      {
        name: 'Copy Crew Time',
        type: 'labor',
        unit: 'wh',
        charges: JSON.stringify([
          { ceiling_qty: 3, price_cents: 20_000 },
          { ceiling_qty: 4, price_cents: 45_000 },
        ]),
      },
      crew.id
    );
    await saveProduct(
      {
        name: 'Copy Fascia',
        unit: 'lf',
        components: [],
        materials: [{ name: 'Aluminum', price_per_lf_cents: 500 }],
      },
      fascia.id
    );

    const copy = await api(`/quotes/${issued.body.quote.id}/copy`, {
      method: 'POST',
      cookie: adminCookie,
    });
    expect(copy.status, JSON.stringify(copy.body)).toBe(200);
    // The copy is the same kind as the quote it came from, and names the quote it came from.
    expect(copy.body.kind).toBe('service');
    expect(copy.body.source_quote_number).toBe(issued.body.quote.quote_number);
    expect(copy.body.customer_name).toBe('Maple Ridge Contracting');
    expect(copy.body.items).toHaveLength(2);

    const [washingCopy, crewCopy] = copy.body.items;
    expect(washingCopy).toMatchObject({
      kind: 'service',
      service_id: washing.id,
      ceiling_qty: null,
      quantity: 2,
      note: 'Front wall, two storeys',
      serviceIssue: null,
      chargeIssue: null,
    });
    // Nothing of the invoice's money travels: the ceiling the catalog still holds lends today's
    // amount, which the row reads when it is priced again (ADR-0003, ADR-0022).
    expect(crewCopy).toMatchObject({
      kind: 'service',
      service_id: crew.id,
      ceiling_qty: 4,
      quantity: 2,
      serviceIssue: null,
      chargeIssue: null,
    });
    expect(crewCopy.carriedAmountCents).toBeNull();

    // The goods travel beneath the Line at the choices they were sold at, and the part the
    // fascia has stopped declaring is left out and named.
    const [goodCopy] = crewCopy.products;
    expect(goodCopy).toMatchObject({
      product_id: fascia.id,
      material_type: 'Aluminum',
      quantity: 12,
      in_total: true,
      productIssue: null,
    });
    expect(goodCopy.components).toEqual([]);
    expect(copy.body.dropped_components).toEqual(['Copy Brackets']);

    // Re-issued as the copy handed it back, the draft bills today's catalog: 2 × $265.00 of
    // washing, 2 workers × $450.00, and 12 lf of fascia at $5.00 — $1,490.00 by hand.
    const reissued = await issueServiceQuote({
      customer_name: copy.body.customer_name,
      items: serviceDraftItemsFromCopy(copy.body.items),
    });
    expect(reissued.status, JSON.stringify(reissued.body)).toBe(201);
    expect(reissued.body.quote.total_cents).toBe(149_000);
    const [rewashed, recrewed] = reissued.body.items as IssuedItemRow[];
    expect(rewashed).toMatchObject({ service_price_cents: 26_500, quantity: 2, line_total_cents: 53_000 });
    expect(recrewed).toMatchObject({
      service_ceiling_qty: 4,
      service_range: '3 – 4 wh',
      // The amount re-read from today's schedule, not the $340.00 the invoice was issued at.
      service_price_cents: 45_000,
      quantity: 2,
      line_total_cents: 90_000,
    });
  });

  it('keeps the Charge the catalog has dropped, the amount and all, and flags it', async () => {
    const crew = await saveService({
      name: 'Dropped Crew Time',
      type: 'labor',
      unit: 'wh',
      charges: JSON.stringify([{ ceiling_qty: 3, price_cents: 20_000 }]),
    });
    const issued = await issueServiceQuote({
      items: [{ service_id: crew.id, ceiling_qty: 3, quantity: 1 }],
    });
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);

    // The schedule is rewritten: the range the customer bought is no longer offered.
    await editService(
      {
        name: 'Dropped Crew Time',
        type: 'labor',
        unit: 'wh',
        charges: JSON.stringify([{ ceiling_qty: 6, price_cents: 50_000 }]),
      },
      crew.id
    );

    const copy = await api(`/quotes/${issued.body.quote.id}/copy`, {
      method: 'POST',
      cookie: adminCookie,
    });
    expect(copy.status, JSON.stringify(copy.body)).toBe(200);
    const [line] = copy.body.items;
    // The row does not vanish and does not slide to another range's amount: it keeps the $200.00
    // the quote carries, the words it was sold at, and says the catalog has dropped the Charge.
    expect(line).toMatchObject({
      kind: 'service',
      service_id: crew.id,
      ceiling_qty: 3,
      quantity: 1,
      serviceIssue: null,
      chargeIssue: 'dropped',
      carriedAmountCents: 20_000,
      carriedRange: 'Up to 3 wh',
    });

    // As it stands the draft cannot be issued: the catalog backs no Charge ending at 3 wh.
    const refused = await issueServiceQuote({ items: serviceDraftItemsFromCopy(copy.body.items) });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe('Service "Dropped Crew Time" has no charge ending at 3 wh.');

    // Re-picked at the ceiling the catalog now states, the copy issues: $500.00 for the job.
    const corrected = await issueServiceQuote({
      items: serviceDraftItemsFromCopy(copy.body.items).map((item) => ({ ...item, ceiling_qty: 6 })),
    });
    expect(corrected.status, JSON.stringify(corrected.body)).toBe(201);
    expect(corrected.body.quote.total_cents).toBe(50_000);
    expect(corrected.body.items[0]).toMatchObject({
      service_range: 'Up to 6 wh',
      service_price_cents: 50_000,
    });
  });

  it('drops the range of a Service that changed how it charges, keeping its name', async () => {
    const sealing = await saveService({
      name: 'Copy Weather Sealing',
      type: 'labor',
      unit: 'wh',
      charges: JSON.stringify([{ ceiling_qty: 2, price_cents: 15_000 }]),
    });
    const issued = await issueServiceQuote({
      items: [{ service_id: sealing.id, ceiling_qty: 2, quantity: 1 }],
    });
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);

    // The work is sold by the each now, at a Price of its own: 2 hours is not 2 of anything.
    await editService(
      { name: 'Copy Weather Sealing', type: 'inclusive', unit: 'ea', price_cents: '19000' },
      sealing.id
    );

    const copy = await api(`/quotes/${issued.body.quote.id}/copy`, {
      method: 'POST',
      cookie: adminCookie,
    });
    expect(copy.status, JSON.stringify(copy.body)).toBe(200);
    const [line] = copy.body.items;
    expect(line).toMatchObject({
      kind: 'service',
      // The Service is still named: the work is the same, only what it charges by has changed.
      service_id: sealing.id,
      // The range is dropped rather than carried, since a ceiling of 2 hours prices no measure.
      ceiling_qty: null,
      chargeIssue: 'unit-changed',
      carriedAmountCents: null,
      carriedRange: null,
      quantity: 1,
      fallbackServiceName: 'Copy Weather Sealing',
    });

    // Issued as it stands, the copy bills the work in the measure it is sold in today.
    const corrected = await issueServiceQuote({ items: serviceDraftItemsFromCopy(copy.body.items) });
    expect(corrected.status, JSON.stringify(corrected.body)).toBe(201);
    expect(corrected.body.quote.total_cents).toBe(19_000);
    expect(corrected.body.items[0]).toMatchObject({ unit: 'ea', quantity: 1, service_range: null });
  });

  it('flags a Service the catalog has lost or withdrawn, and carries the name it was sold under', async () => {
    const gone = await eachService('Copy Vanished Work', 5_000);
    const withheld = await eachService('Copy Withheld Work', 8_000);
    const issued = await issueServiceQuote({
      items: [
        { service_id: gone.id, quantity: 1 },
        { service_id: withheld.id, quantity: 3, note: 'Three visits' },
      ],
    });
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);

    const deleted = await api(`/services/${gone.id}`, { method: 'DELETE', cookie: adminCookie });
    expect(deleted.status).toBe(200);
    const hidden = await api(`/services/${withheld.id}/availability`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { is_available: false },
    });
    expect(hidden.status).toBe(200);

    const copy = await api(`/quotes/${issued.body.quote.id}/copy`, {
      method: 'POST',
      cookie: adminCookie,
    });
    expect(copy.status, JSON.stringify(copy.body)).toBe(200);
    const [vanished, withdrawn] = copy.body.items;
    // Gone from the catalog entirely: the row is unlinked and names what it was sold as, so the
    // seller knows which work to replace it with.
    expect(vanished).toMatchObject({
      kind: 'service',
      service_id: null,
      serviceIssue: 'deleted',
      fallbackServiceName: 'Copy Vanished Work',
      quantity: 1,
    });
    // Withdrawn but still there: the row keeps its link and its count, and says why it cannot
    // be quoted as it stands.
    expect(withdrawn).toMatchObject({
      kind: 'service',
      service_id: withheld.id,
      serviceIssue: 'unavailable',
      fallbackServiceName: 'Copy Withheld Work',
      quantity: 3,
      note: 'Three visits',
    });
  });
});
