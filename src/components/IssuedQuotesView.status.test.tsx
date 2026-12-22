/**
 * @vitest-environment jsdom
 *
 * The Issued Quotes list's Status column: each quote wears its outcome as a badge, clicking it
 * lists all three outcomes with the current one marked, and choosing another writes it through
 * the API and shows it as soon as the server answers.
 */

import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IssuedQuote } from '../types';
import { IssuedQuotesView } from './IssuedQuotesView';

const { apiFetchMock, downloadMock } = vi.hoisted(() => ({
  apiFetchMock: vi.fn(),
  downloadMock: vi.fn(),
}));
vi.mock('../utils/api', () => ({
  apiFetch: apiFetchMock,
  downloadProtectedFile: downloadMock,
}));

afterEach(() => {
  cleanup();
  apiFetchMock.mockReset();
});

function quote(over: Partial<IssuedQuote> & Pick<IssuedQuote, 'id' | 'quote_number'>): IssuedQuote {
  return {
    quote_date: '2026-03-15',
    customer_name: null,
    customer_address: null,
    seller_name: null,
    down_payment_pct: null,
    senior_discount_pct: null,
    total_cents: 0,
    status: 'pending',
    created_by: 'admin',
    created_at: '2026-03-15T12:00:00.000Z',
    ...over,
  };
}

/** The list answers with these rows; a PATCH answers with the row carrying the status sent. */
function mockApi(rows: IssuedQuote[]) {
  apiFetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      const { status } = JSON.parse(String(init.body)) as { status: string };
      const row = rows.find((r) => url.includes(`/quotes/${r.id}/`));
      return Promise.resolve({ ok: true, json: async () => ({ ...row, status }) });
    }
    return Promise.resolve({ ok: true, json: async () => rows });
  });
}

function renderView(onNotify = vi.fn(), canManage = true) {
  render(
    <IssuedQuotesView
      onOpenQuoteDetail={vi.fn()}
      onCopyToNewQuote={vi.fn()}
      onStartNewQuote={vi.fn()}
      onNotify={onNotify}
      refreshSignal={0}
      canManage={canManage}
    />
  );
  return onNotify;
}

/** The badge button of one quote's Status cell. */
function statusButton(quoteNumber: string) {
  return screen.getByRole('button', { name: new RegExp(`Status of quote ${quoteNumber}`) });
}

describe("the Issued Quotes list's Status column", () => {
  it('shows each quote at its stored Status, in its own shade', async () => {
    mockApi([
      quote({ id: 1, quote_number: 'A1B2C', status: 'accepted' }),
      quote({ id: 2, quote_number: 'D3E4F', status: 'pending' }),
      quote({ id: 3, quote_number: 'G5H6J', status: 'declined' }),
    ]);
    renderView();

    const accepted = await screen.findByText('Accepted');
    expect(accepted.className).toContain('ui-badge-accepted');
    expect(screen.getByText('Pending').className).toContain('ui-badge-pending');
    expect(screen.getByText('Declined').className).toContain('ui-badge-declined');
  });

  it('lists all three outcomes when the badge is clicked, the current one marked', async () => {
    mockApi([quote({ id: 1, quote_number: 'A1B2C', status: 'pending' })]);
    renderView();

    fireEvent.click(await screen.findByRole('button', { name: /Status of quote A1B2C/ }));

    const listbox = screen.getByRole('listbox', { name: 'Status of quote A1B2C' });
    const options = within(listbox).getAllByRole('option');
    expect(options).toHaveLength(3);
    const byName = (name: string) =>
      within(listbox).getByRole('option', { name: new RegExp(name) });
    expect(byName('Accepted').getAttribute('aria-selected')).toBe('false');
    expect(byName('Pending').getAttribute('aria-selected')).toBe('true');
    expect(byName('Declined').getAttribute('aria-selected')).toBe('false');
  });

  it('writes a chosen outcome through the API and shows it when the server answers', async () => {
    const rows = [quote({ id: 1, quote_number: 'A1B2C', status: 'pending' })];
    mockApi(rows);
    const onNotify = renderView();

    fireEvent.click(await screen.findByRole('button', { name: /Status of quote A1B2C/ }));
    const listbox = screen.getByRole('listbox');
    fireEvent.click(within(listbox).getByRole('option', { name: /Accepted/ }));

    // The write goes to the quote's own endpoint, naming the outcome chosen.
    expect(apiFetchMock).toHaveBeenCalledWith(
      '/api/quotes/1/status',
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ status: 'accepted' }) })
    );

    // The row shows the answer as soon as it lands, and the picker closes.
    const badge = await screen.findByRole('button', { name: /Status of quote A1B2C: Accepted/ });
    expect(badge.className).toContain('ui-badge-accepted');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onNotify).toHaveBeenCalledWith('success', 'Quote A1B2C marked Accepted.');
  });

  it('keeps the badge as it was and says so when the write fails', async () => {
    const rows = [quote({ id: 1, quote_number: 'A1B2C', status: 'pending' })];
    apiFetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        return Promise.resolve({
          ok: false,
          json: async () => ({ error: 'Status write refused.' }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => rows });
    });
    const onNotify = renderView();

    fireEvent.click(await screen.findByRole('button', { name: /Status of quote A1B2C/ }));
    fireEvent.click(
      within(screen.getByRole('listbox')).getByRole('option', { name: /Declined/ })
    );

    await act(async () => {});
    expect(onNotify).toHaveBeenCalledWith('error', 'Status write refused.');
    // The stored outcome still stands, and the badge still says so.
    expect(
      screen.getByRole('button', { name: /Status of quote A1B2C: Pending/ }).className
    ).toContain('ui-badge-pending');
  });

  it('closes the picker on Escape and on a click away', async () => {
    mockApi([quote({ id: 1, quote_number: 'A1B2C', status: 'pending' })]);
    renderView();

    fireEvent.click(await screen.findByRole('button', { name: /Status of quote A1B2C/ }));
    expect(screen.getByRole('listbox')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();

    fireEvent.click(statusButton('A1B2C'));
    expect(screen.getByRole('listbox')).toBeTruthy();
    fireEvent.click(document.querySelector('.fixed.inset-0') as HTMLElement);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('shows a plain badge to a user who may view the register but not manage it', async () => {
    mockApi([quote({ id: 1, quote_number: 'A1B2C', status: 'declined' })]);
    renderView(vi.fn(), false);

    const badge = await screen.findByText('Declined');
    expect(badge.tagName).toBe('SPAN');
    fireEvent.click(badge);
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
