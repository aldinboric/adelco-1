/**
 * @vitest-environment jsdom
 *
 * What the Colors table shows about a Color beyond the Color itself: the Color is name, HEX,
 * how many Products offer it, and Status — and the Usage cell sits right after HEX, where a
 * reader compares a code with how far it reaches.
 *
 * Usage is not one of a Color's columns: the server counts it as the catalog is read, and the
 * availability switch answers the bare row. So the switch may only ask for the flag, and the
 * count the table is already showing has to outlast it.
 */

import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MetalColor } from '../types';
import { MetalColorsView } from './MetalColorsView';

const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }));
vi.mock('../utils/api', () => ({
  apiFetch: apiFetchMock,
  downloadProtectedFile: vi.fn(),
  setUnauthorizedHandler: vi.fn(),
}));

afterEach(cleanup);
beforeEach(() => apiFetchMock.mockReset());

const colors: MetalColor[] = [
  {
    id: 1,
    name: 'Charcoal Slate',
    hex_code: '#36414C',
    price_per_lf_cents: 0,
    is_available: 1,
    sort_order: 0,
    created_at: '',
    product_count: 12,
  },
  {
    id: 2,
    name: 'Bronze',
    hex_code: '#8C6A4A',
    price_per_lf_cents: 0,
    is_available: 0,
    sort_order: 1,
    created_at: '',
    product_count: 1,
  },
];

/**
 * The table as App mounts it: the rows live in the parent, which takes a whole Color from a save
 * but only the flag from a switch — so a Color the server counts nowhere cannot wipe the figure.
 */
function ColorsTable({ onNotify = () => {} }: { onNotify?: (type: 'success' | 'error', text: string) => void }) {
  const [rows, setRows] = useState<MetalColor[]>(colors);
  return (
    <MetalColorsView
      colors={rows}
      loading={false}
      canManage
      onSaved={(saved) => setRows((prev) => prev.map((c) => (c.id === saved.id ? saved : c)))}
      onPatched={(id, patch) => setRows((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)))}
      onRemoved={() => {}}
      onOrderSaved={() => {}}
      onNotify={onNotify}
    />
  );
}

function renderTable() {
  render(
    <MetalColorsView
      colors={colors}
      loading={false}
      canManage
      canReorder
      canExport
      onSaved={() => {}}
      onPatched={() => {}}
      onRemoved={() => {}}
      onOrderSaved={() => {}}
      onNotify={() => {}}
    />
  );
}

/** The bare row the availability handler answers with: a Color's own columns, and no count. */
function availabilityAnswer(color: MetalColor, is_available: number) {
  const { product_count: _count, ...bare } = color;
  return { ok: true, json: async () => ({ ...bare, is_available }) };
}

describe('the Colors table', () => {
  it('states how many Products offer each Color, in the column after HEX', () => {
    renderTable();

    const headers = screen.getAllByRole('columnheader').map((head) => head.textContent);
    expect(headers).toEqual(['', '#', 'Color', 'HEX', 'Usage', 'Status', 'Actions']);

    const rows = screen.getAllByRole('row');
    expect(within(rows[1]).getByText('Used by 12 products')).toBeInTheDocument();
    expect(within(rows[2]).getByText('Used by 1 product')).toBeInTheDocument();
  });
});

describe('a Color whose availability is switched', () => {
  it('keeps the Usage count it was showing, and flips with the one answer it is given', async () => {
    apiFetchMock.mockResolvedValue(availabilityAnswer(colors[0], 0));

    render(<ColorsTable />);

    const row = screen.getAllByRole('row')[1];
    expect(within(row).getByText('Used by 12 products')).toBeInTheDocument();

    fireEvent.click(within(row).getByRole('button', { name: /disable/i }));

    await waitFor(() => expect(within(row).getByText('Unavailable')).toBeInTheDocument());
    expect(within(row).getByText('Used by 12 products')).toBeInTheDocument();
    // The new state comes from the toggle alone: the catalog is never read again to learn it.
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = apiFetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/colors/1/availability');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({ is_available: false });
  });

  it('still reads "1 product" for a Color only one Product offers, once it is switched on', async () => {
    apiFetchMock.mockResolvedValue(availabilityAnswer(colors[1], 1));

    render(<ColorsTable />);

    const row = screen.getAllByRole('row')[2];
    fireEvent.click(within(row).getByRole('button', { name: /enable/i }));

    await waitFor(() => expect(within(row).getByText('Available')).toBeInTheDocument());
    expect(within(row).getByText('Used by 1 product')).toBeInTheDocument();
  });

  it('says what the server refused with, and leaves the row as it was', async () => {
    const reason = 'Colors cannot be withheld by this user.';
    apiFetchMock.mockResolvedValue({ ok: false, status: 403, json: async () => ({ error: reason }) });
    const onNotify = vi.fn();

    render(<ColorsTable onNotify={onNotify} />);

    const row = screen.getAllByRole('row')[1];
    fireEvent.click(within(row).getByRole('button', { name: /disable/i }));

    await waitFor(() => expect(onNotify).toHaveBeenCalledWith('error', reason));
    // Nothing was written, so the row still shows the Color as the catalog last read it.
    expect(within(row).getByText('Available')).toBeInTheDocument();
    expect(within(row).getByText('Used by 12 products')).toBeInTheDocument();
  });
});

describe('the shared catalog visual language', () => {
  function renderColors(rows: MetalColor[]) {
    return render(
      <MetalColorsView
        colors={rows}
        loading={false}
        canManage
        canExport={false}
        onSaved={() => {}}
        onPatched={() => {}}
        onRemoved={() => {}}
        onOrderSaved={() => {}}
        onNotify={() => {}}
      />
    );
  }

  it('uses the shared toolbar and empty-state primitives', () => {
    const { container } = renderColors([]);

    expect(container.querySelector('.ui-card.ui-toolbar')).not.toBeNull();
    expect(container.querySelector('.ui-empty-state .ui-icon-tile')).not.toBeNull();
    expect(screen.getByText('No colors yet')).toHaveClass('ui-empty-title');
    expect(screen.getByText(/Add colors with a name and a HEX code/)).toHaveClass(
      'ui-empty-description'
    );
  });

  it('uses the shared small actions without changing their accessible names', () => {
    renderColors(colors);

    const editButtons = screen.getAllByRole('button', { name: 'Edit' });
    expect(editButtons).toHaveLength(2);
    expect(editButtons[0]).toHaveClass('ui-btn-small');
    expect(screen.getByRole('button', { name: 'Delete Charcoal Slate' })).toHaveClass(
      'ui-btn-icon-danger'
    );
  });
});
