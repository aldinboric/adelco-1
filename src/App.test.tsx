/**
 * @vitest-environment jsdom
 *
 * Saving a Customer Quote clears the draft and refreshes the archive, but does not open the
 * issued-quote Preview. The archive remains the place where that Preview is opened deliberately.
 */

import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthUser } from './types';

const mocks = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  productDetail: {
    quote: { quote_number: '2026-0001' },
    items: [{ kind: 'product' }],
  },
  serviceDetail: {
    quote: { quote_number: '2026-0002' },
    items: [{ kind: 'service' }],
  },
  archivedDetail: {
    quote: { quote_number: '2026-0099' },
    items: [],
  },
}));

vi.mock('./utils/api', () => ({
  apiFetch: mocks.apiFetch,
  setUnauthorizedHandler: vi.fn(),
}));

vi.mock('./components/CustomerQuoteView', () => ({
  CustomerQuoteView: ({
    draft,
    onChangeDraft,
    onQuoteIssued,
  }: {
    draft: { kind: string | null };
    onChangeDraft: (next: { kind: string | null }) => void;
    onQuoteIssued: (detail: unknown) => void;
  }) => (
    <div>
      <output data-testid="draft-kind">{draft.kind ?? 'empty'}</output>
      <button
        type="button"
        onClick={() => {
          onChangeDraft({ ...draft, kind: 'product' });
          onQuoteIssued(mocks.productDetail);
        }}
      >
        Save product
      </button>
      <button
        type="button"
        onClick={() => {
          onChangeDraft({ ...draft, kind: 'service' });
          onQuoteIssued(mocks.serviceDetail);
        }}
      >
        Save service
      </button>
    </div>
  ),
}));

vi.mock('./components/IssuedQuotesView', () => ({
  IssuedQuotesView: ({
    onOpenQuoteDetail,
  }: {
    onOpenQuoteDetail: (detail: unknown) => void;
  }) => (
    <button type="button" onClick={() => onOpenQuoteDetail(mocks.archivedDetail)}>
      Open archived quote
    </button>
  ),
}));

vi.mock('./components/QuoteViewModal', () => ({
  QuoteViewModal: ({
    detail,
  }: {
    detail: { quote: { quote_number: string } } | null;
  }) =>
    detail ? <div role="dialog">Preview {detail.quote.quote_number}</div> : null,
}));

import App from './App';

const user = {
  id: 1,
  username: 'seller',
  display_name: 'Seller',
  role: 'user',
  is_active: true,
  must_change_password: false,
  permissions: {
    customer_quote: true,
    issued_quotes_view: true,
    issued_quotes_manage: true,
    products_view: false,
    products_manage: false,
    services_view: false,
    services_manage: false,
    colors_view: false,
    colors_manage: false,
    catalog_reorder: false,
    exports: false,
    backup_settings: false,
  },
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  last_login_at: null,
} as AuthUser;

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

beforeEach(() => {
  mocks.apiFetch.mockReset();
  mocks.apiFetch.mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === '/api/auth/me') return json({ user });
    if (url === '/api/colors' || url === '/api/products' || url === '/api/services') {
      return json([]);
    }
    throw new Error(`Unexpected request: ${url}`);
  });
});

afterEach(cleanup);

describe('Customer Quote Save', () => {
  it.each([
    ['Products', 'Save product'],
    ['Services', 'Save service'],
  ])('does not open Preview after Save for %s', async (_kind, saveButton) => {
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: saveButton }));

    // The callback has run: the draft it clears is back at the kind choice.
    await waitFor(() => expect(screen.getByTestId('draft-kind')).toHaveTextContent('empty'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('still opens Preview when a quote is chosen in Issued Quotes', async () => {
    render(<App />);
    await screen.findByRole('button', { name: 'Save product' });

    fireEvent.click(screen.getByRole('button', { name: 'Issued Quotes' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open archived quote' }));

    expect(await screen.findByRole('dialog')).toHaveTextContent('Preview 2026-0099');
  });
});
