// One journey through the whole pricing story, driven through the real API.
//
// The unit tests each answer one rule; this file answers the question a seller actually asks:
// "does this quote add up?" It boots the auth, catalog and quote routers on an ephemeral port
// against a throwaway data directory — the same way `quoteRoutes.test.ts` does — then builds a
// catalog, issues quotes from it, reads them back, prints them, changes the catalog underneath
// them and copies them, checking the money at every step against the prices the catalog states.
//
// Every figure below is worked out by hand from the catalog, not read from the code, so a
// change that makes the app disagree with the arithmetic fails here rather than agreeing with
// itself. All amounts are cents.

import express from 'express';
import fs from 'fs';
import type { Server } from 'http';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lineTotalCents } from '../../shared/lineTotal.ts';

// The data directory is read from the env at module load, so point it at a throwaway dir
// before importing anything that touches the database.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adelco-pricing-journey-'));
process.env.ADELCO_DATA_DIR = dataDir;

const { createAuthRouter } = await import('./authRoutes.ts');
const { createCatalogRouter } = await import('./catalogRoutes.ts');
const { createQuoteRouter } = await import('./quoteRoutes.ts');
const { ensureInitialAdminUser } = await import('../auth.ts');
const { closeDb, getDb } = await import('../db.ts');
const { printedText } = await import('../testPdfText.ts');

/** The date every quote in this journey is issued on, so the numbers do not move with the clock. */
const QUOTE_DATE = '2026-03-15';

let server: Server;
let baseUrl: string;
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
  ensureInitialAdminUser();
  // The seeded admin is locked until it changes its password; clear the flag directly.
  getDb().prepare('UPDATE users SET must_change_password = 0 WHERE username = ?').run('admin');

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/api', createAuthRouter());
  app.use('/api', createCatalogRouter());
  app.use('/api', createQuoteRouter());

  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no address');
  baseUrl = `http://127.0.0.1:${address.port}`;

  adminCookie = await login('admin', 'admin');
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  closeDb();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function api(
  apiPath: string,
  init: { method?: string; body?: unknown; form?: FormData; cookie?: string } = {}
): Promise<{ status: number; body: any; cookie?: string }> {
  const headers: Record<string, string> = {};
  if (init.cookie) headers['Cookie'] = init.cookie;
  let body: BodyInit | undefined;
  if (init.form) {
    body = init.form;
  } else if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(init.body);
  }
  const res = await fetch(`${baseUrl}/api${apiPath}`, {
    method: init.method ?? 'GET',
    headers,
    body,
  });
  const setCookie = res.headers.get('set-cookie');
  return {
    status: res.status,
    body: await res.json().catch(() => null),
    cookie: setCookie ? setCookie.split(';')[0] : undefined,
  };
}

async function apiBuffer(
  apiPath: string,
  cookie: string
): Promise<{ status: number; contentType: string | null; buf: Buffer }> {
  const res = await fetch(`${baseUrl}/api${apiPath}`, { headers: { Cookie: cookie } });
  return {
    status: res.status,
    contentType: res.headers.get('content-type'),
    buf: Buffer.from(await res.arrayBuffer()),
  };
}

async function login(username: string, password: string): Promise<string> {
  const res = await api('/auth/login', { method: 'POST', body: { username, password } });
  expect(res.status).toBe(200);
  expect(res.cookie).toBeTruthy();
  return res.cookie!;
}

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
    body: { quote_date: QUOTE_DATE, ...body },
  });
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
    body: JSON.stringify(body),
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
    expect(plainQuote.quote.quote_number).toMatch(/^2026-\d{4}$/);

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
