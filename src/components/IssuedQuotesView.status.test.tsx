/**
 * @vitest-environment jsdom
 *
 * The Issued Quotes list's Status column: each quote wears its outcome as a badge, clicking it
 * lists all four outcomes with the current one marked, and choosing another writes it through
 * the API and shows it as soon as the server answers. Beside it, the Completed Date column
 * carries the day the work was done — written the moment a quote is marked Finished, and
 * corrected in place by clicking the date — and keeps only its placeholder dash while no date
 * is set.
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
    finished_date: null,
    created_by: 'admin',
    created_at: '2026-03-15T12:00:00.000Z',
    ...over,
  };
}

/** The list answers with these rows; a PATCH answers with the row carrying what was sent. */
function mockApi(rows: IssuedQuote[]) {
  apiFetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body)) as {
        status?: string;
        finished_date?: string;
      };
      const row = rows.find((r) => url.includes(`/quotes/${r.id}/`));
      return Promise.resolve({
        ok: true,
        json: async () => ({
          ...row,
          ...(body.status !== undefined ? { status: body.status } : {}),
          ...(body.finished_date !== undefined ? { finished_date: body.finished_date } : {}),
        }),
      });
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
      quote({ id: 4, quote_number: 'K7M8N', status: 'finished', finished_date: '2026-03-20' }),
    ]);
    renderView();

    const accepted = await screen.findByText('Accepted');
    expect(accepted.className).toContain('ui-badge-accepted');
    expect(screen.getByText('Pending').className).toContain('ui-badge-pending');
    expect(screen.getByText('Declined').className).toContain('ui-badge-declined');
    expect(screen.getByText('Finished').className).toContain('ui-badge-finished');
  });

  it('shows a chevron and change hint on the editable badge, and turns the chevron while open', async () => {
    mockApi([quote({ id: 1, quote_number: 'A1B2C', status: 'pending' })]);
    renderView();

    const button = await screen.findByRole('button', {
      name: /Status of quote A1B2C: Pending/,
    });
    const chevron = button.querySelector('svg')!;
    expect(button).toHaveAttribute('title', 'Click to change status');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(chevron.getAttribute('aria-hidden')).toBe('true');
    expect(chevron.getAttribute('class')).not.toContain('rotate-180');

    fireEvent.click(button);

    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(chevron.getAttribute('class')).toContain('rotate-180');
  });

  it('lists all four outcomes when the badge is clicked, the current one marked', async () => {
    mockApi([quote({ id: 1, quote_number: 'A1B2C', status: 'pending' })]);
    renderView();

    fireEvent.click(await screen.findByRole('button', { name: /Status of quote A1B2C/ }));

    const listbox = screen.getByRole('listbox', { name: 'Status of quote A1B2C' });
    const options = within(listbox).getAllByRole('option');
    expect(options).toHaveLength(4);
    const byName = (name: string) =>
      within(listbox).getByRole('option', { name: new RegExp(name) });
    expect(byName('Accepted').getAttribute('aria-selected')).toBe('false');
    expect(byName('Pending').getAttribute('aria-selected')).toBe('true');
    expect(byName('Declined').getAttribute('aria-selected')).toBe('false');
    expect(byName('Finished').getAttribute('aria-selected')).toBe('false');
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

  it('shows the Completed Date the status write answers with, and clears it when the Status leaves Finished', async () => {
    const rows = [quote({ id: 1, quote_number: 'A1B2C', status: 'pending' })];
    // The server answers whole rows: Finished comes back with today's date, Accepted with none.
    apiFetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        const { status } = JSON.parse(String(init.body)) as { status: string };
        return Promise.resolve({
          ok: true,
          json: async () => ({
            ...rows[0],
            status,
            finished_date: status === 'finished' ? '2026-03-22' : null,
          }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => rows });
    });
    renderView();

    // No Completed Date control while the quote awaits an answer — only the placeholder dash.
    expect(screen.queryByLabelText(/Completed date of quote A1B2C/)).toBeNull();

    fireEvent.click(await screen.findByRole('button', { name: /Status of quote A1B2C/ }));
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: /Finished/ }));

    // The date the server wrote shows in the column beside the issue date.
    const dateButton = await screen.findByRole('button', {
      name: /Completed date of quote A1B2C: 2026-03-22/,
    });
    expect(dateButton.textContent).toBe('2026-03-22');

    // Leaving Finished takes the date back out of the row.
    fireEvent.click(screen.getByRole('button', { name: /Status of quote A1B2C: Finished/ }));
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: /Accepted/ }));
    await screen.findByRole('button', { name: /Status of quote A1B2C: Accepted/ });
    expect(screen.queryByLabelText(/Completed date of quote A1B2C/)).toBeNull();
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
    expect(badge.querySelector('svg')).toBeNull();
    fireEvent.click(badge);
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});

