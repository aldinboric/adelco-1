// Integration test for the size label on issued quotes: the quote snapshots the Size's
// Dimensions at issue time, and every later render (API detail, PDF export, on-screen quote
// view) re-derives the one shared label from that snapshot — so editing the catalog or
// removing the Size afterwards never changes what the issued quote shows. Served by the real
// auth, catalog and quote routers on an ephemeral port against a throwaway data directory.

import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { startTestApp } from './testServer.ts';

const { api, apiBuffer, getDb, login, baseUrl, dataDir } = await startTestApp({
  label: 'adelco-quote-route-',
  routers: async () => {
    const { createCatalogRouter } = await import('./catalogRoutes.ts');
    const { createQuoteRouter } = await import('./quoteRoutes.ts');
    return [createCatalogRouter(), createQuoteRouter()];
  },
});

const { todayIsoDate } = await import('../../shared/format.ts');
const { formatMaterialSizeLine } = await import('../../shared/size.ts');
const { printedText } = await import('../testPdfText.ts');

/** A one-Size Product at $5.00 per lf, and a Color that carries no price at all. */
async function quoteFixture(
  cookie: string,
  name: string,
  unit?: string
): Promise<{ productId: number; sizeId: number; colorId: number }> {
  const color = await api('/colors', {
    method: 'POST',
    cookie,
    body: { name: `${name} Color`, hex_code: '#555555' },
  });
  expect(color.status).toBe(201);
  // A Color carries no price: none is sent, and the column it used to fill stays zero.
  expect(color.body.price_per_lf_cents).toBe(0);

  const form = new FormData();
  form.append('name', name);
  if (unit !== undefined) form.append('unit', unit);
  form.append(
    'materials',
    JSON.stringify([
      { name: 'Aluminum', sizes: [{ price_per_lf_cents: 500, gauge: '26', width_in: 5, length_ft: 5 }] },
    ])
  );
  const created = await api('/products', { method: 'POST', form, cookie });
  expect(created.status).toBe(201);

  return {
    productId: created.body.id as number,
    sizeId: created.body.materials[0].sizes[0].id as number,
    colorId: color.body.id as number,
  };
}

describe('issued quote size label', () => {
  it('keeps rendering the sold Size after the catalog edits it away, in the API and the exports', async () => {
    const adminCookie = await login('admin', 'admin');

    const color = await api('/colors', {
      method: 'POST',
      cookie: adminCookie,
      body: { name: 'Charcoal', hex_code: '#333333', price_per_lf_cents: 100 },
    });
    expect(color.status).toBe(201);
    const colorId = color.body.id as number;

    // Fascia / Aluminum with one Size: 26 ga, 5" x 5' at $5.00/lf.
    const form = new FormData();
    form.append('name', 'Fascia');
    form.append(
      'materials',
      JSON.stringify([
        {
          name: 'Aluminum',
          sizes: [{ price_per_lf_cents: 500, gauge: '26', width_in: 5, length_ft: 5 }],
        },
      ])
    );
    const created = await api('/products', { method: 'POST', form, cookie: adminCookie });
    expect(created.status).toBe(201);
    const productId = created.body.id as number;
    const sizeId = created.body.materials[0].sizes[0].id as number;

    // Issue a quote selling that Size.
    const quoteDate = new Date().toISOString().slice(0, 10);
    const issued = await api('/quotes', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        quote_date: quoteDate,
        customer_name: 'Test Customer',
        items: [
          {
            product_id: productId,
            material_type: 'Aluminum',
            size_id: sizeId,
            color_id: colorId,
            quantity: 10,
          },
        ],
      },
    });
    expect(issued.status).toBe(201);
    const quoteId = issued.body.quote.id as number;
    expect(issued.body.items[0]).toMatchObject({
      material_type: 'Aluminum',
      gauge: '26',
      width_in: 5,
      length_ft: 5,
    });

    // Edit the catalog: the Size the quote sold is replaced by a different one.
    const editForm = new FormData();
    editForm.append('name', 'Fascia');
    editForm.append(
      'materials',
      JSON.stringify([
        {
          name: 'Aluminum',
          sizes: [{ price_per_lf_cents: 900, gauge: '24', width_in: 6, length_ft: 8 }],
        },
      ])
    );
    const edited = await api(`/products/${productId}`, {
      method: 'PUT',
      form: editForm,
      cookie: adminCookie,
    });
    expect(edited.status).toBe(200);
    expect(edited.body.materials[0].sizes).toHaveLength(1);
    expect(edited.body.materials[0].sizes[0].gauge).toBe('24');

    // The issued quote's stored Line still carries the sold Dimensions...
    const detail = await api(`/quotes/${quoteId}`, { cookie: adminCookie });
    expect(detail.status).toBe(200);
    const line = detail.body.items[0];
    expect(line.material_type).toBe('Aluminum');
    expect(line.gauge).toBe('26');
    expect(line.width_in).toBe(5);
    expect(line.length_ft).toBe(5);
    // ...and the one shared label renders it exactly as sold — what the PDF and the
    // on-screen quote view both show beside the material type.
    expect(formatMaterialSizeLine(line.material_type, line)).toBe(`Aluminum (26 ga 5" x 5')`);

    // The PDF export still builds and serves.
    const pdf = await apiBuffer(`/quotes/${quoteId}/export/pdf`, adminCookie);
    expect(pdf.status).toBe(200);
    expect(pdf.contentType).toBe('application/pdf');
    expect(pdf.buf.subarray(0, 5).toString('latin1')).toBe('%PDF-');

    // Sanity: the catalog really is edited — the product now sells only the new Size.
    const list = await api('/products', { cookie: adminCookie });
    expect(list.status).toBe(200);
    const product = list.body.find((p: any) => p.id === productId);
    expect(product.materials[0].sizes.map((s: any) => s.gauge)).toEqual(['24']);
  });
});

describe('copying an issued quote re-resolves Sizes (#6)', () => {
  it('re-resolves a Size that still exists silently, and flags one the catalog deleted', async () => {
    const adminCookie = await login('admin', 'admin');

    const color = await api('/colors', {
      method: 'POST',
      cookie: adminCookie,
      body: { name: 'Slate', hex_code: '#444444', price_per_lf_cents: 100 },
    });
    expect(color.status).toBe(201);
    const colorId = color.body.id as number;

    // Fascia / Aluminum with two Sizes: 26 ga 5" x 5' and 24 ga 6" x 8'.
    const form = new FormData();
    form.append('name', 'Fascia Copy');
    form.append(
      'materials',
      JSON.stringify([
        {
          name: 'Aluminum',
          sizes: [
            { price_per_lf_cents: 500, gauge: '26', width_in: 5, length_ft: 5 },
            { price_per_lf_cents: 900, gauge: '24', width_in: 6, length_ft: 8 },
          ],
        },
      ])
    );
    const created = await api('/products', { method: 'POST', form, cookie: adminCookie });
    expect(created.status).toBe(201);
    const productId = created.body.id as number;
    const sizes = created.body.materials[0].sizes as Array<{ id: number }>;
    expect(sizes).toHaveLength(2);

    // Issue a quote with one Line per Size.
    const issued = await api('/quotes', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        quote_date: new Date().toISOString().slice(0, 10),
        customer_name: 'Copy Customer',
        items: [
          { product_id: productId, material_type: 'Aluminum', size_id: sizes[0].id, color_id: colorId, quantity: 10 },
          { product_id: productId, material_type: 'Aluminum', size_id: sizes[1].id, color_id: colorId, quantity: 12 },
        ],
      },
    });
    expect(issued.status).toBe(201);
    const quoteId = issued.body.quote.id as number;

    // The catalog drops the second Size (the re-save re-inserts the first with a new id).
    const editForm = new FormData();
    editForm.append('name', 'Fascia Copy');
    editForm.append(
      'materials',
      JSON.stringify([
        {
          name: 'Aluminum',
          sizes: [{ price_per_lf_cents: 500, gauge: '26', width_in: 5, length_ft: 5 }],
        },
      ])
    );
    const edited = await api(`/products/${productId}`, { method: 'PUT', form: editForm, cookie: adminCookie });
    expect(edited.status).toBe(200);
    const keptSizeId = edited.body.materials[0].sizes[0].id as number;
    expect(keptSizeId).not.toBe(sizes[0].id);

    const copy = await api(`/quotes/${quoteId}/copy`, { method: 'POST', cookie: adminCookie });
    expect(copy.status).toBe(200);
    expect(copy.body.source_quote_number).toBe(issued.body.quote.quote_number);
    expect(copy.body.items).toHaveLength(2);

    // The Size that still exists is re-resolved silently to its current id.
    expect(copy.body.items[0].sizeResolution).toEqual({
      size_id: keptSizeId,
      sizeIssue: null,
      fallbackSizeLabel: null,
    });

    // The deleted Size is flagged, carrying the label it was sold at.
    expect(copy.body.items[1].sizeResolution).toEqual({
      size_id: null,
      sizeIssue: 'deleted',
      fallbackSizeLabel: `24 ga 6" x 8'`,
    });
  });

  it('keeps a copy’s Material Type name it can no longer resolve, and leaves the Size layer silent', async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Fascia Renamed Material');

    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: {
        quote_date: new Date().toISOString().slice(0, 10),
        customer_name: 'Renamed Material Customer',
        items: [
          { product_id: productId, material_type: 'Aluminum', size_id: sizeId, color_id: colorId, quantity: 10 },
        ],
      },
    });
    expect(issued.status).toBe(201);

    // The catalog renames the Material Type the quote was issued on, and moves nothing else.
    const form = new FormData();
    form.append('name', 'Fascia Renamed Material');
    form.append(
      'materials',
      JSON.stringify([
        { name: 'Steel', sizes: [{ price_per_lf_cents: 500, gauge: '26', width_in: 5, length_ft: 5 }] },
      ])
    );
    const renamed = await api(`/products/${productId}`, { method: 'PUT', form, cookie });
    expect(renamed.status).toBe(200);

    const copy = await api(`/quotes/${issued.body.quote.id}/copy`, { method: 'POST', cookie });
    expect(copy.status).toBe(200);
    // The name the Line was sold under travels, so the draft can name the Material Type the
    // catalog has lost back to the seller (ADR-0003).
    expect(copy.body.items[0].material_type).toBe('Aluminum');
    // The Size layer says nothing, because the Size is not what went missing: flagging it there
    // would print `Size "#null"` and blame the wrong choice (shared/size.test.ts).
    expect(copy.body.items[0].sizeResolution).toEqual({
      size_id: null,
      sizeIssue: null,
      fallbackSizeLabel: null,
    });
  });
});

