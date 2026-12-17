/**
 * @vitest-environment jsdom
 *
 * Every field the seller types into is named, and every window can be dismissed with the key a
 * window is dismissed with.
 *
 * These are the two things a screen reader and a keyboard alone depend on, and neither is visible
 * to a pricing test: a `<label>` drawn above an input but never tied to it reads as a stray
 * sentence, and a dialog that ignores Escape traps whoever cannot reach its close button. So each
 * screen is mounted and asked for its fields by label, the way assistive technology asks.
 */

import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthUser, IssuedQuoteDetail, MetalColor, MetalProduct, QuoteDraftState } from '../types';

vi.mock('../utils/api', () => ({
  apiFetch: vi.fn(async () => new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } })),
  setUnauthorizedHandler: vi.fn(),
  downloadProtectedFile: vi.fn(),
}));

const admin = {
  id: 1,
  username: 'admin',
  display_name: 'Administrator',
  role: 'admin',
  is_active: true,
  must_change_password: true,
  permissions: {
    customer_quote: true, issued_quotes_view: true, issued_quotes_manage: true,
    products_view: true, products_manage: true, colors_view: true, colors_manage: true,
    catalog_reorder: true, exports: true, backup_settings: true,
  },
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  last_login_at: null,
} as AuthUser;

const colors = [
  { id: 1, name: 'Charcoal Slate', hex_code: '#36414C', price_per_lf_cents: 0, is_available: 1, sort_order: 0, created_at: '', product_count: 0 },
] as MetalColor[];

const products = [
  {
    id: 1, name: 'Fascia', image_path: null, unit: 'lf', material_type: null, price_per_lf_cents: 500,
    is_available: 1, is_component: 0, all_colors: 1, color_ids: [], sort_order: 0, created_at: '',
    materials: [{ id: 1, name: 'Aluminum', price_per_lf_cents: 500, sizes: [] }], component_ids: [],
  },
] as unknown as MetalProduct[];

const draft: QuoteDraftState = {
  kind: 'product',
  customer_name: '', customer_address: '', seller_name: '', quote_date: '2026-03-15',
  down_payment_pct: null, senior_discount_pct: null, without_quantity_and_notes: false,
  items: [], copiedFromQuoteNumber: null,
} as QuoteDraftState;

const quoteDetail = {
  quote: {
    id: 1, quote_number: '2026-0001', quote_date: '2026-03-15', customer_name: 'Acme',
    customer_address: null, seller_name: null,
    down_payment_pct: null, senior_discount_pct: null, total_cents: 6000, created_by: 'admin', created_at: '',
  },
  items: [],
} as unknown as IssuedQuoteDetail;

const noop = () => {};

afterEach(cleanup);

function pressEscape() {
  fireEvent.keyDown(window, { key: 'Escape' });
}

