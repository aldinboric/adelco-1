// What a Copied Quote hands back, read as the draft the quote form holds.
//
// A copy re-reads what the catalog can still answer and keeps what it cannot, flagged rather than
// dropped (ADR-0003, ADR-0022). This module's one job is to carry that answer across whole: the
// kind the copy is, every flag it raised, the amount it kept, and the goods it re-resolved — so
// the rows the seller reads state the copy's own findings and not a second opinion about them.

import type {
  CopiedChargeIssue,
  CopiedServiceIssue,
} from '../../shared/copiedServiceLine.ts';
import type { CopiedSizeResolution } from '../../shared/size.ts';
import type {
  QuoteDraftComponent,
  QuoteDraftLine,
  QuoteDraftProductLine,
  QuoteDraftServiceGood,
  QuoteDraftServiceLine,
  QuoteDraftState,
} from '../types';

/** One Component a copy handed back: its choices re-resolved, and why it could not be. */
export interface CopiedComponent {
  product_id: number | null;
  material_type: string;
  size_id: number | null;
  color_id: number | null;
  quantity: number | null;
  in_total: boolean;
  productIssue: 'unavailable' | 'deleted' | 'no-colors' | null;
  fallbackProductName: string;
  fallbackColorName: string;
}

/**
 * One Product Line a copy handed back: the Product, Material Type, Size and Color re-resolved,
 * the count carried, and the flag saying what the catalog could not give it.
 */
export interface CopiedProductItem {
  kind: 'product';
  product_id: number | null;
  material_type: string;
  sizeResolution: CopiedSizeResolution;
  color_id: number | null;
  quantity: number | null;
  note: string;
  productIssue: 'unavailable' | 'deleted' | 'no-colors' | null;
  colorIssue: 'unavailable' | 'deleted' | null;
  fallbackProductName: string;
  fallbackColorName: string;
  fallbackColorHex: string;
  components: CopiedComponent[];
}

/** One good beneath a Service: a Product Line in every way, and where its cost sits. */
export interface CopiedServiceGood extends CopiedProductItem {
  in_total: boolean;
}

/**
 * One Service Line a copy handed back: the Service by its identity and the Charge by its
 * ceiling, with the amount the quote carries when the catalog has dropped that ceiling, and the
 * flag that says so.
 */
export interface CopiedServiceItem {
  kind: 'service';
  service_id: number | null;
  ceiling_qty: number | null;
  quantity: number | null;
  note: string;
  serviceIssue: CopiedServiceIssue;
  chargeIssue: CopiedChargeIssue;
  carriedAmountCents: number | null;
  carriedRange: string | null;
  fallbackServiceName: string;
  /** The goods the work uses, each with the parts its own Product declares beneath it. */
  products: CopiedServiceGood[];
}

/** The header both kinds of copy carry: the terms, the day, and the quote it came from. */
export interface CopiedQuoteHeader {
  customer_name: string;
  customer_address: string;
  seller_name: string;
  down_payment_pct: number | null;
  senior_discount_pct: number | null;
  quote_date: string;
  source_quote_number: string;
  /** The Components the copy left out, by the name they were sold under (ADR-0005). */
  dropped_components?: string[];
}

/** What `POST /quotes/:id/copy` answers: the kind it is, its header, and that kind's Lines. */
export type CopiedQuote = CopiedQuoteHeader &
  (
    | { kind: 'product'; items: CopiedProductItem[] }
    | { kind: 'service'; items: CopiedServiceItem[] }
  );

/** A count the copy carried, as the box the seller edits holds it. */
function quantityInput(quantity: number | null): string {
  return quantity === null ? '' : String(quantity);
}

/** One Product Line of a copy, as the Product table holds it. */
function productLine(item: CopiedProductItem, rowKey: string): QuoteDraftProductLine {
  return {
    kind: 'product',
    rowKey,
    product_id: item.product_id,
    material_type: item.material_type ?? '',
    sizeResolution: item.sizeResolution,
    color_id: item.color_id,
    // The count comes across; the Unit is read from today's Product instead, so a Product that
    // changed how it sells reprices honestly (ADR-0011). A Fixed Price Product carries no count.
    quantity_input: quantityInput(item.quantity),
    note_input: item.note ?? '',
    components: item.components.map(componentRow),
    productIssue: item.productIssue,
    colorIssue: item.colorIssue,
    fallbackProductName: item.fallbackProductName,
    fallbackColorName: item.fallbackColorName,
    fallbackColorHex: item.fallbackColorHex,
  };
}

/** One Component of a copied Product or good, as the row beneath it holds it. */
function componentRow(component: CopiedComponent): QuoteDraftComponent {
  return {
    product_id: component.product_id,
    material_type: component.material_type ?? '',
    size_id: component.size_id,
    color_id: component.color_id,
    quantity_input: quantityInput(component.quantity),
    in_total: component.in_total,
    // Why the catalog could not re-link it, so the row says Unavailable rather than claiming a
    // withheld Product was deleted.
    productIssue: component.productIssue,
    fallbackProductName: component.fallbackProductName,
    fallbackColorName: component.fallbackColorName,
  };
}

/** One good beneath a copied Service: a Product Line, and whether its cost sits inside it. */
function serviceGood(good: CopiedServiceGood, rowKey: string): QuoteDraftServiceGood {
  return { ...productLine(good, rowKey), in_total: good.in_total };
}

/** One Service Line of a copy, as the Service table holds it — flags, carried amount and all. */
function serviceLine(item: CopiedServiceItem, rowKey: string): QuoteDraftServiceLine {
  return {
    kind: 'service',
    rowKey,
    service_id: item.service_id,
    ceiling_qty: item.ceiling_qty,
    quantity_input: quantityInput(item.quantity),
    note_input: item.note ?? '',
    products: item.products.map((good, index) => serviceGood(good, `${rowKey}-good-${index}`)),
    serviceIssue: item.serviceIssue,
    chargeIssue: item.chargeIssue,
    carriedAmountCents: item.carriedAmountCents,
    carriedRange: item.carriedRange,
    fallbackServiceName: item.fallbackServiceName,
  };
}

/**
 * The draft a copy starts: the same kind as the quote it came from, its terms, and its rows with
 * every flag the copy raised. A copy always records a quantity and a note, since that is what it
 * carried across, so the switch that blanks them starts off.
 */
export function draftFromCopy(copy: CopiedQuote): QuoteDraftState {
  const stamp = Date.now();
  // Every row is read by its own kind, so a row can never be handed to a table it does not
  // belong to — the draft's kind is the copy's, and the rows agree with it by construction.
  const rows: readonly (CopiedProductItem | CopiedServiceItem)[] = copy.items;
  const items: QuoteDraftLine[] = rows.map((item, index) =>
    item.kind === 'service'
      ? serviceLine(item, `copied-${stamp}-${index}`)
      : productLine(item, `copied-${stamp}-${index}`)
  );

  return {
    // The copy is the same kind as the quote it came from: a Service Quote stays one.
    kind: copy.kind,
    customer_name: copy.customer_name,
    customer_address: copy.customer_address ?? '',
    seller_name: copy.seller_name,
    quote_date: copy.quote_date,
    down_payment_pct: copy.down_payment_pct ?? null,
    senior_discount_pct: copy.senior_discount_pct ?? null,
    without_quantity_and_notes: false,
    items,
    copiedFromQuoteNumber: copy.source_quote_number,
  };
}