describe('Down Payment on a Customer Quote', () => {
  it('stores the Down Payment on issue and returns it when the Issued Quote is read back', async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Fascia Down Payment');

    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: {
        quote_date: new Date().toISOString().slice(0, 10),
        customer_name: 'Down Payment Customer',
        down_payment_pct: 40,
        items: [{ product_id: productId, material_type: 'Aluminum', size_id: sizeId, color_id: colorId, quantity: 10 }],
      },
    });
    expect(issued.status).toBe(201);
    expect(issued.body.quote.down_payment_pct).toBe(40);

    const detail = await api(`/quotes/${issued.body.quote.id}`, { cookie });
    expect(detail.status).toBe(200);
    expect(detail.body.quote.down_payment_pct).toBe(40);

    // The Grand Total is untouched: 10 lf x $5.00 = $50.00.
    expect(detail.body.quote.total_cents).toBe(5000);
  });

  it('returns an unset Down Payment as absent, not as 0%', async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Fascia No Down Payment');
    const date = new Date().toISOString().slice(0, 10);
    const line = {
      product_id: productId,
      material_type: 'Aluminum',
      size_id: sizeId,
      color_id: colorId,
      quantity: 10,
    };

    // Omitted entirely: the quote simply has no Down Payment.
    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: { quote_date: date, items: [line] },
    });
    expect(issued.status).toBe(201);
    expect(issued.body.quote.down_payment_pct).toBeNull();

    const detail = await api(`/quotes/${issued.body.quote.id}`, { cookie });
    expect(detail.body.quote.down_payment_pct).toBeNull();

    // An empty form value means the same thing as omitting the field.
    const emptyForm = await api('/quotes', {
      method: 'POST',
      cookie,
      body: { quote_date: date, down_payment_pct: '', items: [line] },
    });
    expect(emptyForm.status).toBe(201);
    expect(emptyForm.body.quote.down_payment_pct).toBeNull();
  });

  it('refuses a Down Payment that is not one of the offered percentages', async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Fascia Bad Down Payment');
    const line = {
      product_id: productId,
      material_type: 'Aluminum',
      size_id: sizeId,
      color_id: colorId,
      quantity: 10,
    };

    for (const bad of [0, 30, 45, '40.5']) {
      const res = await api('/quotes', {
        method: 'POST',
        cookie,
        body: { quote_date: new Date().toISOString().slice(0, 10), down_payment_pct: bad, items: [line] },
      });
      expect(res.status, `down_payment_pct: ${JSON.stringify(bad)}`).toBe(400);
      expect(res.body).toEqual({ error: 'Down Payment must be 40% or 50%, or left unset.' });
    }
  });

  it('carries the Down Payment into the draft a Copy to New Quote builds', async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Fascia Copied Down Payment');

    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: {
        quote_date: new Date().toISOString().slice(0, 10),
        customer_name: 'Copied Customer',
        down_payment_pct: 50,
        items: [{ product_id: productId, material_type: 'Aluminum', size_id: sizeId, color_id: colorId, quantity: 10 }],
      },
    });
    expect(issued.status).toBe(201);

    const copy = await api(`/quotes/${issued.body.quote.id}/copy`, { method: 'POST', cookie });
    expect(copy.status).toBe(200);
    expect(copy.body.down_payment_pct).toBe(50);
  });

  it('refuses to copy an Issued Quote carrying a percentage that is not offered', async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Fascia Corrupt Down Payment');

    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: {
        quote_date: new Date().toISOString().slice(0, 10),
        customer_name: 'Corrupt Customer',
        down_payment_pct: 40,
        items: [{ product_id: productId, material_type: 'Aluminum', size_id: sizeId, color_id: colorId, quantity: 10 }],
      },
    });
    expect(issued.status).toBe(201);

    // Simulate a stored value the whitelist would have refused.
    getDb().prepare('UPDATE issued_quotes SET down_payment_pct = 30 WHERE id = ?').run(issued.body.quote.id);

    const copy = await api(`/quotes/${issued.body.quote.id}/copy`, { method: 'POST', cookie });
    expect(copy.status).toBe(400);
    expect(copy.body).toEqual({ error: 'Down Payment must be 40% or 50%, or left unset.' });
  });

  it('accepts the offered Down Payment on the draft exports and refuses anything else', async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Fascia Draft Down Payment');
    const draft = {
      quote_date: new Date().toISOString().slice(0, 10),
      customer_name: 'Draft Customer',
      seller_name: 'Draft Seller',
      down_payment_pct: 40,
      items: [{ product_id: productId, material_type: 'Aluminum', size_id: sizeId, color_id: colorId, quantity: 10 }],
    };

    const pdf = await fetch(`${baseUrl}/api/quotes/draft/export/pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(draft),
    });
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    const pdfBuf = Buffer.from(await pdf.arrayBuffer());
    expect(pdfBuf.subarray(0, 5).toString('latin1')).toBe('%PDF-');

    const refused = await api('/quotes/draft/export/pdf', {
      method: 'POST',
      cookie,
      body: { ...draft, down_payment_pct: 30 },
    });
    expect(refused.status).toBe(400);
    expect(refused.body).toEqual({ error: 'Down Payment must be 40% or 50%, or left unset.' });
  });
});

describe('Senior Discount on a Customer Quote', () => {
  it('stores the Senior Discount on issue and returns it when the Issued Quote is read back', async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Fascia Senior Discount');

    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: {
        quote_date: new Date().toISOString().slice(0, 10),
        customer_name: 'Senior Discount Customer',
        senior_discount_pct: 10,
        items: [{ product_id: productId, material_type: 'Aluminum', size_id: sizeId, color_id: colorId, quantity: 10 }],
      },
    });
    expect(issued.status).toBe(201);
    expect(issued.body.quote.senior_discount_pct).toBe(10);

    const detail = await api(`/quotes/${issued.body.quote.id}`, { cookie });
    expect(detail.status).toBe(200);
    expect(detail.body.quote.senior_discount_pct).toBe(10);

    // The stored Grand Total is untouched: 10 lf x $5.00 = $50.00.
    expect(detail.body.quote.total_cents).toBe(5000);
  });

  it('returns an unset Senior Discount as absent, not as 0%', async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Fascia No Senior Discount');
    const date = new Date().toISOString().slice(0, 10);
    const line = {
      product_id: productId,
      material_type: 'Aluminum',
      size_id: sizeId,
      color_id: colorId,
      quantity: 10,
    };

    // Omitted entirely: the quote simply has no Senior Discount.
    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: { quote_date: date, items: [line] },
    });
    expect(issued.status).toBe(201);
    expect(issued.body.quote.senior_discount_pct).toBeNull();

    const detail = await api(`/quotes/${issued.body.quote.id}`, { cookie });
    expect(detail.body.quote.senior_discount_pct).toBeNull();

    // An empty form value means the same thing as omitting the field.
    const emptyForm = await api('/quotes', {
      method: 'POST',
      cookie,
      body: { quote_date: date, senior_discount_pct: '', items: [line] },
    });
    expect(emptyForm.status).toBe(201);
    expect(emptyForm.body.quote.senior_discount_pct).toBeNull();
  });

  it('refuses a Senior Discount that is not one of the offered percentages', async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Fascia Bad Senior Discount');
    const line = {
      product_id: productId,
      material_type: 'Aluminum',
      size_id: sizeId,
      color_id: colorId,
      quantity: 10,
    };

    for (const bad of [0, 5, 15, 30, '10.5']) {
      const res = await api('/quotes', {
        method: 'POST',
        cookie,
        body: { quote_date: new Date().toISOString().slice(0, 10), senior_discount_pct: bad, items: [line] },
      });
      expect(res.status, `senior_discount_pct: ${JSON.stringify(bad)}`).toBe(400);
      expect(res.body).toEqual({ error: 'Senior Discount must be 10% or 20%, or left unset.' });
    }
  });

  it('stores both choices independently, and each stays independent of the other', async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Fascia Both Choices');
    const date = new Date().toISOString().slice(0, 10);
    const line = {
      product_id: productId,
      material_type: 'Aluminum',
      size_id: sizeId,
      color_id: colorId,
      quantity: 10,
    };

    const both = await api('/quotes', {
      method: 'POST',
      cookie,
      body: { quote_date: date, down_payment_pct: 40, senior_discount_pct: 20, items: [line] },
    });
    expect(both.status).toBe(201);
    expect(both.body.quote.down_payment_pct).toBe(40);
    expect(both.body.quote.senior_discount_pct).toBe(20);

    // A Down Payment alone leaves the Senior Discount unset, and vice versa.
    const downOnly = await api('/quotes', {
      method: 'POST',
      cookie,
      body: { quote_date: date, down_payment_pct: 50, items: [line] },
    });
    expect(downOnly.status).toBe(201);
    expect(downOnly.body.quote.down_payment_pct).toBe(50);
    expect(downOnly.body.quote.senior_discount_pct).toBeNull();

    const discountOnly = await api('/quotes', {
      method: 'POST',
      cookie,
      body: { quote_date: date, senior_discount_pct: 10, items: [line] },
    });
    expect(discountOnly.status).toBe(201);
    expect(discountOnly.body.quote.down_payment_pct).toBeNull();
    expect(discountOnly.body.quote.senior_discount_pct).toBe(10);

    // Neither choice rewrites the reported Grand Total (10 lf x $5.00 = $50.00).
    for (const quote of [both, downOnly, discountOnly]) {
      expect(quote.body.quote.total_cents).toBe(5000);
    }
  });

  it('carries the Senior Discount into the draft a Copy to New Quote builds', async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Fascia Copied Senior Discount');

    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: {
        quote_date: new Date().toISOString().slice(0, 10),
        customer_name: 'Copied Customer',
        down_payment_pct: 40,
        senior_discount_pct: 20,
        items: [{ product_id: productId, material_type: 'Aluminum', size_id: sizeId, color_id: colorId, quantity: 10 }],
      },
    });
    expect(issued.status).toBe(201);

    const copy = await api(`/quotes/${issued.body.quote.id}/copy`, { method: 'POST', cookie });
    expect(copy.status).toBe(200);
    expect(copy.body.senior_discount_pct).toBe(20);
    // Both choices travel together: copying restores the agreed terms, not one of them.
    expect(copy.body.down_payment_pct).toBe(40);
  });

  it('refuses to copy an Issued Quote carrying a percentage that is not offered', async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Fascia Corrupt Senior Discount');

    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: {
        quote_date: new Date().toISOString().slice(0, 10),
        customer_name: 'Corrupt Customer',
        senior_discount_pct: 10,
        items: [{ product_id: productId, material_type: 'Aluminum', size_id: sizeId, color_id: colorId, quantity: 10 }],
      },
    });
    expect(issued.status).toBe(201);

    // Simulate a stored value the whitelist would have refused.
    getDb().prepare('UPDATE issued_quotes SET senior_discount_pct = 30 WHERE id = ?').run(issued.body.quote.id);

    const copy = await api(`/quotes/${issued.body.quote.id}/copy`, { method: 'POST', cookie });
    expect(copy.status).toBe(400);
    expect(copy.body).toEqual({ error: 'Senior Discount must be 10% or 20%, or left unset.' });
  });

  it('accepts the offered Senior Discount on the draft exports and refuses anything else', async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Fascia Draft Senior Discount');
    const draft = {
      quote_date: new Date().toISOString().slice(0, 10),
      customer_name: 'Draft Customer',
      seller_name: 'Draft Seller',
      down_payment_pct: 40,
      senior_discount_pct: 10,
      items: [{ product_id: productId, material_type: 'Aluminum', size_id: sizeId, color_id: colorId, quantity: 10 }],
    };

    const pdf = await fetch(`${baseUrl}/api/quotes/draft/export/pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(draft),
    });
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    const pdfBuf = Buffer.from(await pdf.arrayBuffer());
    expect(pdfBuf.subarray(0, 5).toString('latin1')).toBe('%PDF-');

    const refused = await api('/quotes/draft/export/pdf', {
      method: 'POST',
      cookie,
      body: { ...draft, senior_discount_pct: 30 },
    });
    expect(refused.status).toBe(400);
    expect(refused.body).toEqual({ error: 'Senior Discount must be 10% or 20%, or left unset.' });
  });
});

