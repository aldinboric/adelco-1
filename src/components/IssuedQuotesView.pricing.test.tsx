/**
 * @vitest-environment jsdom
 *
 * The Issued Quotes list, priced: the Total column is the figure the archive stores, and the
 * register under the table adds those stored figures — neither is re-derived from a catalog.
 *
 * And the same list searched twice at once: the newest search owns the table, the register's
 * summary and the spinner, whatever order the two answers come back in.
 */

import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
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
  vi.useRealTimers();
});

/** A promise the test hands over itself, so two answers can land in any order it chooses. */
type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void };

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

type HeldAnswer = { ok: boolean; json: () => Promise<unknown> };
type HeldRequest = { url: string; answer: Deferred<HeldAnswer> };

/**
 * Holds every answer the view asks for until the test hands it over, so two answers can land in
 * the order the test picks rather than the order the server happened to be ready in.
 */
function holdAnswers(): HeldRequest[] {
  const answers: HeldRequest[] = [];
  apiFetchMock.mockImplementation((url: string) => {
    const answer = deferred<HeldAnswer>();
    answers.push({ url, answer });
    return answer.promise;
  });
  return answers;
}

function rowsFor(rows: IssuedQuote[]): HeldAnswer {
  return { ok: true, json: async () => rows };
}

/** Lets the 350 ms debounce elapse and the request it fires leave. */
async function settleDebounce() {
  await act(async () => {
    vi.advanceTimersByTime(350);
  });
}

function searchBox() {
  return screen.getByPlaceholderText('e.g. 2026-0001 or John...');
}

/** Types "J", lets that go out, then types "John": two reads out with no answer between them. */
async function searchJThenJohn() {
  const box = searchBox();
  fireEvent.change(box, { target: { value: 'J' } });
  await settleDebounce();
  fireEvent.change(box, { target: { value: 'John' } });
  await settleDebounce();
}

function renderView(onNotify = vi.fn()) {
  render(
    <IssuedQuotesView
      onOpenQuoteDetail={vi.fn()}
      onCopyToNewQuote={vi.fn()}
      onStartNewQuote={vi.fn()}
      onNotify={onNotify}
      refreshSignal={0}
    />
  );
  return onNotify;
}

/**
 * Draws the view with every answer held: fake timers on, one slot per request, and the read the
 * view makes on mount sent back as an empty archive so the table starts from a known place.
 */
async function drawEmptyView() {
  vi.useFakeTimers();
  const answers = holdAnswers();
  const onNotify = renderView();
  await act(async () => {
    answers[0].answer.resolve(rowsFor([]));
  });
  return { answers, onNotify };
}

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

/** What the server answers for "J": one row, and 10000 cents in the register. */
const janeRows = [
  quote({ id: 1, quote_number: '2026-0001', customer_name: 'Jane Doe', total_cents: 10_000 }),
];
/** What it answers for "John": two rows, and 25000 + 7525 cents in the register. */
const johnRows = [
  quote({ id: 2, quote_number: '2026-0002', customer_name: 'John Smith', total_cents: 25_000 }),
  quote({ id: 3, quote_number: '2026-0003', customer_name: 'John Adams', total_cents: 7_525 }),
];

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

