// Integration test for the Status an Issued Quote carries: a quote is issued Pending, the
// seller records the customer's answer from the Issued Quotes table, and the answer reads
// back wherever the quote is listed or opened. Served by the real auth, catalog and quote
// routers on an ephemeral port against a throwaway data directory.

import { describe, expect, it } from 'vitest';
import { EMPTY_USER_PERMISSIONS } from '../../shared/permissions.ts';
import { todayIsoDate } from '../../shared/format.ts';
import { startTestApp } from './testServer.ts';

const { api, login } = await startTestApp({
  label: 'adelco-quote-status-',
  routers: async () => {
    const { createCatalogRouter } = await import('./catalogRoutes.ts');
    const { createQuoteRouter } = await import('./quoteRoutes.ts');
    return [createCatalogRouter(), createQuoteRouter()];
  },
});

/** Issues one quote selling one Size of one Product, returning it as the archive reads it. */
async function issueQuote(
  cookie: string,
  name: string
): Promise<{ id: number; quote_number: string; status: string }> {
  const color = await api('/colors', {
    method: 'POST',
    cookie,
    body: { name: `${name} Color`, hex_code: '#555555' },
  });
  expect(color.status).toBe(201);

  const form = new FormData();
  form.append('name', name);
  form.append(
    'materials',
    JSON.stringify([
      {
        name: 'Aluminum',
        sizes: [{ price_per_lf_cents: 500, gauge: '26', width_in: 5, length_ft: 5 }],
      },
    ])
  );
  const created = await api('/products', { method: 'POST', form, cookie });
  expect(created.status).toBe(201);

  const issued = await api('/quotes', {
    method: 'POST',
    cookie,
    body: {
      quote_date: new Date().toISOString().slice(0, 10),
      customer_name: 'Test Customer',
      items: [
        {
          product_id: created.body.id as number,
          material_type: 'Aluminum',
          size_id: created.body.materials[0].sizes[0].id as number,
          color_id: color.body.id as number,
          quantity: 10,
        },
      ],
    },
  });
  expect(issued.status).toBe(201);
  return issued.body.quote as { id: number; quote_number: string; status: string };
}