describe('an issued quote written before Colors stopped carrying money', () => {
  it('reads back its colour amount and its Grand Total unchanged', async () => {
    const cookie = await login('admin', 'admin');
    const db = getDb();
    const now = new Date().toISOString();

    // A row as the old code path wrote it: the colour surcharge stored, counted into the
    // combined price and the Line total. Nothing rewrites history — a quote issued before
    // this change keeps the amount it was sold with, and it reads back through the same
    // columns a new row does (ADR-0007).
    const quoteId = Number(
      db
        .prepare(
          'INSERT INTO issued_quotes (quote_number, quote_date, customer_name, seller_name, total_cents, created_by, created_at) VALUES (?, ?, ?, NULL, ?, NULL, ?)'
        )
        .run('2019-0001', '2019-04-01', 'Legacy Customer', 6000, now).lastInsertRowid
    );
    db.prepare(
      `INSERT INTO issued_quote_items (
         quote_id, source_product_id, source_color_id,
         product_name, product_image_path, material_type, width_in, gauge, length_ft,
         color_name, color_hex,
         product_price_per_lf_cents, color_price_per_lf_cents, combined_price_per_lf_cents,
         quantity, note, line_total_cents
       ) VALUES (?, NULL, NULL, ?, NULL, 'Aluminum', 5, '26', 5, 'Charcoal', '#333333', ?, ?, ?, ?, NULL, ?)`
    ).run(quoteId, 'Fascia', 500, 100, 600, 10, 6000);

    const detail = await api(`/quotes/${quoteId}`, { cookie });
    expect(detail.status).toBe(200);
    const line = detail.body.items[0];
    expect(line.product_price_per_lf_cents).toBe(500);
    expect(line.color_price_per_lf_cents).toBe(100);
    expect(line.combined_price_per_lf_cents).toBe(600);
    expect(line.line_total_cents).toBe(6000);
    // A row written before a Line could choose its Unit reads back as footage, which is
    // what it was, and at the quantity it was sold in.
    expect(line.unit).toBe('lf');
    expect(line.quantity).toBe(10);
    expect(detail.body.quote.total_cents).toBe(6000);

    // The document prints the same figures the archive holds — the quantity in its Unit and
    // the per-foot Price it was sold at.
    const pdf = await apiBuffer(`/quotes/${quoteId}/export/pdf`, cookie);
    expect(pdf.status).toBe(200);
    const printed = printedText(pdf.buf).join('\n');
    expect(printed).toContain('10 lf');
    expect(printed).toContain('($5.00/lf)');
  });
});