describe('the Issued Quotes list, searched twice at once', () => {
  it('shows the rows the box names, whichever answer lands last', async () => {
    const { answers } = await drawEmptyView();

    await searchJThenJohn();

    expect(answers.map((sent) => sent.url)).toEqual([
      expect.stringContaining('/api/quotes?'),
      expect.stringContaining('search=J&'),
      expect.stringContaining('search=John&'),
    ]);

    // The newest answer lands first, then the stale answer to "J" lands last.
    await act(async () => {
      answers[2].answer.resolve(rowsFor(johnRows));
    });
    await act(async () => {
      answers[1].answer.resolve(rowsFor(janeRows));
    });

    expect(screen.getByText('2026-0002')).toBeInTheDocument();
    expect(screen.getByText('2026-0003')).toBeInTheDocument();
    expect(screen.queryByText('2026-0001')).not.toBeInTheDocument();
    expect(screen.queryByText('Jane Doe')).not.toBeInTheDocument();
    // The register sums the rows on screen — 25000 + 7525 — and never the stale answer's 10000.
    expect(screen.getByText('$325.25')).toBeInTheDocument();
    expect(screen.queryByText('$100.00')).not.toBeInTheDocument();
    expect(screen.getByText('2 issued quote(s)')).toBeInTheDocument();
  });

  it('keeps the skeleton up while the newest read is still out, though a stale one has answered', async () => {
    const { answers } = await drawEmptyView();
    const emptyTitle = screen.getByText(/no issued quotes yet/i);
    expect(emptyTitle).toBeInTheDocument();
    expect(emptyTitle).toHaveClass('ui-empty-title');
    expect(emptyTitle.parentElement).toHaveClass('ui-empty-state');
    expect(searchBox().closest('.ui-card')).toHaveClass('ui-toolbar');

    await searchJThenJohn();

    // The stale answer to "J" arrives while the answer to "John" is still out.
    await act(async () => {
      answers[1].answer.resolve(rowsFor(janeRows));
    });

    // Neither the stale rows nor a "nothing here" notice is drawn, so the skeleton is what a
    // reader still sees: the spinner still belongs to the newest read.
    expect(screen.queryByText('2026-0001')).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByText(/no (matching )?issued quotes/i)).not.toBeInTheDocument();

    await act(async () => {
      answers[2].answer.resolve(rowsFor(johnRows));
    });
    expect(screen.getByText('2026-0002')).toBeInTheDocument();
    expect(screen.queryByText('2026-0001')).not.toBeInTheDocument();
  });

  it('says nothing when a stale request fails after a newer one has answered', async () => {
    const { answers, onNotify } = await drawEmptyView();

    await searchJThenJohn();

    await act(async () => {
      answers[2].answer.resolve(rowsFor(johnRows));
    });
    expect(screen.getByText('2026-0002')).toBeInTheDocument();

    // "J" fails, but nobody is waiting for that answer any more.
    await act(async () => {
      answers[1].answer.resolve({ ok: false, json: async () => ({}) });
    });

    expect(onNotify).not.toHaveBeenCalled();
    expect(screen.getByText('2026-0002')).toBeInTheDocument();
    expect(screen.queryByText('2026-0001')).not.toBeInTheDocument();
  });

  it('drops a stale body even when its own response arrived while it was still the newest', async () => {
    const { answers } = await drawEmptyView();

    // "J" comes back from the server first, but its body has not been read yet.
    const janeBody = deferred<IssuedQuote[]>();
    const box = searchBox();
    fireEvent.change(box, { target: { value: 'J' } });
    await settleDebounce();
    await act(async () => {
      answers[1].answer.resolve({ ok: true, json: () => janeBody.promise });
    });

    // Only then does "John" go out and come back, body and all.
    fireEvent.change(box, { target: { value: 'John' } });
    await settleDebounce();
    await act(async () => {
      answers[2].answer.resolve(rowsFor(johnRows));
    });
    expect(screen.getByText('2026-0002')).toBeInTheDocument();

    // The slow body lands last, and by then its read is nobody's newest.
    await act(async () => {
      janeBody.resolve(janeRows);
    });

    expect(screen.getByText('2026-0002')).toBeInTheDocument();
    expect(screen.queryByText('2026-0001')).not.toBeInTheDocument();
    expect(screen.getByText('$325.25')).toBeInTheDocument();
    expect(screen.queryByText('$100.00')).not.toBeInTheDocument();
  });

  it('still reports the failure of the newest read, and stops spinning on it', async () => {
    const { answers, onNotify } = await drawEmptyView();

    await searchJThenJohn();

    await act(async () => {
      answers[2].answer.resolve({ ok: false, json: async () => ({}) });
    });

    // The newest read owns the spinner, so a failure has to release it and say why.
    expect(onNotify).toHaveBeenCalledWith('error', 'Failed to load issued quotes.');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByText(/no matching issued quotes/i)).toBeInTheDocument();

    // The stale answer to "J" cannot fill the notice in behind the failed newest read.
    await act(async () => {
      answers[1].answer.resolve(rowsFor(janeRows));
    });
    expect(screen.queryByText('2026-0001')).not.toBeInTheDocument();
  });
});
