// Integration test for the Issued Quotes list's Completed Date sort: the column's header sends
// sortBy=finished_date, and the list answers the dated rows in the chosen direction with the
// rows that carry no date gathered at the foot, in either direction. Served by the real auth
// and quote routers on an ephemeral port against a throwaway data directory.

import { describe, expect, it } from 'vitest';
import { startTestApp } from './testServer.ts';

const { api, getDb, login } = await startTestApp({
  label: 'adelco-quote-sort-',
  routers: async () => {
    const { createQuoteRouter } = await import('./quoteRoutes.ts');
    return [createQuoteRouter()];
  },
});

describe('the Issued Quotes list sorted by Completed Date', () => {
  it('orders the dated rows by the date and gathers the undated at the foot, both ways', async () => {
    const cookie = await login('admin', 'admin');
    const insert = getDb().prepare(
      `INSERT INTO issued_quotes (quote_number, quote_date, total_cents, status, finished_date, created_by, created_at)
       VALUES (?, ?, 0, ?, ?, 'admin', ?)`
    );
    insert.run('SORT-A', '2026-01-01', 'finished', '2026-03-01', '2026-01-01T00:00:00.000Z');
    insert.run('SORT-B', '2026-01-02', 'finished', '2026-01-15', '2026-01-02T00:00:00.000Z');
    insert.run('SORT-C', '2026-01-03', 'pending', null, '2026-01-03T00:00:00.000Z');

    const numbers = (body: unknown) =>
      (body as { quote_number: string }[]).map((q) => q.quote_number);

    // Newest completed first; the quote with no Completed Date sits beneath them all.
    const desc = await api('/quotes?sortBy=finished_date&sortDir=DESC', { cookie });
    expect(desc.status).toBe(200);
    expect(numbers(desc.body)).toEqual(['SORT-A', 'SORT-B', 'SORT-C']);

    // Oldest first, and the undated row still last rather than leading the table.
    const asc = await api('/quotes?sortBy=finished_date&sortDir=ASC', { cookie });
    expect(asc.status).toBe(200);
    expect(numbers(asc.body)).toEqual(['SORT-B', 'SORT-A', 'SORT-C']);
  });
});