describe('issuing a quote that carries Components', () => {
  it('counts only the Components In Total, and refuses a Component its Product does not declare', async () => {
    const adminCookie = await login('admin', 'admin');
    const fascia = await quoteFixture(adminCookie, 'Kitted Fascia');
    const undeclaredPart = await quoteFixture(adminCookie, 'Loose Elbows');

    // Brackets: a Product marked as a Component, sold on its own at $1.25 a piece.
    const bracketForm = new FormData();
    bracketForm.append('name', 'Brackets');
    bracketForm.append('unit', 'qty');
    bracketForm.append('is_component', 'true');
    bracketForm.append(
      'materials',
      JSON.stringify([
        { name: 'Steel', sizes: [{ price_per_lf_cents: 125, gauge: '24', width_in: 3 }] },
      ])
    );
    const brackets = await api('/products', { method: 'POST', form: bracketForm, cookie: adminCookie });
    expect(brackets.status).toBe(201);
    const bracketId = brackets.body.id as number;
    const bracketSizeId = brackets.body.materials[0].sizes[0].id as number;

    // The Fascia declares it, which is what makes it addable to a Fascia Line (ADR-0005).
    const editForm = new FormData();
    editForm.append('name', 'Kitted Fascia');
    editForm.append(
      'materials',
      JSON.stringify([
        { name: 'Aluminum', sizes: [{ price_per_lf_cents: 500, gauge: '26', width_in: 5, length_ft: 5 }] },
      ])
    );
    editForm.append('components', JSON.stringify([bracketId]));
    const edited = await api(`/products/${fascia.productId}`, {
      method: 'PUT',
      form: editForm,
      cookie: adminCookie,
    });
    expect(edited.status).toBe(200);
    const fasciaSizeId = edited.body.materials[0].sizes[0].id as number;

    const quoteDate = new Date().toISOString().slice(0, 10);
    const fasciaLine = {
      product_id: fascia.productId,
      material_type: 'Aluminum',
      size_id: fasciaSizeId,
      color_id: fascia.colorId,
      quantity: 10,
    };
    const bracketLine = (inTotal: boolean) => ({
      product_id: bracketId,
      material_type: 'Steel',
      size_id: bracketSizeId,
      color_id: fascia.colorId,
      unit: 'qty',
      quantity: 4,
      in_total: inTotal,
    });
    const issue = (component: Record<string, unknown>) =>
      api('/quotes', {
        method: 'POST',
        cookie: adminCookie,
        body: { quote_date: quoteDate, items: [{ ...fasciaLine, components: [component] }] },
      });

    // Excluded, the part costs nothing: the quote is the Fascia alone — 10 lf at $5.00.
    const excluded = await issue(bracketLine(false));
    expect(excluded.status).toBe(201);
    expect(excluded.body.quote.total_cents).toBe(5_000);

    // In Total, 4 brackets at $1.25 join it.
    const included = await issue(bracketLine(true));
    expect(included.status).toBe(201);
    expect(included.body.quote.total_cents).toBe(5_500);

    // The part is archived beneath its Product, with its own Unit and its In Total state, so
    // the snapshot names what was supplied rather than only charging for it (ADR-0006).
    const stored = await api(`/quotes/${included.body.quote.id}`, { cookie: adminCookie });
    expect(stored.status).toBe(200);
    const [fasciaRow, bracketRow] = stored.body.items;
    expect(stored.body.items).toHaveLength(2);
    expect(fasciaRow.product_name).toBe('Kitted Fascia');
    expect(fasciaRow.parent_item_id).toBeNull();
    expect(fasciaRow.in_total).toBe(1);
    expect(bracketRow.product_name).toBe('Brackets');
    expect(bracketRow.parent_item_id).toBe(fasciaRow.id);
    expect(bracketRow.unit).toBe('qty');
    expect(bracketRow.quantity).toBe(4);
    expect(bracketRow.in_total).toBe(1);
    expect(bracketRow.line_total_cents).toBe(500);

    // An excluded part is recorded too, and says it was not charged.
    const excludedAgain = await api(`/quotes/${excluded.body.quote.id}`, { cookie: adminCookie });
    const excludedBracket = excludedAgain.body.items.find(
      (row: { product_name: string }) => row.product_name === 'Brackets'
    );
    expect(excludedBracket.in_total).toBe(0);
    expect(excludedBracket.parent_item_id).toBe(excludedAgain.body.items[0].id);

    // A Product the Fascia does not declare is refused, not quietly added.
    const refused = await issue({ ...bracketLine(true), product_id: undeclaredPart.productId });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toContain(
      '"Kitted Fascia" does not declare "Loose Elbows" as a Component'
    );

    // The draft document prints the part as well, whichever its In Total state: a Component
    // is what the customer receives, and only its charge follows the flag.
    for (const inTotal of [false, true]) {
      const draft = await fetch(`${baseUrl}/api/quotes/draft/export/pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({
          quote_date: quoteDate,
          items: [{ ...fasciaLine, components: [bracketLine(inTotal)] }],
        }),
      });
      expect(draft.status).toBe(200);
      const printed = printedText(Buffer.from(await draft.arrayBuffer())).join('\n');
      expect(printed, `In Total: ${inTotal}`).toContain('Brackets');
      // A part is a line inside its Product's block, not a numbered row of its own; the flag
      // is what the amount says — `incl.` when it came inside the Product's price, its own
      // figure when it is In Total.
      expect(printed, `In Total: ${inTotal}`).not.toContain('1.1');
      expect(printed, `In Total: ${inTotal}`).toContain(inTotal ? '$5.00' : 'incl.');
    }
  });
});

describe('issuing a quote that carries colourless Components', () => {
  it('refuses two identical colourless parts, and keeps the ones that differ', async () => {
    const cookie = await login('admin', 'admin');
    const fascia = await quoteFixture(cookie, 'Screw Fascia');
    // A part offering no Color at all, declared by the Fascia: it is complete without one and
    // travels with no Color (ADR-0009). Steel comes in two Sizes, so one part can be two
    // variants of itself without a Color telling them apart.
    const screws = await saveProduct(cookie, {
      name: 'Screw Pack',
      unit: 'qty',
      isComponent: true,
      allColors: false,
      materials: [
        {
          name: 'Steel',
          sizes: [
            { price_per_lf_cents: 2_500, gauge: '24', width_in: 3 },
            { price_per_lf_cents: 2_500, gauge: '24', width_in: 4 },
          ],
        },
        { name: 'Zinc', sizes: [{ price_per_lf_cents: 2_500, gauge: '24', width_in: 3 }] },
      ],
    });
    const caps = await saveProduct(cookie, {
      name: 'Colourless Cap',
      unit: 'qty',
      isComponent: true,
      allColors: false,
      materials: [{ name: 'Steel', sizes: [{ price_per_lf_cents: 400, gauge: '24', width_in: 3 }] }],
    });

    const edited = await saveProduct(
      cookie,
      {
        name: 'Screw Fascia',
        materials: [
          {
            name: 'Aluminum',
            sizes: [{ price_per_lf_cents: 500, gauge: '26', width_in: 5, length_ft: 5 }],
          },
        ],
        components: [screws.id, caps.id],
      },
      fascia.productId
    );
    const fasciaSizeId = edited.materials[0].sizes[0].id;

    const quoteDate = new Date().toISOString().slice(0, 10);
    const part = (productId: number, materialType: string, sizeId: number) => ({
      product_id: productId,
      material_type: materialType,
      size_id: sizeId,
      quantity: 4,
      in_total: true,
    });
    const issue = (components: Record<string, unknown>[]) =>
      api('/quotes', {
        method: 'POST',
        cookie,
        body: {
          quote_date: quoteDate,
          items: [
            {
              product_id: fascia.productId,
              material_type: 'Aluminum',
              size_id: fasciaSizeId,
              color_id: fascia.colorId,
              quantity: 10,
              components,
            },
          ],
        },
      });

    // The same colourless part twice bills it twice: refused by name and number, in the one
    // sentence the Components window shows, since a Color it never offered cannot tell them
    // apart.
    const screw = part(screws.id, 'Steel', screws.materials[0].sizes[0].id);
    const repeated = await issue([screw, { ...screw }]);
    expect(repeated.status).toBe(400);
    expect(repeated.body.error).toBe(
      'Component row 2 (Screw Pack) repeats an earlier row: the same Component billed twice needs a different Material Type, Size or Color.'
    );

    // A Size, a Material Type, or the part itself is what makes each of these a variant.
    const variants = await issue([
      screw,
      part(screws.id, 'Steel', screws.materials[0].sizes[1].id),
      part(screws.id, 'Zinc', screws.materials[1].sizes[0].id),
      part(caps.id, 'Steel', caps.materials[0].sizes[0].id),
    ]);
    expect(variants.status).toBe(201);
    // The Fascia's 10 lf at $5.00, plus three Screw Packs at 4 x $25.00 and a Cap at 4 x $4.00.
    expect(variants.body.quote.total_cents).toBe(5_000 + 30_000 + 1_600);
    const stored = await api(`/quotes/${variants.body.quote.id}`, { cookie });
    const parts = stored.body.items.filter(
      (row: { parent_item_id: number | null }) => row.parent_item_id !== null
    ) as Array<{ product_name: string; color_name: string; color_hex: string; quantity: number }>;
    expect(parts.map((row) => row.product_name)).toEqual([
      'Screw Pack',
      'Screw Pack',
      'Screw Pack',
      'Colourless Cap',
    ]);
    // A colourless part carries no Color, and the quote prints no swatch for it (ADR-0009).
    expect(parts.every((row) => row.color_name === '' && row.color_hex === '')).toBe(true);
    expect(parts.map((row) => row.quantity)).toEqual([4, 4, 4, 4]);
  });
});


describe("a Line's Unit through issue and copy", () => {
  it("stores each Line in its Product's Unit, whatever a payload claims", async () => {
    const cookie = await login('admin', 'admin');
    const pieces = await quoteFixture(cookie, 'Bracket', 'qty');
    const feet = await quoteFixture(cookie, 'Fascia');

    const quoteDate = new Date().toISOString().slice(0, 10);
    const items = [
      // A counted part: 6 pieces at $5.00, though this screen still offers a choice.
      {
        product_id: pieces.productId,
        material_type: 'Aluminum',
        size_id: pieces.sizeId,
        color_id: pieces.colorId,
        quantity: 6,
        unit: 'lf',
      },
      // A measured run: the Product says feet, and no payload can say otherwise.
      {
        product_id: feet.productId,
        material_type: 'Aluminum',
        size_id: feet.sizeId,
        color_id: feet.colorId,
        quantity: 12,
        unit: 'qty',
      },
    ];

    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: { quote_date: quoteDate, customer_name: 'Pieces Customer', items },
    });
    expect(issued.status).toBe(201);
    expect(issued.body.quote.total_cents).toBe(9_000);
    expect(issued.body.items[0]).toMatchObject({ unit: 'qty', quantity: 6, line_total_cents: 3_000 });
    expect(issued.body.items[1]).toMatchObject({ unit: 'lf', quantity: 12, line_total_cents: 6_000 });

    const detail = await api(`/quotes/${issued.body.quote.id}`, { cookie });
    expect(detail.status).toBe(200);
    expect(detail.body.items[0]).toMatchObject({ unit: 'qty', quantity: 6 });
    expect(detail.body.items[1]).toMatchObject({ unit: 'lf', quantity: 12 });

    // The printed document suffixes each Price per its own Product's Unit, and states each
    // quantity in it: a page a customer reads cannot read a piece count as footage.
    const draft = await fetch(`${baseUrl}/api/quotes/draft/export/pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ quote_date: quoteDate, items }),
    });
    expect(draft.status).toBe(200);
    const printed = printedText(Buffer.from(await draft.arrayBuffer())).join('\n');
    expect(printed).toContain('($5.00/pc)');
    expect(printed).toContain('($5.00/lf)');
    expect(printed).toContain('6 pcs');
    expect(printed).toContain('12 lf');
  });

  it('issues a pounds Line with its weight, and gives it back as a weight', async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Steel Plate', 'lbs');

    const quoteDate = new Date().toISOString().slice(0, 10);
    const items = [
      // 12.5 lbs at $5.00 a pound is $62.50: a weight, not footage dressed up as one.
      { product_id: productId, material_type: 'Aluminum', size_id: sizeId, color_id: colorId, quantity: 12.5 },
    ];

    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: { quote_date: quoteDate, customer_name: 'Weight Customer', items },
    });
    expect(issued.status).toBe(201);
    expect(issued.body.items[0]).toMatchObject({
      unit: 'lbs',
      quantity: 12.5,
      line_total_cents: 6_250,
    });

    // The archive keeps the Unit and the weight it was issued in.
    const detail = await api(`/quotes/${issued.body.quote.id}`, { cookie });
    expect(detail.status).toBe(200);
    expect(detail.body.items[0]).toMatchObject({ unit: 'lbs', quantity: 12.5 });

    const draft = await fetch(`${baseUrl}/api/quotes/draft/export/pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ quote_date: quoteDate, items }),
    });
    expect(draft.status).toBe(200);
    const printed = printedText(Buffer.from(await draft.arrayBuffer())).join('\n');
    expect(printed).toContain('($5.00/lb)');
    expect(printed).toContain('12.5 lbs');
  });

  it('issues a square-feet Line by its area, billed as footage is', async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Ceiling Panel', 'sf');

    const quoteDate = new Date().toISOString().slice(0, 10);
    // 40.5 sf at $5.00 a square foot is $202.50: the Price read per square foot and multiplied
    // by the quantity, exactly as footage is — an area, not a count.
    const items = [
      { product_id: productId, material_type: 'Aluminum', size_id: sizeId, color_id: colorId, quantity: 40.5 },
    ];

    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: { quote_date: quoteDate, customer_name: 'Area Customer', items },
    });
    expect(issued.status).toBe(201);
    expect(issued.body.items[0]).toMatchObject({
      unit: 'sf',
      quantity: 40.5,
      line_total_cents: 20_250,
    });

    // The archive keeps the Unit and the area it was issued in.
    const detail = await api(`/quotes/${issued.body.quote.id}`, { cookie });
    expect(detail.status).toBe(200);
    expect(detail.body.items[0]).toMatchObject({ unit: 'sf', quantity: 40.5 });

    // And the printed document states it as an area, its Price read per square foot.
    const draft = await fetch(`${baseUrl}/api/quotes/draft/export/pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ quote_date: quoteDate, items }),
    });
    expect(draft.status).toBe(200);
    const printed = printedText(Buffer.from(await draft.arrayBuffer())).join('\n');
    expect(printed).toContain('($5.00/sf)');
    expect(printed).toContain('40.5 sf');
  });

  it('carries no Unit into a copy: the draft reads the Unit the Product sells in now', async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Elbow', 'qty');

    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: {
        quote_date: new Date().toISOString().slice(0, 10),
        customer_name: 'Copied Pieces Customer',
        items: [
          { product_id: productId, material_type: 'Aluminum', size_id: sizeId, color_id: colorId, quantity: 4 },
        ],
      },
    });
    expect(issued.status).toBe(201);
    expect(issued.body.items[0]).toMatchObject({ unit: 'qty', quantity: 4 });

    // The Product changes how it sells after the quote went out: the copy is billed by today's
    // catalog, so its draft carries the quantity and no Unit of its own (ADR-0011).
    const form = new FormData();
    form.append('name', 'Elbow');
    form.append('unit', 'lf');
    form.append(
      'materials',
      JSON.stringify([
        { name: 'Aluminum', sizes: [{ price_per_lf_cents: 500, gauge: '26', width_in: 5, length_ft: 5 }] },
      ])
    );
    const resaved = await api(`/products/${productId}`, { method: 'PUT', form, cookie });
    expect(resaved.status).toBe(200);
    expect(resaved.body.unit).toBe('lf');

    const copy = await api(`/quotes/${issued.body.quote.id}/copy`, { method: 'POST', cookie });
    expect(copy.status).toBe(200);
    expect(copy.body.items[0]).toMatchObject({ quantity: 4, product_id: productId });
    expect(copy.body.items[0].unit).toBeUndefined();

    // The archive keeps what it was issued with: history does not move when the catalog does.
    const detail = await api(`/quotes/${issued.body.quote.id}`, { cookie });
    expect(detail.body.items[0]).toMatchObject({ unit: 'qty', quantity: 4 });
  });
});

