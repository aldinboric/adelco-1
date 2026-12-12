/**
 * @vitest-environment jsdom
 *
 * What the Colors table shows about a Color beyond the Color itself: the Color is name, HEX,
 * how many Products offer it, and Status — and the Usage cell sits right after HEX, where a
 * reader compares a code with how far it reaches.
 */

import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { MetalColor } from '../types';
import { MetalColorsView } from './MetalColorsView';

afterEach(cleanup);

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

function renderTable() {
  render(
    <MetalColorsView
      colors={colors}
      loading={false}
      canManage
      canReorder
      canExport
      onSaved={() => {}}
      onRemoved={() => {}}
      onOrderSaved={() => {}}
      onNotify={() => {}}
    />
  );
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
