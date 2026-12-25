export type AppTab = 'quote' | 'issued' | 'products' | 'services' | 'colors' | 'admin';

// Role & permission types come from the shared module (single source of truth with the backend).
import type {
  CopiedChargeIssue,
  CopiedServiceIssue,
} from '../shared/copiedServiceLine.ts';
import type { UserPermissions, UserRole } from '../shared/permissions.ts';
import type { QuoteKind } from '../shared/quoteKind.ts';
import type { QuoteStatus } from '../shared/quoteStatus.ts';
import type { ServiceType } from '../shared/service.ts';
import type { CopiedSizeResolution } from '../shared/size.ts';
import type { ProductUnit, QuoteLineUnit, ServiceUnit } from '../shared/unit.ts';
export type { PermissionKey, UserPermissions, UserRole } from '../shared/permissions.ts';
export type { QuoteKind } from '../shared/quoteKind.ts';
export type { QuoteStatus } from '../shared/quoteStatus.ts';

export interface AuthUser {
  id: number;
  username: string;
  display_name: string;
  role: UserRole;
  is_active: boolean;
  must_change_password: boolean;
  permissions: UserPermissions;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

export interface MetalColor {
  id: number;
  name: string;
  hex_code: string;
  /** Kept at zero: a Color carries no price (ADR-0007). */
  price_per_lf_cents: number;
  is_available: number;
  sort_order: number;
  created_at: string;
  /**
   * How many Products offer this Color, counted by the server as the catalog is read. It says
   * something about the Color rather than being a column of its own.
   */
  product_count: number;
}

export interface ProductMaterialSize {
  id: number;
  material_id: number;
  price_per_lf_cents: number;
  width_in: number | null;
  gauge: string | null;
  length_ft: number | null;
  sort_order: number;
  created_at: string;
}

export interface ProductMaterial {
  id: number;
  product_id: number;
  name: string;
  price_per_lf_cents: number;
  /** Legacy Dimension columns: kept for rows written before Sizes existed. */
  width_in: number | null;
  gauge: string | null;
  length_ft: number | null;
  sort_order: number;
  created_at: string;
  sizes: ProductMaterialSize[];
}

export interface MetalProduct {
  id: number;
  name: string;
  image_path: string | null;
  /**
   * The measure the Product is sold in, inherited by every Line that quotes it; null is no
   * measure at all — the Product is Fixed Price (ADR-0011).
   */
  unit: ProductUnit;
  material_type: string | null;
  price_per_lf_cents: number;
  is_available: number;
  /** 1 when other Products may declare this one as a Component; it is still quotable on its own. */
  is_component: number;
  /**
   * 1 when the Product offers every Color in the catalog, including ones added later; the
   * ids below only matter while this is 0 (ADR-0009).
   */
  all_colors: number;
  sort_order: number;
  created_at: string;
  materials: ProductMaterial[];
  /** The ids of the Products this one declares as Components, in declaration order. */
  component_ids: number[];
  /** The ids of the Colors this Product offers while it does not offer them all, in that order. */
  color_ids: number[];
}

/** One Charge a Service bills by: a ceiling in the Service's Unit and the amount up to it. */
export interface ServiceCharge {
  id: number;
  service_id: number;
  ceiling_qty: number;
  price_cents: number;
  sort_order: number;
  created_at: string;
}

/**
 * A Service as the Services card lists it: a name, a Service Type, one Unit and what it bills
 * by. It holds no Material Types, Sizes or Colors, and declares no Components (ADR-0018).
 */
export interface Service {
  id: number;
  name: string;
  image_path: string | null;
  /** What the amount already contains: the workers and the products, or a worker's time. */
  type: ServiceType;
  /** The measure it charges by, which its Type decides (ADR-0019). */
  unit: ServiceUnit;
  /** The one Price an Each Service charges by; null while it has none, and for a measure. */
  price_cents: number | null;
  is_available: number;
  sort_order: number;
  created_at: string;
  /** The Charges a measure-charged Service bills by, in schedule order. */
  charges: ServiceCharge[];
}

/** The editable fields of one Size row in the catalog editor and the in-quote add-size form. */
export interface SizeFormInput {
  price: string;
  width: string;
  gauge: string;
  length: string;
}

/**
 * One Line of a Product Quote: a Product with the Material Type, Size and Color it is sold by,
 * the Components it comes with, and the quantity its Unit asks for.
 */
export interface QuoteDraftProductLine {
  kind: 'product';
  rowKey: string;
  product_id: number | null;
  material_type: string;
  /** The row's Size selection and any resolution flag, as one object (shared with the server's copy). */
  sizeResolution: CopiedSizeResolution;
  color_id: number | null;
  /**
   * The quantity as typed, read in the Unit the Product sells in — the row has no Unit of its
   * own to choose (ADR-0011).
   */
  quantity_input: string;
  note_input: string;
  /**
   * The Components supplied under this Product Line. A quote expands one level only, so a
   * Component never carries its own (ADR-0006).
   */
  components: QuoteDraftComponent[];
  /** What a Copied Quote found: `no-colors` when every Color the Product offers is Unavailable. */
  productIssue?: 'unavailable' | 'deleted' | 'no-colors' | null;
  colorIssue?: 'unavailable' | 'deleted' | null;
  fallbackProductName?: string;
  fallbackColorName?: string;
  fallbackColorHex?: string;
}

/**
 * One Line of a Service Quote: a Service, the count of work it is asked for in Each, and the
 * note the customer reads. The amount is never held here — the catalog holds it, and the row is
 * priced from it wherever a figure is shown (ADR-0022).
 */
export interface QuoteDraftServiceLine {
  kind: 'service';
  rowKey: string;
  service_id: number | null;
  /**
   * The ceiling of the Charge this row picked, or null while it picked none — and always null in
   * Each, whose one Price is not a range of anything (ADR-0022).
   */
  ceiling_qty: number | null;
  /**
   * The count as typed, read in the Service's measure: a whole number of times the job is done
   * in Each, the number of workers who take it in the Worker-hour. Never read by the foot or the
   * square foot, where the row asks for none.
   */
  quantity_input: string;
  note_input: string;
  /**
   * The goods the work uses, listed beneath the Service (GLOSSARY: Products & Components). Each
   * is a Product Line the seller picks exactly as a product quote picks one, and carries
   * Include in Price of its own; they are no Lines of the quote, so they never join `items`.
   */
  products: QuoteDraftServiceGood[];