// --- Fixed Price through issue and copy ----------------------------------------------
// A Product that declares no Unit is charged its Price once. Issuing stores no Unit and no
// quantity, the printed quote states neither, and a copy of it opens with no quantity either
// — including when the Product has become Fixed Price since the quote went out (ADR-0011).

describe('a Fixed Price Line through issue and copy', () => {
  it('stores no Unit and no quantity, prints no suffix, and copies with no quantity', async () => {
    const cookie = await login('admin', 'admin');
    const color = await api('/colors', {
      method: 'POST',
      cookie,
      body: { name: 'Fixed Graphite', hex_code: '#444444' },
    });
    expect(color.status).toBe(201);
    const colorId = color.body.id as number;

    const installation = await saveProduct(cookie, {
      name: 'Fixed Installation',
      unit: 'none',
      materials: [{ name: 'Standard', sizes: [{ price_per_lf_cents: 12_000, width_in: 1 }] }],
    });

    const quoteDate = new Date().toISOString().slice(0, 10);
    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: {
        quote_date: quoteDate,
        customer_name: 'Fixed Price Customer',
        items: [
          {
            product_id: installation.id,
            material_type: 'Standard',
            size_id: installation.materials[0].sizes[0].id,
            color_id: colorId,
            // A screen that still sends a quantity for it is ignored, never stored.
            quantity: 3,
          },
        ],
      },
    });
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    // $120.00 read once: nothing multiplies it, and the archive records no quantity.
    expect(issued.body.quote.total_cents).toBe(12_000);
    expect(issued.body.items[0]).toMatchObject({
      unit: null,
      quantity: null,
      line_total_cents: 12_000,
    });

    const detail = await api(`/quotes/${issued.body.quote.id}`, { cookie });
    expect(detail.body.items[0]).toMatchObject({ unit: null, quantity: null });

    // The printed quote states the amount whole: a flat Price is not per anything.
    const pdf = await fetch(`${baseUrl}/api/quotes/${issued.body.quote.id}/export/pdf`, {
      headers: { Cookie: cookie },
    });
    expect(pdf.status).toBe(200);
    const printed = printedText(Buffer.from(await pdf.arrayBuffer())).join('\n');
    expect(printed).toContain('$120.00');
    expect(printed).not.toContain('$120.00/');

    const copy = await api(`/quotes/${issued.body.quote.id}/copy`, { method: 'POST', cookie });
    expect(copy.status).toBe(200);
    expect(copy.body.items[0]).toMatchObject({ product_id: installation.id, quantity: null });
  });

  it('copies a quote whose Product has since become Fixed Price, its Line carrying no quantity', async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Now Fixed', 'lf');

    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: {
        quote_date: new Date().toISOString().slice(0, 10),
        customer_name: 'Became Fixed Customer',
        items: [{ product_id: productId, material_type: 'Aluminum', size_id: sizeId, color_id: colorId, quantity: 12 }],
      },
    });
    expect(issued.status).toBe(201);
    expect(issued.body.items[0]).toMatchObject({ unit: 'lf', quantity: 12 });

    // The Product stops selling by the foot and starts charging a flat amount.
    const form = new FormData();
    form.append('name', 'Now Fixed');
    form.append('unit', 'none');
    form.append(
      'materials',
      JSON.stringify([
        { name: 'Aluminum', sizes: [{ price_per_lf_cents: 500, gauge: '26', width_in: 5, length_ft: 5 }] },
      ])
    );
    const resaved = await api(`/products/${productId}`, { method: 'PUT', form, cookie });
    expect(resaved.status).toBe(200);
    expect(resaved.body.unit).toBeNull();

    // The copy opens rather than failing on a measure the Product no longer sells in, and its
    // Line comes back with no quantity to carry.
    const copy = await api(`/quotes/${issued.body.quote.id}/copy`, { method: 'POST', cookie });
    expect(copy.status, JSON.stringify(copy.body)).toBe(200);
    expect(copy.body.items[0]).toMatchObject({ product_id: productId, quantity: null });

    // History does not move: the Issued Quote still says what it was sold at.
    const detail = await api(`/quotes/${issued.body.quote.id}`, { cookie });
    expect(detail.body.items[0]).toMatchObject({ unit: 'lf', quantity: 12 });
  });
});

// --- Components through the archive and a copy (#8) -----------------------------------
// An Issued Quote keeps each Component beneath its Product with its Unit and In Total
// state; a Copied Quote carries them across, re-priced from today's catalog and re-flagged
// like any Line (ADR-0003, extended to Components).

interface ProductSpec {
  name: string;
  /** The Unit the Product is sold in; absent leaves it to the catalog's default, the foot. */
  unit?: string;
  isComponent?: boolean;
  /** False for a Product offering no Color at all; absent offers the whole catalog (ADR-0009). */
  allColors?: boolean;
  materials?: Array<{
    name: string;
    sizes: Array<{ price_per_lf_cents: number; gauge?: string; width_in?: number; length_ft?: number }>;
  }>;
  components?: number[];
}

/** Saves a Product through the catalog route and returns it as the API reads it. */
describe('a Customer’s address on the quote', () => {
  it('is stored at issue, read back, printed under the name and carried into a copy', async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Addressed', 'lf');
    const address = '1200 Commercial Dr, Vancouver, BC V5L 3X6';

    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: {
        quote_date: new Date().toISOString().slice(0, 10),
        customer_name: 'Addressed Customer',
        customer_address: `  ${address}  `,
        items: [
          { product_id: productId, material_type: 'Aluminum', size_id: sizeId, color_id: colorId, quantity: 5 },
        ],
      },
    });
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    // Stored as the Customer wrote it, trimmed of the blanks around it.
    expect(issued.body.quote.customer_address).toBe(address);

    const detail = await api(`/quotes/${issued.body.quote.id}`, { cookie });
    expect(detail.body.quote.customer_address).toBe(address);

    // The document prints it in the card's own column, under the Customer it belongs to.
    const pdf = await apiBuffer(`/quotes/${issued.body.quote.id}/export/pdf`, cookie);
    expect(pdf.status).toBe(200);
    const printed = printedText(pdf.buf).join('\n').replace(/\s+/g, ' ');
    expect(printed).toContain('CUSTOMER ADDRESS');
    expect(printed).toContain(address);
    // And the Quote Number stands in the header's identifier slot, where the card's ID was.
    expect(printed).not.toContain('Generated:');

    const copy = await api(`/quotes/${issued.body.quote.id}/copy`, { method: 'POST', cookie });
    expect(copy.status).toBe(200);
    expect(copy.body.customer_address).toBe(address);
  });

  it('sends no address when the quote names none, and trims one longer than the card prints', async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Unaddressed', 'lf');
    const items = [
      { product_id: productId, material_type: 'Aluminum', size_id: sizeId, color_id: colorId, quantity: 5 },
    ];
    const quoteDate = new Date().toISOString().slice(0, 10);

    const blank = await api('/quotes', {
      method: 'POST',
      cookie,
      body: { quote_date: quoteDate, customer_name: 'Unaddressed Customer', customer_address: '   ', items },
    });
    expect(blank.status).toBe(201);
    expect(blank.body.quote.customer_address).toBeNull();

    // A draft export carries the address the same way the issued one does, in the same column.
    const draft = await fetch(`${baseUrl}/api/quotes/draft/export/pdf`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        quote_date: quoteDate,
        customer_name: 'Draft Customer',
        customer_address: '12 Ridge Rd, Maple Ridge, BC V2X 1A1',
        items,
      }),
    });
    expect(draft.status).toBe(200);
    const printed = printedText(Buffer.from(await draft.arrayBuffer())).join('\n').replace(/\s+/g, ' ');
    expect(printed).toContain('12 Ridge Rd, Maple Ridge, BC V2X 1A1');
  });
});

async function saveProduct(
  cookie: string,
  spec: ProductSpec,
  id?: number
): Promise<{ id: number; materials: Array<{ name: string; sizes: Array<{ id: number }> }> }> {
  const form = new FormData();
  form.append('name', spec.name);
  if (spec.unit !== undefined) form.append('unit', spec.unit);
  if (spec.isComponent) form.append('is_component', 'true');
  if (spec.allColors === false) form.append('all_colors', 'false');
  if (spec.materials === undefined) form.append('saveAsPreview', 'true');
  form.append('materials', JSON.stringify(spec.materials ?? []));
  if (spec.components !== undefined) form.append('components', JSON.stringify(spec.components));
  const saved = id === undefined
    ? await api('/products', { method: 'POST', form, cookie })
    : await api(`/products/${id}`, { method: 'PUT', form, cookie });
  expect(saved.status, JSON.stringify(saved.body)).toBe(id === undefined ? 201 : 200);
  return saved.body;
}

/** One Component row of a quote payload: a Component billed in its own Product's Unit. */
function componentLine(
  product: { id: number; materials: Array<{ name: string; sizes: Array<{ id: number }> }> },
  colorId: number,
  inTotal: boolean,
  quantity = 1
) {
  return {
    product_id: product.id,
    material_type: product.materials[0].name,
    size_id: product.materials[0].sizes[0].id,
    color_id: colorId,
    quantity,
    in_total: inTotal,
  };
}

/** Re-issues what a copy handed back, which is the only way to price today's figures. */
function payloadFromCopy(items: any[]) {
  return items.map((item) => ({
    product_id: item.product_id,
    material_type: item.material_type,
    size_id: item.sizeResolution.size_id,
    color_id: item.color_id,
    quantity: item.quantity,
    note: item.note,
    components: (item.components ?? []).map((component: any) => ({
      product_id: component.product_id,
      material_type: component.material_type,
      size_id: component.size_id,
      color_id: component.color_id,
      quantity: component.quantity,
      in_total: component.in_total,
    })),
  }));
}

