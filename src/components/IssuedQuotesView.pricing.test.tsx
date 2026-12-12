/**
 * @vitest-environment jsdom
 *
 * The Issued Quotes list, priced: the Total column is the figure the archive stores, and the
 * register under the table adds those stored figures — neither is re-derived from a catalog.
 */

import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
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
    created_by: 'admin',
    created_at: '2026-03-15T12:00:00.000Z',
    ...over,
  };
}

describe('the Issued Quotes list, priced', () => {
  it('shows each quote at its stored Total, and the register as their sum', async () => {
    apiFetchMock.mockResolvedValue({
      ok: true,
      json: async () => [
        quote({
          id: 1,
          quote_number: '2026-0009',
          customer_name: 'Maple Ridge Contracting',
          total_cents: 55_292,
        }),
        quote({
          id: 2,
          quote_number: '2026-0010',
          customer_name: 'North Shore Roofing',
          total_cents: 58_125,
        }),
      ],
    });

    render(
      <IssuedQuotesView
        onOpenQuoteDetail={vi.fn()}
        onCopyToNewQuote={vi.fn()}
        onStartNewQuote={vi.fn()}
        onNotify={vi.fn()}
        refreshSignal={0}
      />
    );

    // The two stored totals, read from the rows rather than recomputed.
    expect(await screen.findByText('$552.92')).toBeInTheDocument();
    expect(screen.getByText('$581.25')).toBeInTheDocument();
    // 55292 + 58125 = 113417.
    expect(screen.getByText('$1,134.17')).toBeInTheDocument();
    expect(screen.getByText('2026-0009')).toBeInTheDocument();
    expect(screen.getByText('2026-0010')).toBeInTheDocument();
  });

  it('asks the server for the list, so a filtered register is the server\'s sum and not a guess', async () => {
    apiFetchMock.mockResolvedValue({ ok: true, json: async () => [] });

    render(
      <IssuedQuotesView
        onOpenQuoteDetail={vi.fn()}
        onCopyToNewQuote={vi.fn()}
        onStartNewQuote={vi.fn()}
        onNotify={vi.fn()}
        refreshSignal={0}
      />
    );

    await screen.findByText(/no issued quotes/i);
    expect(apiFetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/quotes?'));
  });
});