describe("an Issued Quote's Status", () => {
  it('issues Pending, and lists and reads back with that Status', async () => {
    const adminCookie = await login('admin', 'admin');
    const quote = await issueQuote(adminCookie, 'Fascia');

    // The quote opens awaiting the customer's answer, and every read says so.
    expect(quote.status).toBe('pending');

    const listed = await api('/quotes', { cookie: adminCookie });
    expect(listed.status).toBe(200);
    expect(listed.body.find((q: { id: number }) => q.id === quote.id).status).toBe('pending');

    const detail = await api(`/quotes/${quote.id}`, { cookie: adminCookie });
    expect(detail.status).toBe(200);
    expect(detail.body.quote.status).toBe('pending');
  });

  it('records the customer’s answer, and every read carries it', async () => {
    const adminCookie = await login('admin', 'admin');
    const quote = await issueQuote(adminCookie, 'Downpipes');

    const accepted = await api(`/quotes/${quote.id}/status`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { status: 'accepted' },
    });
    expect(accepted.status).toBe(200);
    // The row answers whole, as the availability switch does.
    expect(accepted.body).toMatchObject({ id: quote.id, status: 'accepted' });
    expect(accepted.body.quote_number).toBe(quote.quote_number);

    const detail = await api(`/quotes/${quote.id}`, { cookie: adminCookie });
    expect(detail.body.quote.status).toBe('accepted');

    // The answer can change as the customer changes their mind, and the list agrees.
    const declined = await api(`/quotes/${quote.id}/status`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { status: 'declined' },
    });
    expect(declined.status).toBe(200);
    expect(declined.body.status).toBe('declined');

    const listed = await api('/quotes', { cookie: adminCookie });
    expect(listed.body.find((q: { id: number }) => q.id === quote.id).status).toBe('declined');
  });

  it('refuses a status that is not one of the three, and leaves the row as it was', async () => {
    const adminCookie = await login('admin', 'admin');
    const quote = await issueQuote(adminCookie, 'Soffit');

    // A near-miss is refused rather than coerced: a typo must not silently write a state the
    // table cannot show, and a field sent as something else is not read as an absent one.
    for (const body of [
      { status: 'done' },
      { status: 'Accepted' },
      { status: null },
      { status: 1 },
      {},
    ]) {
      const refused = await api(`/quotes/${quote.id}/status`, {
        method: 'PATCH',
        cookie: adminCookie,
        body,
      });
      expect(refused.status, `body ${JSON.stringify(body)}`).toBe(400);
    }

    const detail = await api(`/quotes/${quote.id}`, { cookie: adminCookie });
    expect(detail.body.quote.status).toBe('pending');
  });

  it('refuses a quote that does not exist, and an id that is not one', async () => {
    const adminCookie = await login('admin', 'admin');

    const missing = await api('/quotes/999999/status', {
      method: 'PATCH',
      cookie: adminCookie,
      body: { status: 'accepted' },
    });
    expect(missing.status).toBe(404);

    const malformed = await api('/quotes/abc/status', {
      method: 'PATCH',
      cookie: adminCookie,
      body: { status: 'accepted' },
    });
    expect(malformed.status).toBe(400);
  });

  it('refuses a user who may view the register but not manage it', async () => {
    const adminCookie = await login('admin', 'admin');
    const quote = await issueQuote(adminCookie, 'Gutter');

    const created = await api('/admin/users', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        username: 'viewer',
        display_name: 'Viewer',
        password: 'viewer-password-123',
        role: 'user',
        permissions: { ...EMPTY_USER_PERMISSIONS, issued_quotes_view: true },
      },
    });
    expect(created.status).toBe(201);
    const viewerCookie = await login('viewer', 'viewer-password-123');

    // The register reads, but the outcome is written by those who manage it.
    expect((await api('/quotes', { cookie: viewerCookie })).status).toBe(200);
    const refused = await api(`/quotes/${quote.id}/status`, {
      method: 'PATCH',
      cookie: viewerCookie,
      body: { status: 'accepted' },
    });
    expect(refused.status).toBe(403);

    const detail = await api(`/quotes/${quote.id}`, { cookie: adminCookie });
    expect(detail.body.quote.status).toBe('pending');
  });

  it('marks a quote Finished with today as its Completed Date, and takes the date back out when the Status leaves Finished', async () => {
    const adminCookie = await login('admin', 'admin');
    const quote = await issueQuote(adminCookie, 'Flashing');

    // The moment the seller records Finished, the work is done as of today.
    const finished = await api(`/quotes/${quote.id}/status`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { status: 'finished' },
    });
    expect(finished.status).toBe(200);
    expect(finished.body.status).toBe('finished');
    expect(finished.body.finished_date).toBe(todayIsoDate());

    const detail = await api(`/quotes/${quote.id}`, { cookie: adminCookie });
    expect(detail.body.quote.finished_date).toBe(todayIsoDate());

    // Any other Status takes the date back out: a quote not Finished has no day the work
    // was done, and every read agrees.
    const accepted = await api(`/quotes/${quote.id}/status`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { status: 'accepted' },
    });
    expect(accepted.status).toBe(200);
    expect(accepted.body.finished_date).toBeNull();

    const listed = await api('/quotes', { cookie: adminCookie });
    const row = listed.body.find((q: { id: number }) => q.id === quote.id);
    expect(row.status).toBe('accepted');
    expect(row.finished_date).toBeNull();
  });

  it('leaves a hand-corrected Completed Date alone when Finished is written twice', async () => {
    const adminCookie = await login('admin', 'admin');
    const quote = await issueQuote(adminCookie, 'Trim');

    await api(`/quotes/${quote.id}/status`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { status: 'finished' },
    });
    const corrected = await api(`/quotes/${quote.id}/finished-date`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { finished_date: '2026-03-10' },
    });
    expect(corrected.status).toBe(200);
    expect(corrected.body.finished_date).toBe('2026-03-10');

    // Re-marking the quote Finished must not clobber the date the seller corrected by hand.
    const again = await api(`/quotes/${quote.id}/status`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { status: 'finished' },
    });
    expect(again.status).toBe(200);
    expect(again.body.finished_date).toBe('2026-03-10');
  });

  it('writes a corrected Completed Date only on a Finished quote, and reads the date strictly', async () => {
    const adminCookie = await login('admin', 'admin');
    const quote = await issueQuote(adminCookie, 'Cap');

    // A quote still awaiting an answer has no day the work was done.
    const notFinished = await api(`/quotes/${quote.id}/finished-date`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { finished_date: '2026-03-10' },
    });
    expect(notFinished.status).toBe(400);

    await api(`/quotes/${quote.id}/status`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { status: 'finished' },
    });

    // A near-miss is refused rather than coerced, and an absent field is not read as today.
    for (const body of [
      { finished_date: '10.03.2026' },
      { finished_date: '2026-02-30' },
      { finished_date: 'Accepted' },
      { finished_date: null },
      { finished_date: 20260310 },
      {},
    ]) {
      const refused = await api(`/quotes/${quote.id}/finished-date`, {
        method: 'PATCH',
        cookie: adminCookie,
        body,
      });
      expect(refused.status, `body ${JSON.stringify(body)}`).toBe(400);
    }

    // The stored date still stands after every refusal.
    const detail = await api(`/quotes/${quote.id}`, { cookie: adminCookie });
    expect(detail.body.quote.finished_date).toBe(todayIsoDate());

    const missing = await api('/quotes/999999/finished-date', {
      method: 'PATCH',
      cookie: adminCookie,
      body: { finished_date: '2026-03-10' },
    });
    expect(missing.status).toBe(404);

    const malformed = await api('/quotes/abc/finished-date', {
      method: 'PATCH',
      cookie: adminCookie,
      body: { finished_date: '2026-03-10' },
    });
    expect(malformed.status).toBe(400);
  });

  it('refuses a Completed Date write from a user who may view the register but not manage it', async () => {
    const adminCookie = await login('admin', 'admin');
    const quote = await issueQuote(adminCookie, 'Screen');

    await api(`/quotes/${quote.id}/status`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { status: 'finished' },
    });

    const created = await api('/admin/users', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        username: 'viewer2',
        display_name: 'Viewer Two',
        password: 'viewer-password-123',
        role: 'user',
        permissions: { ...EMPTY_USER_PERMISSIONS, issued_quotes_view: true },
      },
    });
    expect(created.status).toBe(201);
    const viewerCookie = await login('viewer2', 'viewer-password-123');

    const refused = await api(`/quotes/${quote.id}/finished-date`, {
      method: 'PATCH',
      cookie: viewerCookie,
      body: { finished_date: '2026-03-10' },
    });
    expect(refused.status).toBe(403);

    const detail = await api(`/quotes/${quote.id}`, { cookie: adminCookie });
    expect(detail.body.quote.finished_date).toBe(todayIsoDate());
  });
});