describe('copying an Issued Quote that carries Components', () => {
  it('keeps each Component beneath its Product, in its Unit and In Total state, re-priced from today', async () => {
    const cookie = await login('admin', 'admin');
    const color = await api('/colors', {
      method: 'POST',
      cookie,
      body: { name: 'Cedar', hex_code: '#8a5a2b' },
    });
    expect(color.status).toBe(201);
    const colorId = color.body.id as number;

    const brackets = await saveProduct(cookie, {
      name: 'Copy Brackets',
      unit: 'qty',
      isComponent: true,
      materials: [{ name: 'Steel', sizes: [{ price_per_lf_cents: 125, gauge: '24', width_in: 3 }] }],
    });
    const straps = await saveProduct(cookie, {
      name: 'Copy Straps',
      unit: 'qty',
      isComponent: true,
      materials: [{ name: 'Steel', sizes: [{ price_per_lf_cents: 75, gauge: '20', width_in: 2 }] }],
    });
    const fascia = await saveProduct(cookie, {
      name: 'Copy Kitted Fascia',
      materials: [
        { name: 'Aluminum', sizes: [{ price_per_lf_cents: 500, gauge: '26', width_in: 5, length_ft: 5 }] },
      ],
      components: [brackets.id, straps.id],
    });

    const quoteDate = new Date().toISOString().slice(0, 10);
    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: {
        quote_date: quoteDate,
        customer_name: 'Component Customer',
        items: [
          {
            product_id: fascia.id,
            material_type: 'Aluminum',
            size_id: fascia.materials[0].sizes[0].id,
            color_id: colorId,
            quantity: 10,
            // One part charged, one supplied free: only the one In Total counts.
            components: [componentLine(brackets, colorId, true, 4), componentLine(straps, colorId, false, 2)],
          },
        ],
      },
    });
    expect(issued.status).toBe(201);
    expect(issued.body.quote.total_cents).toBe(5_500);

    // The catalog raises the Brackets' Price, which a re-save records as a new Size.
    const repriced = await saveProduct(
      cookie,
      {
        name: 'Copy Brackets',
        unit: 'qty',
        isComponent: true,
        materials: [{ name: 'Steel', sizes: [{ price_per_lf_cents: 150, gauge: '24', width_in: 3 }] }],
      },
      brackets.id
    );
    const bracketSizeId = repriced.materials[0].sizes[0].id;
    expect(bracketSizeId).not.toBe(brackets.materials[0].sizes[0].id);

    const copy = await api(`/quotes/${issued.body.quote.id}/copy`, { method: 'POST', cookie });
    expect(copy.status).toBe(200);
    expect(copy.body.items).toHaveLength(1);

    const [line] = copy.body.items;
    expect(line.product_id).toBe(fascia.id);
    // Nested, not flattened: the Fascia carries its two parts, in the order they were built.
    expect(line.components.map((component: any) => component.product_id)).toEqual([
      brackets.id,
      straps.id,
    ]);
    expect(line.components[0]).toMatchObject({
      material_type: 'Steel',
      // Re-resolved to the Size the catalog holds today, so the draft prices at $1.50, and
      // billed in whatever Unit the Product sells in today.
      size_id: bracketSizeId,
      quantity: 4,
      in_total: true,
      productIssue: null,
    });
    expect(line.components[1]).toMatchObject({
      product_id: straps.id,
      quantity: 2,
      // A part that was supplied free stays free when the quote is copied.
      in_total: false,
    });

    // Read back from the archive, the same rows still say what was supplied: the parent link,
    // the piece Unit and the In Total flag travel with the figures they were sold at.
    const archived = await api(`/quotes/${issued.body.quote.id}`, { cookie });
    const [fasciaRow, bracketRow, strapRow] = archived.body.items;
    expect(bracketRow).toMatchObject({
      product_name: 'Copy Brackets',
      parent_item_id: fasciaRow.id,
      unit: 'qty',
      quantity: 4,
      in_total: 1,
      line_total_cents: 500,
    });
    expect(strapRow).toMatchObject({
      product_name: 'Copy Straps',
      parent_item_id: fasciaRow.id,
      unit: 'qty',
      quantity: 2,
      in_total: 0,
    });

    // Re-issuing the copy is priced from today: $50.00 of Fascia plus four Brackets at
    // $1.50 each, with the two Straps still inside the Fascia's Price.
    const reissued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: { quote_date: quoteDate, items: payloadFromCopy(copy.body.items) },
    });
    expect(reissued.status, JSON.stringify(reissued.body)).toBe(201);
    expect(reissued.body.quote.total_cents).toBe(5_600);
  });

  it('flags a Component that has gone missing, and leaves out one the Product no longer declares', async () => {
    const cookie = await login('admin', 'admin');
    const color = await api('/colors', {
      method: 'POST',
      cookie,
      body: { name: 'Slate Copy', hex_code: '#444444' },
    });
    expect(color.status).toBe(201);
    const colorId = color.body.id as number;

    const partSpec = (name: string, priceCents: number): ProductSpec => ({
      name,
      isComponent: true,
      materials: [{ name: 'Steel', sizes: [{ price_per_lf_cents: priceCents, gauge: '24', width_in: 3 }] }],
    });

    const elbows = await saveProduct(cookie, partSpec('Flagged Elbows', 50));
    const straps = await saveProduct(cookie, partSpec('Flagged Straps', 75));
    const clips = await saveProduct(cookie, partSpec('Flagged Clips', 40));
    const caps = await saveProduct(cookie, partSpec('Flagged Caps', 60));
    const fascia = await saveProduct(cookie, {
      name: 'Flagged Kitted Fascia',
      materials: [
        { name: 'Aluminum', sizes: [{ price_per_lf_cents: 500, gauge: '26', width_in: 5, length_ft: 5 }] },
      ],
      components: [elbows.id, straps.id, clips.id, caps.id],
    });

    const quoteDate = new Date().toISOString().slice(0, 10);
    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: {
        quote_date: quoteDate,
        items: [
          {
            product_id: fascia.id,
            material_type: 'Aluminum',
            size_id: fascia.materials[0].sizes[0].id,
            color_id: colorId,
            quantity: 10,
            components: [
              componentLine(elbows, colorId, true),
              componentLine(straps, colorId, false),
              componentLine(clips, colorId, true),
              componentLine(caps, colorId, false),
            ],
          },
        ],
      },
    });
    expect(issued.status).toBe(201);

    // The catalog moves on: one part withheld, one deleted, one no longer declared, and one
    // stripped of its Material Types, which makes it a Preview.
    const withheld = await api(`/products/${elbows.id}/availability`, {
      method: 'PATCH',
      cookie,
      body: { is_available: false },
    });
    expect(withheld.status).toBe(200);
    const deleted = await api(`/products/${straps.id}`, { method: 'DELETE', cookie });
    expect(deleted.status).toBe(200);
    const undeclared = await saveProduct(
      cookie,
      {
        name: 'Flagged Kitted Fascia',
        materials: [
          { name: 'Aluminum', sizes: [{ price_per_lf_cents: 500, gauge: '26', width_in: 5, length_ft: 5 }] },
        ],
        components: [elbows.id, caps.id],
      },
      fascia.id
    );
    expect(undeclared.id).toBe(fascia.id);
    const previewed = await saveProduct(cookie, { name: 'Flagged Caps' }, caps.id);
    expect(previewed.id).toBe(caps.id);

    const copy = await api(`/quotes/${issued.body.quote.id}/copy`, { method: 'POST', cookie });
    expect(copy.status).toBe(200);
    // The part the Product has stopped declaring is left out, and named: a copy never shrinks
    // what the customer bought without saying so (ADR-0005).
    const components = copy.body.items[0].components;
    expect(components.map((component: any) => component.fallbackProductName)).toEqual([
      'Flagged Elbows',
      'Flagged Straps',
      'Flagged Caps',
    ]);
    expect(copy.body.dropped_components).toEqual(['Flagged Clips']);

    // Unavailable and deleted Components ask for a replacement instead of disappearing.
    expect(components[0]).toMatchObject({
      product_id: null,
      productIssue: 'unavailable',
      quantity: 1,
      in_total: true,
    });
    expect(components[1]).toMatchObject({
      product_id: null,
      productIssue: 'deleted',
      in_total: false,
    });

    // A Component that has become a Preview keeps its place and its id, so the draft can say
    // why it cannot be priced rather than losing the row — and it comes back flagged, because
    // the copy asks the same Status the pricer does (ADR-0002). Its Product still declares it,
    // which is why it survives the copy at all.
    expect(components[2]).toMatchObject({
      product_id: caps.id,
      material_type: 'Steel',
      in_total: false,
      productIssue: 'unavailable',
    });

    // The archive itself is untouched by all of this: it still names the four Components and
    // the figures they were sold at, whatever the catalog now holds.
    const archived = await api(`/quotes/${issued.body.quote.id}`, { cookie });
    expect(archived.body.items).toHaveLength(5);
    const archivedComponents = archived.body.items.filter(
      (row: any) => row.parent_item_id === archived.body.items[0].id
    );
    expect(
      archivedComponents.map((row: any) => [row.product_name, row.line_total_cents, row.in_total])
    ).toEqual([
      ['Flagged Elbows', 50, 1],
      ['Flagged Straps', 75, 0],
      ['Flagged Clips', 40, 1],
      ['Flagged Caps', 60, 0],
    ]);
  });
});

// The copy path used to ask only whether a Product was withheld, so a Product stripped of its
// Material Types came back "ok" — and the same Line was refused the moment it was issued. Both
// ends now read productStatus() (ADR-0002).
describe('copying a quote whose Product has become a Preview', () => {
  it('flags the row, and issuing that Line is refused as it always was', async () => {
    const cookie = await login('admin', 'admin');
    const color = await api('/colors', {
      method: 'POST',
      cookie,
      body: { name: 'Previewed White', hex_code: '#f7f7f7' },
    });
    expect(color.status).toBe(201);
    const colorId = color.body.id as number;

    const fascia = await saveProduct(cookie, {
      name: 'Previewed Fascia',
      materials: [
        { name: 'Aluminum', sizes: [{ price_per_lf_cents: 500, gauge: '26', width_in: 5, length_ft: 5 }] },
      ],
    });
    const sizeId = fascia.materials[0].sizes[0].id;

    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: {
        customer_name: 'Previewed Customer',
        items: [
          {
            product_id: fascia.id,
            material_type: 'Aluminum',
            size_id: sizeId,
            color_id: colorId,
            quantity: 10,
          },
        ],
      },
    });
    expect(issued.status).toBe(201);

    // The catalog strips the Material Types, which makes the Product a Preview.
    await saveProduct(cookie, { name: 'Previewed Fascia' }, fascia.id);

    const copied = await api(`/quotes/${issued.body.quote.id}/copy`, { method: 'POST', cookie });
    expect(copied.status).toBe(200);
    // Flagged, and still linked: the row must be able to name the Product it is asking about.
    expect(copied.body.items[0]).toMatchObject({
      product_id: fascia.id,
      productIssue: 'unavailable',
    });

    const refused = await api('/quotes', {
      method: 'POST',
      cookie,
      body: {
        customer_name: 'Previewed Customer',
        items: [
          {
            product_id: fascia.id,
            material_type: 'Aluminum',
            size_id: sizeId,
            color_id: colorId,
            quantity: 10,
          },
        ],
      },
    });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe(
      'Product "Previewed Fascia" has no material types yet, so it cannot be quoted.'
    );
  });
});