describe("the Issued Quotes list's Completed Date column", () => {
  it('shows the date only on a Finished quote, as plain text to a reader', async () => {
    mockApi([
      quote({ id: 1, quote_number: 'A1B2C', status: 'finished', finished_date: '2026-03-20' }),
      quote({ id: 2, quote_number: 'D3E4F', status: 'accepted' }),
    ]);
    renderView(vi.fn(), false);

    // The Finished quote carries its day; the Accepted one carries only the placeholder dash.
    const date = await screen.findByText('2026-03-20');
    expect(date.tagName).toBe('SPAN');
    expect(screen.queryByLabelText(/Completed date of quote D3E4F/)).toBeNull();
    expect(screen.getByText('—')).toBeInTheDocument();
    // A reader cannot open the editor.
    fireEvent.click(date);
    expect(screen.queryByLabelText('Completed date of quote A1B2C')).toBeNull();
  });

  it('sorts the list by Completed Date from its header, newest first, then oldest', async () => {
    mockApi([quote({ id: 1, quote_number: 'A1B2C', status: 'pending' })]);
    renderView();

    // The header joins the other sortable names: a click re-reads the list by the new key.
    fireEvent.click(await screen.findByRole('button', { name: 'Completed Date' }));
    await act(async () => {});
    expect(apiFetchMock).toHaveBeenCalledWith(
      expect.stringContaining('sortBy=finished_date&sortDir=DESC')
    );

    // A second click turns the direction around, as the other headers do.
    fireEvent.click(screen.getByRole('button', { name: 'Completed Date' }));
    await act(async () => {});
    expect(apiFetchMock).toHaveBeenCalledWith(
      expect.stringContaining('sortBy=finished_date&sortDir=ASC')
    );
  });

  it('turns the date into a picker on click and writes a chosen day through the API', async () => {
    const rows = [
      quote({ id: 1, quote_number: 'A1B2C', status: 'finished', finished_date: '2026-03-20' }),
    ];
    mockApi(rows);
    const onNotify = renderView();

    fireEvent.click(
      await screen.findByRole('button', { name: /Completed date of quote A1B2C: 2026-03-20/ })
    );

    // The cell is now a date input holding the stored day.
    const input = screen.getByLabelText('Completed date of quote A1B2C') as HTMLInputElement;
    expect(input.tagName).toBe('INPUT');
    expect(input.type).toBe('date');
    expect(input.value).toBe('2026-03-20');

    fireEvent.change(input, { target: { value: '2026-03-10' } });

    // The write goes to the quote's own finished-date endpoint, naming the day chosen.
    expect(apiFetchMock).toHaveBeenCalledWith(
      '/api/quotes/1/finished-date',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ finished_date: '2026-03-10' }),
      })
    );

    // The cell closes and shows the day the server answered with.
    const button = await screen.findByRole('button', {
      name: /Completed date of quote A1B2C: 2026-03-10/,
    });
    expect(button.textContent).toBe('2026-03-10');
    expect(screen.queryByLabelText('Completed date of quote A1B2C')).toBeNull();
    expect(onNotify).toHaveBeenCalledWith(
      'success',
      'Quote A1B2C completed date set to 2026-03-10.'
    );
  });

  it('writes nothing for a half-typed date, and closes on Escape or a click away', async () => {
    const rows = [
      quote({ id: 1, quote_number: 'A1B2C', status: 'finished', finished_date: '2026-03-20' }),
    ];
    mockApi(rows);
    renderView();

    fireEvent.click(
      await screen.findByRole('button', { name: /Completed date of quote A1B2C: 2026-03-20/ })
    );
    const input = screen.getByLabelText('Completed date of quote A1B2C');

    // A partial date is not a day: no write goes out.
    fireEvent.change(input, { target: { value: '' } });
    expect(apiFetchMock).not.toHaveBeenCalledWith(
      '/api/quotes/1/finished-date',
      expect.anything()
    );

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByLabelText('Completed date of quote A1B2C')).toBeNull();

    // Reopened, a click away closes it just the same, still writing nothing.
    fireEvent.click(
      screen.getByRole('button', { name: /Completed date of quote A1B2C: 2026-03-20/ })
    );
    const again = screen.getByLabelText('Completed date of quote A1B2C');
    fireEvent.blur(again);
    expect(screen.queryByLabelText('Completed date of quote A1B2C')).toBeNull();
    expect(apiFetchMock).not.toHaveBeenCalledWith(
      '/api/quotes/1/finished-date',
      expect.anything()
    );
  });

  it('keeps the stored date and says so when the write fails', async () => {
    const rows = [
      quote({ id: 1, quote_number: 'A1B2C', status: 'finished', finished_date: '2026-03-20' }),
    ];
    apiFetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        return Promise.resolve({
          ok: false,
          json: async () => ({ error: 'Completed date write refused.' }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => rows });
    });
    const onNotify = renderView();

    fireEvent.click(
      await screen.findByRole('button', { name: /Completed date of quote A1B2C: 2026-03-20/ })
    );
    fireEvent.change(screen.getByLabelText('Completed date of quote A1B2C'), {
      target: { value: '2026-03-10' },
    });

    await act(async () => {});
    expect(onNotify).toHaveBeenCalledWith('error', 'Completed date write refused.');
    // The stored date still stands in the cell.
    expect(
      screen.getByRole('button', { name: /Completed date of quote A1B2C: 2026-03-20/ }).textContent
    ).toBe('2026-03-20');
  });
});