  /**
   * What a Copied Quote found: `deleted` for a Service the catalog has lost, `unavailable` for
   * one withdrawn from sale or left with nothing to bill with. Null or absent when the Service
   * came across as it stood.
   */
  serviceIssue?: CopiedServiceIssue;
  /**
   * Why a Copied Quote could not re-read the Charge this row picked: `dropped` for a ceiling the
   * catalog no longer holds, `unit-changed` for one stated in a measure its Service no longer
   * charges by. Null or absent otherwise.
   */
  chargeIssue?: CopiedChargeIssue;
  /**
   * The amount the quote a copy came from carries, kept while the catalog no longer holds the
   * ceiling it named — the one figure a copy takes from the archive instead of the catalog
   * (ADR-0022). Null or absent whenever today's catalog prices the row.
   */
  carriedAmountCents?: number | null;
  /** The range that amount covered, as the quote wrote it — `3 – 4 wh`; null in Each. */
  carriedRange?: string | null;
  /** The name a Copied Quote was sold under, kept when the catalog has lost the Service. */
  fallbackServiceName?: string;
}

/**
 * One Product beneath a Service: a Product Line in every way, and the one thing a Line of its
 * own never states — whether its cost sits inside the Service's amount or beside it (GLOSSARY:
 * Include in Price).
 */
export interface QuoteDraftServiceGood extends QuoteDraftProductLine {
  in_total: boolean;
}

/**
 * One Line of a Customer Quote: an arm per kind of quote. The kind is the discriminant, so
 * every reader of the table knows which shape of row it has before it reads a column
 * (ADR-0021).
 */
export type QuoteDraftLine = QuoteDraftProductLine | QuoteDraftServiceLine;

/** One Component row on a Customer Quote: its own Product, priced from its own choices. */
export interface QuoteDraftComponent {
  /** The Component's own Product id, or null once the catalog no longer holds it. */
  product_id: number | null;
  /** The Component's Material Type, chosen from its own. */
  material_type: string;
  size_id: number | null;
  color_id: number | null;
  /** The quantity as typed, read in the Unit the Component's own Product sells in. */
  quantity_input: string;
  /** Whether this Component is charged on top of its Product, or already inside its Price. */
  in_total: boolean;