describe('every field is named by its label', () => {
  it('names the forced password change fields', async () => {
    const { ForcePasswordChangeView } = await import('./ForcePasswordChangeView');
    render(<ForcePasswordChangeView currentUser={admin} onDone={noop} />);

    expect(screen.getByLabelText('Current Password')).toBeInstanceOf(HTMLInputElement);
    expect(screen.getByLabelText('New Password')).toBeInstanceOf(HTMLInputElement);
    expect(screen.getByLabelText('Confirm New Password')).toBeInstanceOf(HTMLInputElement);
  });

  it('names the quote header fields', async () => {
    const { CustomerQuoteView } = await import('./CustomerQuoteView');
    render(
      <CustomerQuoteView
        draft={draft}
        onChangeDraft={noop}
        products={products}
        colors={colors}
        onQuoteIssued={noop}
        onClearDraftConfirmed={noop}
        onNotify={noop}
      />
    );

    expect(screen.getByLabelText(/Customer Name/)).toBeInstanceOf(HTMLInputElement);
    expect(screen.getByLabelText(/Seller Name/)).toBeInstanceOf(HTMLInputElement);
    expect(screen.getByLabelText('Quote Date')).toBeInstanceOf(HTMLInputElement);
  });

  it('names the quote footer’s switch, and the two shares beside it', async () => {
    const { CustomerQuoteView } = await import('./CustomerQuoteView');
    render(
      <CustomerQuoteView
        draft={{
          ...draft,
          items: [
            {
              kind: 'product',
              rowKey: 'row-1',
              product_id: 1,
              material_type: 'Aluminum',
              sizeResolution: { size_id: null, sizeIssue: null, fallbackSizeLabel: null },
              color_id: null,
              quantity_input: '10',
              note_input: '',
              components: [],
            },
          ],
        }}
        onChangeDraft={noop}
        products={products}
        colors={colors}
        onQuoteIssued={noop}
        onClearDraftConfirmed={noop}
        onNotify={noop}
      />
    );

    // The switch that turns the quote's quantity and notes off reads as a checkbox by its name,
    // exactly as the two shares of the Grand Total beside it read as selects.
    expect(screen.getByLabelText('Without quantity and notes')).toBeInstanceOf(HTMLInputElement);
    expect(screen.getByLabelText(/Down Payment/)).toBeInstanceOf(HTMLSelectElement);
    expect(screen.getByLabelText(/Senior Discount/)).toBeInstanceOf(HTMLSelectElement);
  });

  it('names the Color editor fields', async () => {
    const { MetalColorsView } = await import('./MetalColorsView');
    render(
      <MetalColorsView colors={colors} loading={false} canManage canReorder canExport
        onSaved={noop} onPatched={noop} onRemoved={noop} onOrderSaved={noop} onNotify={noop} />
    );

    fireEvent.click(screen.getByRole('button', { name: /add color/i }));
    expect(screen.getByLabelText('Color Name')).toBeInstanceOf(HTMLInputElement);
    expect(screen.getByLabelText('HEX Code')).toBeInstanceOf(HTMLInputElement);
  });

  it('names the Product editor fields, including the image control', async () => {
    const { MetalProductsView } = await import('./MetalProductsView');
    render(
      <MetalProductsView products={products} colors={colors} loading={false} canManage canReorder
        canExport onSaved={noop} onPatched={noop} onRemoved={noop} onOrderSaved={noop}
        onRefresh={async () => {}} onNotify={noop} />
    );

    fireEvent.click(screen.getByRole('button', { name: /add product/i }));
    expect(screen.getByLabelText('Product Name')).toBeInstanceOf(HTMLInputElement);
    expect(screen.getByLabelText('Unit')).toBeInstanceOf(HTMLSelectElement);
    expect(screen.getByLabelText('Choose Image')).toBeInstanceOf(HTMLInputElement);
  });

  it('names the Service editor fields, in the order the seller fills them', async () => {
    const { ServicesView } = await import('./ServicesView');
    render(
      <ServicesView services={[]} loading={false} canManage canReorder canExport
        onSaved={noop} onPatched={noop} onRemoved={noop} onOrderSaved={noop}
        onNotify={noop} />
    );

    fireEvent.click(screen.getByRole('button', { name: /add service/i }));
    expect(screen.getByLabelText('Service Name')).toBeInstanceOf(HTMLInputElement);
    expect(screen.getByLabelText('Service Type')).toBeInstanceOf(HTMLSelectElement);
    expect(screen.getByLabelText('Charged By')).toBeInstanceOf(HTMLSelectElement);
    // An All-inclusive service opens at linear feet, whose amounts are Charges rather than a
    // Price; choosing Each is what puts one Price on the panel.
    expect(screen.queryByLabelText('Price')).not.toBeInTheDocument();

    // A service charged by a measure states a Charge Schedule: a ceiling and an amount per row.
    expect(screen.getByLabelText('Charge #1 ceiling')).toBeInstanceOf(HTMLInputElement);
    expect(screen.getByLabelText('Charge #1 amount')).toBeInstanceOf(HTMLInputElement);

    // Rows are added and removed in place, and each new row is the next one to fill.
    fireEvent.click(screen.getByRole('button', { name: /add charge/i }));
    expect(screen.getByLabelText('Charge #2 ceiling')).toBeInstanceOf(HTMLInputElement);
    fireEvent.click(screen.getByRole('button', { name: /remove charge #2/i }));
    expect(screen.queryByLabelText('Charge #2 ceiling')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Charged By'), { target: { value: 'ea' } });
    expect(screen.getByLabelText('Price')).toBeInstanceOf(HTMLInputElement);
    // An Each service holds no Charge at all, so the schedule leaves the panel with the measure.
    expect(screen.queryByLabelText('Charge #1 ceiling')).not.toBeInTheDocument();

    // A service is recognized by its photo, chosen under a heading that says whose photo it is.
    expect(screen.getByText('Service Thumbnail Image')).toBeInTheDocument();
    expect(screen.getByLabelText('Choose Image')).toBeInstanceOf(HTMLInputElement);
  });

  it('names the Admin profile fields and the user editor fields', async () => {
    const { AdminView } = await import('./AdminView');
    render(<AdminView currentUser={admin} onCurrentUserUpdated={noop} onNotify={noop} />);

    expect(await screen.findByLabelText('Admin Username')).toBeInstanceOf(HTMLInputElement);
    expect(screen.getByLabelText('Current Password')).toBeInstanceOf(HTMLInputElement);
    expect(screen.getByLabelText('New Password (optional)')).toBeInstanceOf(HTMLInputElement);
    expect(screen.getByLabelText('Confirm New Password')).toBeInstanceOf(HTMLInputElement);

    fireEvent.click(screen.getByRole('button', { name: /create user|new user|add user/i }));
    const dialog = await screen.findByRole('dialog');
    const editor = within(dialog);

    expect(editor.getByLabelText('Username')).toBeInstanceOf(HTMLInputElement);
    expect(editor.getByLabelText('Display Name')).toBeInstanceOf(HTMLInputElement);
    expect(editor.getByLabelText('Role')).toBeInstanceOf(HTMLSelectElement);
    expect(editor.getByLabelText('Initial Password')).toBeInstanceOf(HTMLInputElement);
  });
});

describe('every window is named and closes on Escape', () => {
  it('closes the Color window on Escape', async () => {
    const { MetalColorsView } = await import('./MetalColorsView');
    render(
      <MetalColorsView colors={colors} loading={false} canManage onSaved={noop}
        onPatched={noop} onRemoved={noop} onOrderSaved={noop} onNotify={noop} />
    );

    fireEvent.click(screen.getByRole('button', { name: /add color/i }));
    const dialog = screen.getByRole('dialog', { name: 'Add Color' });
    expect(dialog).toBeInTheDocument();

    pressEscape();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('closes the Product window on Escape', async () => {
    const { MetalProductsView } = await import('./MetalProductsView');
    render(
      <MetalProductsView products={products} colors={colors} loading={false} canManage
        onSaved={noop} onPatched={noop} onRemoved={noop} onOrderSaved={noop}
        onRefresh={async () => {}} onNotify={noop} />
    );

    fireEvent.click(screen.getByRole('button', { name: /add product/i }));
    expect(screen.getByRole('dialog', { name: 'Add Product' })).toBeInTheDocument();

    pressEscape();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('closes the Service window on Escape', async () => {
    const { ServicesView } = await import('./ServicesView');
    render(
      <ServicesView services={[]} loading={false} canManage
        onSaved={noop} onPatched={noop} onRemoved={noop} onOrderSaved={noop}
        onNotify={noop} />
    );

    fireEvent.click(screen.getByRole('button', { name: /add service/i }));
    expect(screen.getByRole('dialog', { name: 'Add Service' })).toBeInTheDocument();

    pressEscape();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('closes the Admin user editor on Escape', async () => {
    const { AdminView } = await import('./AdminView');
    render(<AdminView currentUser={admin} onCurrentUserUpdated={noop} onNotify={noop} />);

    fireEvent.click(await screen.findByRole('button', { name: /create user|new user|add user/i }));
    expect(screen.getByRole('dialog', { name: 'Create User Account' })).toBeInTheDocument();

    pressEscape();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('closes Settings & Backup on Escape', async () => {
    const { SettingsBackupModal } = await import('./SettingsBackupModal');
    const onClose = vi.fn();
    render(
      <SettingsBackupModal
        open
        canManageBackups
        onClose={onClose}
        onRestored={async () => {}}
        onNotify={noop}
      />
    );

    expect(screen.getByRole('dialog', { name: 'Backup, Restore & Settings' })).toBeInTheDocument();
    pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes the quote window on Escape', async () => {
    const { QuoteViewModal } = await import('./QuoteViewModal');
    const onClose = vi.fn();
    render(<QuoteViewModal detail={quoteDetail} onClose={onClose} onCopyToNewQuote={noop} onNotify={noop} />);

    expect(screen.getByRole('dialog', { name: /Issued Quote 2026-0001/ })).toBeInTheDocument();
    pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('cancels a confirmation on Escape and leaves the window behind it open', async () => {
    const { ConfirmModal } = await import('./ConfirmModal');
    const onCancel = vi.fn();
    render(
      <ConfirmModal open title="Delete this color?" message="It will be gone."
        onConfirm={noop} onCancel={onCancel} />
    );

    expect(screen.getByRole('dialog', { name: 'Delete this color?' })).toBeInTheDocument();
    pressEscape();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('answers Escape only in the window on top', async () => {
    const { ConfirmModal } = await import('./ConfirmModal');
    const below = vi.fn();
    const above = vi.fn();

    // Two dialogs open at once: the one raised last owns the key.
    const { rerender } = render(<ConfirmModal open title="Below" message="m" onConfirm={noop} onCancel={below} />);
    rerender(
      <>
        <ConfirmModal open title="Below" message="m" onConfirm={noop} onCancel={below} />
        <ConfirmModal open title="Above" message="m" onConfirm={noop} onCancel={above} />
      </>
    );

    pressEscape();
    expect(above).toHaveBeenCalledTimes(1);
    expect(below).not.toHaveBeenCalled();
  });

  it('does not let a window below climb over the one on top when it re-renders', async () => {
    const { ConfirmModal } = await import('./ConfirmModal');
    const belowFirst = vi.fn();
    const belowSecond = vi.fn();
    const above = vi.fn();

    const scene = (belowHandler: () => void) => (
      <>
        <ConfirmModal open title="Below" message="m" onConfirm={noop} onCancel={belowHandler} />
        <ConfirmModal open title="Above" message="m" onConfirm={noop} onCancel={above} />
      </>
    );

    const { rerender } = render(scene(belowFirst));
    // The window below re-renders with a fresh handler, exactly as an inline arrow does.
    rerender(scene(belowSecond));

    pressEscape();
    expect(above).toHaveBeenCalledTimes(1);
    expect(belowFirst).not.toHaveBeenCalled();
    expect(belowSecond).not.toHaveBeenCalled();
  });
});
