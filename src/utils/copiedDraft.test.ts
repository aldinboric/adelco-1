import { describe, expect, it } from 'vitest';
import { draftFromCopy, type CopiedQuote } from './copiedDraft';

/** The header every copy carries, so a test states only what it is about. */
const header = {
  customer_name: 'Maple Ridge Contracting',
  customer_address: '12 Ridge Road',
  seller_name: 'Sam Seller',
  down_payment_pct: 40,
  senior_discount_pct: null,
  quote_date: '2026-03-15',
  source_quote_number: '2026-0007',
};

describe('the draft a Copied Quote starts', () => {
  it('is the kind the quote it came from was, and carries its terms', () => {
    const copy: CopiedQuote = {
      ...header,
      kind: 'service',
      items: [
        {
          kind: 'service',
          service_id: 36,
          ceiling_qty: 4,
          quantity: 2,
          note: 'Two workers, four hours',
          serviceIssue: null,
          chargeIssue: null,
          carriedAmountCents: null,
          carriedRange: null,
          fallbackServiceName: 'Crew Time',
          products: [],
        },
      ],
    };

    const draft = draftFromCopy(copy);

    expect(draft.kind).toBe('service');
    expect(draft.copiedFromQuoteNumber).toBe('2026-0007');
    expect(draft.customer_name).toBe('Maple Ridge Contracting');
    expect(draft.customer_address).toBe('12 Ridge Road');
    expect(draft.seller_name).toBe('Sam Seller');
    expect(draft.quote_date).toBe('2026-03-15');
    expect(draft.down_payment_pct).toBe(40);
    // A copy carries the quantities and the notes across, so the switch that blanks them is off.
    expect(draft.without_quantity_and_notes).toBe(false);
    expect(draft.items).toEqual([
      {
        kind: 'service',
        rowKey: expect.stringContaining('copied-'),
        service_id: 36,
        ceiling_qty: 4,
        quantity_input: '2',
        note_input: 'Two workers, four hours',
        products: [],
        serviceIssue: null,
        chargeIssue: null,
        carriedAmountCents: null,
        carriedRange: null,
        fallbackServiceName: 'Crew Time',
      },
    ]);
  });

  it('carries what the copy could not re-read: the amount it kept, and the Service it lost', () => {
    const copy: CopiedQuote = {
      ...header,
      kind: 'service',
      items: [
        {
          kind: 'service',
          service_id: 35,
          ceiling_qty: 1500,
          quantity: null,
          note: '',
          serviceIssue: null,
          // The catalog has dropped this ceiling; the copy kept the amount the quote carries.
          chargeIssue: 'dropped',
          carriedAmountCents: 28_000,
          carriedRange: '1000 – 1500 sf',
          fallbackServiceName: 'Pressure Washing',
          products: [],
        },
        {
          kind: 'service',
          service_id: null,
          ceiling_qty: null,
          quantity: 1,
          note: '',
          serviceIssue: 'deleted',
          chargeIssue: null,
          carriedAmountCents: null,
          carriedRange: null,
          fallbackServiceName: 'Temporary Work',
          products: [],
        },
      ],
    };

    const [kept, lost] = draftFromCopy(copy).items;

    // Every flag the copy raised stands on the row the seller corrects, unread by this module.
    expect(kept).toMatchObject({
      service_id: 35,
      ceiling_qty: 1500,
      quantity_input: '',
      chargeIssue: 'dropped',
      carriedAmountCents: 28_000,
      carriedRange: '1000 – 1500 sf',
    });
    expect(lost).toMatchObject({
      service_id: null,
      serviceIssue: 'deleted',
      fallbackServiceName: 'Temporary Work',
      quantity_input: '1',
    });
  });

  it('keeps the goods beneath a Service, and the parts beneath each good', () => {
    const copy: CopiedQuote = {
      ...header,
      kind: 'service',
      items: [
        {
          kind: 'service',
          service_id: 36,
          ceiling_qty: 4,
          quantity: 2,
          note: '',
          serviceIssue: null,
          chargeIssue: null,
          carriedAmountCents: null,
          carriedRange: null,
          fallbackServiceName: 'Crew Time',
          products: [
            {
              kind: 'product',
              product_id: 7,
              material_type: 'Aluminum',
              sizeResolution: { size_id: 71, sizeIssue: null, fallbackSizeLabel: null },
              color_id: 21,
              // Fixed Price: the good carries no count at all.
              quantity: null,
              note: '',
              productIssue: null,
              colorIssue: null,
              fallbackProductName: 'Fascia Board',
              fallbackColorName: 'Charcoal Slate',
              fallbackColorHex: '#36414C',
              in_total: true,
              components: [
                {
                  product_id: 9,
                  material_type: 'Steel',
                  size_id: null,
                  color_id: 21,
                  quantity: 6,
                  in_total: false,
                  productIssue: 'unavailable',
                  fallbackProductName: 'Brackets',
                  fallbackColorName: 'Charcoal Slate',
                },
              ],
            },
          ],
        },
      ],
    };

    const [line] = draftFromCopy(copy).items;
    const [good] = line.kind === 'service' ? line.products : [];
    const [part] = good.components;

    expect(good).toMatchObject({
      kind: 'product',
      product_id: 7,
      material_type: 'Aluminum',
      sizeResolution: { size_id: 71 },
      color_id: 21,
      // A Fixed Price good opens with no count, rather than carrying one it never had.
      quantity_input: '',
      in_total: true,
    });
    expect(part).toMatchObject({
      product_id: 9,
      quantity_input: '6',
      in_total: false,
      productIssue: 'unavailable',
      fallbackProductName: 'Brackets',
    });
  });

  it('reads a Product Quote as a Product Quote, its Components and flags included', () => {
    const copy: CopiedQuote = {
      ...header,
      kind: 'product',
      items: [
        {
          kind: 'product',
          product_id: 1,
          material_type: 'Aluminum',
          sizeResolution: { size_id: null, sizeIssue: 'deleted', fallbackSizeLabel: '26 ga 5"' },
          color_id: null,
          quantity: 12,
          note: 'Fascia for the front',
          productIssue: 'unavailable',
          colorIssue: 'deleted',
          fallbackProductName: 'Fascia Board',
          fallbackColorName: 'Charcoal Slate',
          fallbackColorHex: '#36414C',
          components: [],
        },
      ],
    };

    const draft = draftFromCopy(copy);

    expect(draft.kind).toBe('product');
    expect(draft.items).toEqual([
      {
        kind: 'product',
        rowKey: expect.stringContaining('copied-'),
        product_id: 1,
        material_type: 'Aluminum',
        sizeResolution: { size_id: null, sizeIssue: 'deleted', fallbackSizeLabel: '26 ga 5"' },
        color_id: null,
        quantity_input: '12',
        note_input: 'Fascia for the front',
        components: [],
        productIssue: 'unavailable',
        colorIssue: 'deleted',
        fallbackProductName: 'Fascia Board',
        fallbackColorName: 'Charcoal Slate',
        fallbackColorHex: '#36414C',
      },
    ]);
  });
});