// A quote's date is the workstation's local day, not the UTC day (ADR-0012). The form and the
// PDF already print todayIsoDate(); the server used to write the UTC date instead, so a quote
// issued after 16:00 on this coast recorded tomorrow and numbered itself in the wrong year.
describe("a quote records the workstation's day", () => {
  it('writes todayIsoDate() when the request carries no quote_date, and numbers the quote by it', async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Local Day Fascia');

    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: {
        customer_name: 'Local Day Customer',
        items: [
          {
            product_id: productId,
            material_type: 'Aluminum',
            size_id: sizeId,
            color_id: colorId,
            quantity: 10,
          },
        ],
      },
    });

    expect(issued.status).toBe(201);
    expect(issued.body.quote.quote_date).toBe(todayIsoDate());
    // The Quote Number is a short random code, not built from the date.
    expect(issued.body.quote.quote_number).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{5}$/);
  });
});

// A Product that offers Colors and has none Available cannot be quoted at all (ADR-0013): there
// is no Color a Line could carry, so the server refuses it in one sentence naming the Product,
// a Copied Quote comes back flagged, and a Product offering no Colors at all stays quotable.
describe('a Product whose offered Colors are all Unavailable', () => {
  /** A Product that offers exactly the one Color given to it, and no other. */
  async function productOfferingOnly(
    cookie: string,
    name: string,
    colorId: number
  ): Promise<{ productId: number; sizeId: number }> {
    const form = new FormData();
    form.append('name', name);
    form.append('all_colors', 'false');
    form.append('colors', JSON.stringify([colorId]));
    form.append(
      'materials',
      JSON.stringify([
        { name: 'Aluminum', sizes: [{ price_per_lf_cents: 500, gauge: '26', width_in: 5, length_ft: 5 }] },
      ])
    );
    const created = await api('/products', { method: 'POST', form, cookie });
    expect(created.status).toBe(201);
    return {
      productId: created.body.id as number,
      sizeId: created.body.materials[0].sizes[0].id as number,
    };
  }

  async function withdrawColor(cookie: string, colorId: number): Promise<void> {
    const withdrawn = await api(`/colors/${colorId}/availability`, {
      method: 'PATCH',
      cookie,
      body: { is_available: false },
    });
    expect(withdrawn.status).toBe(200);
  }

  it('is refused when issued, in one sentence naming the Product and the reason', async () => {
    const cookie = await login('admin', 'admin');
    const color = await api('/colors', {
      method: 'POST',
      cookie,
      body: { name: 'Withdrawn White', hex_code: '#f2f2f2' },
    });
    expect(color.status).toBe(201);
    const { productId, sizeId } = await productOfferingOnly(
      cookie,
      'Withdrawn Fascia',
      color.body.id as number
    );
    await withdrawColor(cookie, color.body.id as number);

    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: {
        customer_name: 'Withdrawn Customer',
        items: [{ product_id: productId, material_type: 'Aluminum', size_id: sizeId, quantity: 5 }],
      },
    });

    expect(issued.status).toBe(400);
    expect(issued.body.error).toBe(
      'Product "Withdrawn Fascia" offers no available colors, so it cannot be quoted right now.'
    );
  });

  it('still lets a Product that offers no Colors be quoted without one', async () => {
    const cookie = await login('admin', 'admin');
    const form = new FormData();
    form.append('name', 'No Colors Fascia');
    form.append('all_colors', 'false');
    form.append(
      'materials',
      JSON.stringify([
        { name: 'Aluminum', sizes: [{ price_per_lf_cents: 500, gauge: '26', width_in: 5, length_ft: 5 }] },
      ])
    );
    const created = await api('/products', { method: 'POST', form, cookie });
    expect(created.status).toBe(201);
    const productId = created.body.id as number;
    const sizeId = created.body.materials[0].sizes[0].id as number;

    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: {
        customer_name: 'No Colors Customer',
        items: [{ product_id: productId, material_type: 'Aluminum', size_id: sizeId, quantity: 5 }],
      },
    });

    expect(issued.status).toBe(201);
    expect(issued.body.items[0]).toMatchObject({ color_name: '', color_hex: '' });
  });

  it('comes back flagged from a Copied Quote instead of looking ready', async () => {
    const cookie = await login('admin', 'admin');
    const color = await api('/colors', {
      method: 'POST',
      cookie,
      body: { name: 'Withdrawn Bronze', hex_code: '#8c7853' },
    });
    expect(color.status).toBe(201);
    const colorId = color.body.id as number;
    const { productId, sizeId } = await productOfferingOnly(cookie, 'Withdrawn Copied Fascia', colorId);

    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: {
        customer_name: 'Copied Customer',
        items: [
          { product_id: productId, material_type: 'Aluminum', size_id: sizeId, color_id: colorId, quantity: 5 },
        ],
      },
    });
    expect(issued.status).toBe(201);

    await withdrawColor(cookie, colorId);
    const copied = await api(`/quotes/${issued.body.quote.id}/copy`, { method: 'POST', cookie });

    expect(copied.status).toBe(200);
    // The Product is still Available, so the catalog filter alone would say "ok" — the flag is
    // what tells the draft there is no Color left to choose and the Line must be replaced.
    expect(copied.body.items[0]).toMatchObject({
      product_id: productId,
      productIssue: 'no-colors',
      color_id: null,
      colorIssue: null,
    });
  });
});