  /**
   * What a Copied Quote found in the catalog: `unavailable` or `deleted` for a Product it
   * could no longer re-link, `no-colors` for one whose offered Colors are all Unavailable.
   * Null or absent when the Product came across as it stood.
   */
  productIssue?: 'unavailable' | 'deleted' | 'no-colors' | null;
  /** The name and Color a Copied Quote was sold under, kept when the catalog has lost them. */
  fallbackProductName?: string;
  fallbackColorName?: string;
}

export interface QuoteDraftState {
  /**
   * The kind of quote being built, or null while the seller has chosen none — the empty state's
   * two buttons are what start a table, and a draft cleared is neither kind again (ADR-0021).
   */
  kind: QuoteKind | null;
  customer_name: string;
  /** Where the Customer is reached, printed under the name in the quote's document. */
  customer_address: string;
  seller_name: string;
  quote_date: string;
  /** Chosen Down Payment percentage, or null when the quote leaves it unset. */
  down_payment_pct: number | null;
  /** Chosen Senior Discount percentage, or null when the quote leaves it unset. */
  senior_discount_pct: number | null;
  /**
   * True for an Empty invoice: its Lines record neither quantity nor note, nothing is billed,
   * and the draft export omits its billing figures. A Product Quote's table hides the Quantity,
   * Notes and Total Price columns; a Service Quote's hides Notes and Total Price, and its
   * Quantity column keeps the Charge picker a measure-charged Line is priced from (ADR-0027).
   * Nested Products & Components keep their existing Price per Unit lines. Every other rule of
   * the quote still holds.
   */
  empty_invoice: boolean;
  items: QuoteDraftLine[];
  copiedFromQuoteNumber?: string | null;
}

/**
 * Everything a quote sends to be issued or exported: the kind it is, the header, and one list of
 * Lines. The kind is sent once, on the payload, and every Line must belong to it.
 */
export interface QuotePayload {
  kind: QuoteKind;
  quote_date: string;
  customer_name: string | null;
  customer_address: string | null;
  seller_name: string | null;
  down_payment_pct: number | null;
  senior_discount_pct: number | null;
  /** Sent by the draft export alone: an issued Line is one that bills, so it is never set there. */
  empty_invoice?: boolean;
  items: QuotePayloadLine[];
}

/** One Line of a Product Quote as the payload carries it. */
export interface QuotePayloadProductLine {
  kind: 'product';
  product_id: number;
  material_type: string | null;
  size_id: number | null;
  /** Null when the Product offers no Colors at all: such a Line carries none (ADR-0009). */
  color_id: number | null;
  /**
   * Read in the Unit the Product sells in, and null for a Fixed Price Product, which has no
   * quantity; a quantity sent for one is ignored (ADR-0011).
   */
  quantity: number | null;
  note: string | null;
  /** The Components supplied under this Product, priced and counted on their own. */
  components: QuotePayloadComponent[];
}

/**
 * One Line of a Service Quote as the payload carries it: the Service it prices, the count of
 * work, and the note. Nothing about the amount travels — the server re-reads it from the
 * catalog, as it does for a Product's Price (ADR-0003).
 */
export interface QuotePayloadServiceLine {
  kind: 'service';
  service_id: number;
  /**
   * The ceiling of the Charge the seller picked, which is what names it; null for an Each line,
   * whose amount is the Service's own Price (ADR-0022).
   */
  ceiling_qty: number | null;
  /**
   * The count the row states: a whole count of work in Each, a whole number of workers in the
   * Worker-hour, and null by the foot or the square foot, where the picked Charge is the whole of
   * what the row bills.
   */
  quantity: number | null;
  note: string | null;
  /**
   * The goods the work uses, priced from the catalog as a Product Line is, each with the
   * Components its own Product declares beneath it (ADR-0021). Absent or empty on a Service
   * Line that carries none.
   */
  products: QuotePayloadServiceGood[];
}

/**
 * One Product beneath a Service as the payload carries it: a Product Line's own choices, and
 * whether its cost sits inside the Service's amount (GLOSSARY: Include in Price).
 */
export interface QuotePayloadServiceGood extends QuotePayloadProductLine {
  in_total: boolean;
}

/**
 * One Line as POST /api/quotes and the draft export endpoints receive it: an arm per kind. A
 * Line is refused when it names a kind other than its payload's.
 */
export type QuotePayloadLine = QuotePayloadProductLine | QuotePayloadServiceLine;

/** Payload item for one Component of a Line: its own choices, and whether it is charged. */
interface QuotePayloadComponent {
  product_id: number;
  material_type: string;
  size_id: number | null;
  /** Null when the Component's own Product offers no Colors at all (ADR-0009). */
  color_id: number | null;
  /** Read in the Unit the Component's own Product sells in; null when that Product is Fixed Price. */
  quantity: number | null;
  in_total: boolean;
}

export interface IssuedQuote {
  id: number;
  quote_number: string;
  quote_date: string;
  customer_name: string | null;
  customer_address: string | null;
  seller_name: string | null;
  /** Snapshotted Down Payment share of the Grand Total, or null when none was agreed. */
  down_payment_pct: number | null;
  /** Snapshotted Senior Discount off the Grand Total, or null when none was agreed. */
  senior_discount_pct: number | null;
  total_cents: number;
  /** The outcome the seller recorded as the customer answered; a new quote opens Pending. */
  status: QuoteStatus;
  /**
   * The day the work itself was done, or null for every Status but Finished. Written the moment
   * the seller marks the quote Finished, and editable afterward from the Issued Quotes table.
   */
  finished_date: string | null;
  created_by: string | null;
  created_at: string;
}

export interface IssuedQuoteItem {
  id: number;
  quote_id: number;
  /** Which kind of Line the row is: a Product's, or a Service's (ADR-0023). */
  kind: QuoteKind;
  source_product_id: number | null;
  source_color_id: number | null;
  /** The Service the row was sold from, or null for a Product's Line. */
  source_service_id: number | null;
  /** What the Service's amount already contains, or null for a Product's Line. */
  service_type: ServiceType | null;
  /**
   * The amount a Service's Line bills per unit, in cents, or null for a Product's Line — whose
   * amount is the Product's own price columns, held per the measure it was sold in.
   */
  service_price_cents: number | null;
  /** The ceiling of the Charge a Service's Line was sold at; null in Each and for a Product. */
  service_ceiling_qty: number | null;
  /** The range that Charge covered, written out at issue; null in Each and for a Product. */
  service_range: string | null;
  /** The name the row is read by: a Product's, or a Service's. */
  product_name: string;
  product_image_path: string | null;
  material_type: string | null;
  width_in: number | null;
  gauge: string | null;
  length_ft: number | null;
  color_name: string;
  color_hex: string;
  product_price_per_lf_cents: number;
  color_price_per_lf_cents: number;
  combined_price_per_lf_cents: number;
  /**
   * The Unit the Line was sold in: a Product's measure, or one a Service charges by; null is
   * Fixed Price, where `quantity` is null too.
   */
  unit: QuoteLineUnit;
  quantity: number | null;
  note: string | null;
  line_total_cents: number;
  /** The Line this row hangs off, or null when it is the top row of its block. */
  parent_item_id: number | null;
  /** 1 when the Line counted toward the Grand Total; always 1 for a Product's Line. */
  in_total: number;
}

export interface IssuedQuoteDetail {
  quote: IssuedQuote;
  items: IssuedQuoteItem[];
}

export interface ToastMessage {
  id: number;
  type: 'success' | 'error';
  text: string;
}