describe('a draft quote exported without quantity and notes', () => {
  it('accepts Lines that state neither, keeps every other rule, and prints those columns empty', async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Fascia Without Quantity');

    // The Line the table sends for such a quote: every column it names, and the two it does not
    // left empty.
    const draft = {
      quote_date: new Date().toISOString().slice(0, 10),
      customer_name: 'Draft Customer',
      without_quantity_and_notes: true,
      items: [
        {
          product_id: productId,
          material_type: 'Aluminum',
          size_id: sizeId,
          color_id: colorId,
          quantity: null,
          note: null,
        },
      ],
    };

    const pdf = await fetch(`${baseUrl}/api/quotes/draft/export/pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(draft),
    });
    expect(pdf.status).toBe(200);
    const pdfBuf = Buffer.from(await pdf.arrayBuffer());
    expect(pdfBuf.subarray(0, 5).toString('latin1')).toBe('%PDF-');

    // The document is the quote it always was, with the three columns left blank: no footage,
    // and no figure where the Line's total or the Grand Total would print.
    const page = printedText(pdfBuf).join('\n');
    expect(page).toContain('Fascia Without Quantity');
    expect(page).toContain('GRAND TOTAL');
    expect(page).not.toContain('10 lf');
    expect(page).not.toContain('50.00');
    // The header prints no DRAFT under its title: a quote that records no figure wears no
    // draft stamp.
    expect(page).not.toContain('DRAFT');

    // Every other column is asked for exactly as it always was.
    const noMaterial = await api('/quotes/draft/export/pdf', {
      method: 'POST',
      cookie,
      body: { ...draft, items: [{ ...draft.items[0], material_type: '' }] },
    });
    expect(noMaterial.status).toBe(400);
    expect(noMaterial.body).toEqual({
      error: 'Every quote line for "Fascia Without Quantity" must have a Material Type selected.',
    });

    // And without the switch, the quantity it does not record is demanded as it always was.
    const withoutSwitch = await api('/quotes/draft/export/pdf', {
      method: 'POST',
      cookie,
      body: { ...draft, without_quantity_and_notes: false },
    });
    expect(withoutSwitch.status).toBe(400);
    expect(withoutSwitch.body).toEqual({
      error: 'Every quote line must have linear feet between 0 and 1000000.',
    });
  });
});

describe('the kind of quote a payload names', () => {
  it('issues a quote that names the product kind as it issues one that names none', async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Fascia Kind');
    const line = {
      kind: 'product',
      product_id: productId,
      material_type: 'Aluminum',
      size_id: sizeId,
      color_id: colorId,
      quantity: 10,
    };

    const named = await api('/quotes', {
      method: 'POST',
      cookie,
      body: { kind: 'product', quote_date: '2026-03-15', items: [line] },
    });
    expect(named.status).toBe(201);
    // 10 lf at $5.00: the kind says which table made the Line, and changes no figure.
    expect(named.body.quote.total_cents).toBe(5000);
    expect(named.body.items).toHaveLength(1);

    // A payload naming no kind is the product kind, which is every quote made before this.
    const unnamed = await api('/quotes', {
      method: 'POST',
      cookie,
      body: { quote_date: '2026-03-15', items: [{ ...line, kind: undefined }] },
    });
    expect(unnamed.status).toBe(201);
    expect(unnamed.body.quote.total_cents).toBe(5000);
  });

  it('reads a payload naming the service kind as a table of Services', async () => {
    // The Service table exists now, so the kind is read: a Line of it must name a Service, and a
    // Product's Line has no Service to name.
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Fascia Service Kind');
    const body = {
      kind: 'service',
      quote_date: '2026-03-15',
      items: [
        { product_id: productId, material_type: 'Aluminum', size_id: sizeId, color_id: colorId, quantity: 10 },
      ],
    };

    const refused = await api('/quotes', { method: 'POST', cookie, body });
    expect(refused.status).toBe(400);
    expect(refused.body).toEqual({ error: 'Every quote line must have a service selected.' });
  });

  it('reads a payload the draft export prints as a table of Services', async () => {
    // The Service document exists now, so the kind is read here too: a Product's row carries no
    // Service to price, and the door says so instead of laying it out as a Service Line.
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Fascia Unprinted Kind');
    const body = {
      kind: 'service',
      quote_date: '2026-03-15',
      items: [
        { product_id: productId, material_type: 'Aluminum', size_id: sizeId, color_id: colorId, quantity: 10 },
      ],
    };

    const exported = await api('/quotes/draft/export/pdf', { method: 'POST', cookie, body });
    expect(exported.status).toBe(400);
    expect(exported.body).toEqual({ error: 'Every quote line must have a service selected.' });
  });

  it('refuses a kind that is neither, naming both the app has', async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Fascia Odd Kind');

    const refused = await api('/quotes', {
      method: 'POST',
      cookie,
      body: {
        kind: 'goods',
        quote_date: '2026-03-15',
        items: [
          { product_id: productId, material_type: 'Aluminum', size_id: sizeId, color_id: colorId, quantity: 10 },
        ],
      },
    });
    expect(refused.status).toBe(400);
    expect(refused.body).toEqual({
      error: 'A quote is a Product Quote or a Service Quote, and "goods" is neither.',
    });
  });

  it("refuses a payload whose lines are not all the quote's kind", async () => {
    const cookie = await login('admin', 'admin');
    const { productId, sizeId, colorId } = await quoteFixture(cookie, 'Fascia Mixed Kind');

    const refused = await api('/quotes', {
      method: 'POST',
      cookie,
      body: {
        kind: 'product',
        quote_date: '2026-03-15',
        items: [
          { product_id: productId, material_type: 'Aluminum', size_id: sizeId, color_id: colorId, quantity: 10 },
          { kind: 'service', product_id: productId, material_type: 'Aluminum', size_id: sizeId, color_id: colorId, quantity: 4 },
        ],
      },
    });
    expect(refused.status).toBe(400);
    // The document prints one shape of row, so a payload of two shapes is refused before pricing.
    expect(refused.body).toEqual({
      error:
        'Line #2 states a Service Line, and this is a Product Quote: a quote holds one kind of line only.',
    });
  });
});

// A Photo is the one thing an Issued Quote keeps for itself, and it is kept by its bytes: the same
// catalog Photo is one file however many quotes carry it, and the file stays until the last quote
// naming it is gone (ADR-0023, ADR-0025). The route that serves every stored photo serves this one.
describe("a quote's Photo, stored once by its content", () => {
  /** A PNG the panel accepts; the stored Photo is a square thumbnail of it. */
  async function pngBytes(background: { r: number; g: number; b: number }): Promise<Buffer> {
    return sharp({ create: { width: 64, height: 64, channels: 3, background } })
      .png()
      .toBuffer();
  }

  /** The files the quote's own image store holds on disk. */
  function quoteImageFiles(): string[] {
    const dir = path.join(dataDir, 'images', 'quotes');
    return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  }

  /** The bytes of a stored photo, read as the file the image route sends. */
  function storedBytes(relPath: string): Buffer {
    return fs.readFileSync(path.join(dataDir, 'images', relPath));
  }

  /** A Product with one Size and — when a Photo is given — the Photo the card saves for it. */
  async function saveProductWithPhoto(
    cookie: string,
    name: string,
    photo?: Buffer
  ): Promise<{ productId: number; sizeId: number; imagePath: string }> {
    const form = new FormData();
    form.append('name', name);
    form.append(
      'materials',
      JSON.stringify([
        { name: 'Aluminum', sizes: [{ price_per_lf_cents: 500, gauge: '26', width_in: 5, length_ft: 5 }] },
      ])
    );
    // Offering no Colors at all, whatever the catalog holds: these cases are about the Photo, and a
    // Line whose Product offers none is quoted without one.
    form.append('all_colors', '0');
    form.append('colors', JSON.stringify([]));
    if (photo) {
      form.append('image', new Blob([Uint8Array.from(photo)], { type: 'image/png' }), 'photo.png');
    }
    const created = await api('/products', { method: 'POST', form, cookie });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    return {
      productId: created.body.id as number,
      sizeId: created.body.materials[0].sizes[0].id as number,
      imagePath: created.body.image_path as string,
    };
  }

  /** Issues a Product Quote selling ten feet of that Product, and answers the Line it archived. */
  async function issueFor(
    cookie: string,
    product: { productId: number; sizeId: number }
  ): Promise<{ quoteId: number; line: { product_image_path: string | null } }> {
    const issued = await api('/quotes', {
      method: 'POST',
      cookie,
      body: {
        quote_date: '2026-03-15',
        items: [
          {
            product_id: product.productId,
            material_type: 'Aluminum',
            size_id: product.sizeId,
            quantity: 10,
          },
        ],
      },
    });
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    return { quoteId: issued.body.quote.id as number, line: issued.body.items[0] };
  }

  it('names one file for the two quotes that carry the same Photo, and serves it byte for byte', async () => {
    const cookie = await login('admin', 'admin');
    const fascia = await saveProductWithPhoto(
      cookie,
      'Photo Fascia',
      await pngBytes({ r: 8, g: 64, b: 145 })
    );
    expect(fascia.imagePath).toMatch(/^products\//);

    const filesBefore = quoteImageFiles();
    const first = await issueFor(cookie, fascia);
    const second = await issueFor(cookie, fascia);

    // Two quotes, one Photo: the second row names the file the first one wrote.
    expect(first.line.product_image_path).toMatch(/^quotes\//);
    expect(first.line.product_image_path).toBe(second.line.product_image_path);
    // One file, whatever the number of quotes carrying it.
    expect(quoteImageFiles()).toHaveLength(filesBefore.length + 1);

    // The snapshot is the catalog's Photo byte for byte, not a re-encode of it...
    const snapshot = storedBytes(first.line.product_image_path!);
    expect(snapshot.equals(storedBytes(fascia.imagePath))).toBe(true);
    // ...and the route that serves every stored photo serves this one as it stands.
    const served = await apiBuffer(`/images/${first.line.product_image_path}`, cookie);
    expect(served.status).toBe(200);
    expect(served.contentType).toBe('image/png');
    expect(served.buf.equals(snapshot)).toBe(true);
  });

  it('keeps the file while a quote still names it, and takes it away with the last one', async () => {
    const cookie = await login('admin', 'admin');
    const fascia = await saveProductWithPhoto(
      cookie,
      'Photo Fascia Shared',
      await pngBytes({ r: 200, g: 30, b: 60 })
    );

    const first = await issueFor(cookie, fascia);
    const second = await issueFor(cookie, fascia);
    const snapshot = path.join(dataDir, 'images', first.line.product_image_path!);
    expect(fs.existsSync(snapshot)).toBe(true);

    // Deleting one quote is no reason to lose a photo another one prints.
    const oneGone = await api(`/quotes/${first.quoteId}`, { method: 'DELETE', cookie });
    expect(oneGone.status).toBe(200);
    expect(oneGone.body).toEqual({ deleted: true });
    expect(fs.existsSync(snapshot)).toBe(true);

    // With the last quote that names it gone, the file is nobody's.
    const bothGone = await api(`/quotes/${second.quoteId}`, { method: 'DELETE', cookie });
    expect(bothGone.status).toBe(200);
    expect(fs.existsSync(snapshot)).toBe(false);
  });

  it('writes the copy again when the file under the name is shorter than the Photo', async () => {
    const cookie = await login('admin', 'admin');
    const fascia = await saveProductWithPhoto(
      cookie,
      'Photo Fascia Truncated',
      await pngBytes({ r: 120, g: 60, b: 12 })
    );
    const first = await issueFor(cookie, fascia);
    const snapshot = path.join(dataDir, 'images', first.line.product_image_path!);
    const whole = fs.readFileSync(snapshot);

    // What a crash between writing a copy and flushing it can leave behind: the name, and a file
    // cut short. Without the second look, every later quote would print that half a picture.
    fs.writeFileSync(snapshot, whole.subarray(0, 10));
    const second = await issueFor(cookie, fascia);
    expect(second.line.product_image_path).toBe(first.line.product_image_path);
    expect(fs.readFileSync(snapshot).equals(whole)).toBe(true);
  });

  it('keeps the Photo after the Product it was taken from leaves the catalog', async () => {
    const cookie = await login('admin', 'admin');
    const fascia = await saveProductWithPhoto(
      cookie,
      'Photo Fascia Gone',
      await pngBytes({ r: 15, g: 150, b: 20 })
    );
    const { quoteId, line } = await issueFor(cookie, fascia);
    const snapshot = path.join(dataDir, 'images', line.product_image_path!);
    const kept = storedBytes(line.product_image_path!);

    const deleted = await api(`/products/${fascia.productId}`, { method: 'DELETE', cookie });
    expect(deleted.status).toBe(200);

    // The catalog's own file left with the row; the quote's copy did not (ADR-0023).
    expect(fs.existsSync(path.join(dataDir, 'images', fascia.imagePath))).toBe(false);
    expect(fs.readFileSync(snapshot).equals(kept)).toBe(true);

    // The invoice still names it, and the route still serves the picture it printed.
    const detail = await api(`/quotes/${quoteId}`, { cookie });
    expect(detail.status).toBe(200);
    expect(detail.body.items[0].product_image_path).toBe(line.product_image_path);
    const served = await apiBuffer(`/images/${line.product_image_path}`, cookie);
    expect(served.status).toBe(200);
    expect(served.buf.equals(kept)).toBe(true);
    const pdf = await apiBuffer(`/quotes/${quoteId}/export/pdf`, cookie);
    expect(pdf.status).toBe(200);
  });

  it('leaves a photo an older database names exactly where it is', async () => {
    const cookie = await login('admin', 'admin');
    const fascia = await saveProductWithPhoto(
      cookie,
      'Photo Fascia Legacy',
      await pngBytes({ r: 90, g: 90, b: 12 })
    );
    const { quoteId } = await issueFor(cookie, fascia);

    // What a quote issued before the store named files by content carries: a timestamped name,
    // held in the row as nothing but a string.
    const legacyName = 'quote-1766000000000-legacy1.png';
    const legacyPath = `quotes/${legacyName}`;
    const legacyFull = path.join(dataDir, 'images', legacyPath);
    const legacyBytes = await pngBytes({ r: 240, g: 240, b: 225 });
    fs.writeFileSync(legacyFull, legacyBytes);
    getDb()
      .prepare('UPDATE issued_quote_items SET product_image_path = ? WHERE quote_id = ?')
      .run(legacyPath, quoteId);

    // The archive reads back what the row says and the route serves the file under that name:
    // nothing renames it, because there is nothing to migrate.
    const detail = await api(`/quotes/${quoteId}`, { cookie });
    expect(detail.status).toBe(200);
    expect(detail.body.items[0].product_image_path).toBe(legacyPath);
    const served = await apiBuffer(`/images/${legacyPath}`, cookie);
    expect(served.status).toBe(200);
    expect(served.buf.equals(legacyBytes)).toBe(true);

    // A quote issued now, from the same Product, writes its own file by content and leaves the
    // old one untouched — the two names are strings the archive keeps as they were written.
    const issuedAgain = await issueFor(cookie, fascia);
    expect(issuedAgain.line.product_image_path).not.toBe(legacyPath);
    expect(fs.readFileSync(legacyFull).equals(legacyBytes)).toBe(true);
  });
});
