import type { Response } from 'express';
import { MAX_AMOUNT_CENTS, todayIsoDate } from '../shared/format.ts';
import { normalizeHexStrict } from '../shared/hex.ts';
import { lineTotalCents } from '../shared/lineTotal.ts';
import { isPreview } from '../shared/preview.ts';
import {
  noAvailableColorsReason,
  offeredColors,
  quotableColors,
  type ProductColorChoice,
} from '../shared/productColor.ts';
import {
  type ComponentVariant,
  repeatedComponentMessage,
  repeatedComponentRowIndex,
} from '../shared/quoteComponents.ts';
import {
  DEFAULT_QUOTE_KIND,
  lineKindRefusal,
  parseQuoteKind,
  type QuoteKind,
} from '../shared/quoteKind.ts';
import { formatCeiling, parseCeilingQuantity } from '../shared/charge.ts';
import { serviceLineCountKind, serviceLineTotalCents } from '../shared/serviceLine.ts';
import { goodBilledCents } from '../shared/serviceGoods.ts';
import { servicePricePoint, serviceStatus, type ServiceType } from '../shared/service.ts';
import { resolvePricePerLfCents } from '../shared/size.ts';
import {
  productUnit,
  type ProductUnit,
  type QuoteLineUnit,
  type ServiceUnit,
  UNIT_WORDS,
} from '../shared/unit.ts';
import { getDb, type MetalColorRow, type MetalProductRow, type ServiceRow } from './db.ts';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/** User-facing validation error — safe to send to the client. Anything else is logged server-side only. */
export class ValidationError extends Error {}

const MAX_LINE_QUANTITY = 1_000_000;
const MAX_QUOTE_ITEMS = 200;

/**
 * The kind of quote a payload is building. A payload naming none is the product kind (see
 * `shared/quoteKind.ts`); another kind the build does not make is refused, in the words that name
 * the kind it does (ADR-0021).
 */
export function quoteKindFromPayload(raw: unknown): QuoteKind {
  const parsed = parseQuoteKind(raw);
  if (!parsed.ok) throw new ValidationError(parsed.error);
  return parsed.kind;
}

export function paramAsString(raw: string | string[] | undefined): string {
  if (Array.isArray(raw)) return raw[0] ?? '';
  return raw ?? '';
}

// A plain non-negative decimal number as a string: digits with an optional fractional part.
// `Number()` alone would also accept `1e3`, `0x10`, `Infinity` and binary/octal literals — a
// price or an id field must hold a plain decimal number, not a JavaScript expression.
const DECIMAL_STRING_REGEX = /^\d+(\.\d+)?$/;
const INTEGER_STRING_REGEX = /^\d+$/;

export function parsePositiveInt(raw: unknown): number | null {
  const str = Array.isArray(raw) ? raw[0] : raw;
  if (typeof str === 'string' && !INTEGER_STRING_REGEX.test(str.trim())) return null;
  const n = typeof str === 'number' ? str : Number(str);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

export function normalizeHex(raw: unknown): string | null {
  return normalizeHexStrict(raw);
}

export function parseCents(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= MAX_AMOUNT_CENTS) {
    return raw;
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const trimmed = raw.trim();
    if (!DECIMAL_STRING_REGEX.test(trimmed)) return null;
    const n = Number(trimmed);
    if (Number.isFinite(n) && n >= 0) {
      const rounded = Math.round(n);
      if (rounded <= MAX_AMOUNT_CENTS) return rounded;
    }
  }
  return null;
}

export function parseIsoDate(raw: unknown): string {
  // The quote's date is the workstation's day, the same one the form and the PDF print,
  // so an issue at 18:00 cannot record tomorrow (ADR-0012).
  const today = todayIsoDate();
  if (typeof raw !== 'string') return today;
  const trimmed = raw.trim();
  if (!ISO_DATE_REGEX.test(trimmed)) {
    throw new ValidationError('Quote date must be in YYYY-MM-DD format.');
  }
  const parsed = new Date(`${trimmed}T00:00:00Z`);
  // A round trip through UTC midnight, not "today": it only proves the string names a real
  // day, and must answer the same whatever the workstation's timezone is.
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== trimmed) {
    throw new ValidationError('Invalid calendar date.');
  }
  return trimmed;
}

/**
 * A date the seller states outright — the Completed Date — read strictly: a string naming a
 * real calendar day in YYYY-MM-DD, or a ValidationError. Unlike the quote's own date, an
 * absent or malformed value is never read as today: the day the work was done is a fact the
 * seller records, not a default the server assumes.
 */
export function parseStrictIsoDate(raw: unknown, label: string): string {
  if (typeof raw !== 'string') {
    throw new ValidationError(`${label} must be in YYYY-MM-DD format.`);
  }
  const trimmed = raw.trim();
  if (!ISO_DATE_REGEX.test(trimmed)) {
    throw new ValidationError(`${label} must be in YYYY-MM-DD format.`);
  }
  const parsed = new Date(`${trimmed}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== trimmed) {
    throw new ValidationError('Invalid calendar date.');
  }
  return trimmed;
}

export function parseOptionalCustomerName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed ? trimmed.slice(0, 120) : null;
}

/**
 * The Customer's address: one free-text line, longer than a name because a street, a city and
 * a postal code have to fit on it.
 */
export function parseOptionalCustomerAddress(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed ? trimmed.slice(0, 200) : null;
}

export function parseOptionalSellerName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed ? trimmed.slice(0, 120) : null;
}

/**
 * Parses an optional percentage against a whitelist. Unset stays absent — `null`, never `0` —
 * so "no Down Payment" and "0%" cannot be confused, and anything outside the offered values
 * is refused rather than stored.
 */
export function parseOptionalPct(
  raw: unknown,
  allowed: readonly number[],
  label = 'Percentage'
): number | null {
  // An empty form value means "not chosen", whether it arrives as null, '' or blanks.
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'string' && raw.trim() === '') return null;
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim()) : Number.NaN;
  if (!Number.isInteger(n) || !allowed.includes(n)) {
    throw new ValidationError(`${label} must be ${allowed.map((pct) => `${pct}%`).join(' or ')}, or left unset.`);
  }
  return n;
}

/** One Line as the catalog prices it, before it is known whether a Product or a Component bills it. */
export interface PricedQuoteLine {
  source_product_id: number;
  /** Null when the Product offers no Colors, so the Line carries none (ADR-0009). */
  source_color_id: number | null;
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
  /** The Unit the Line bills in; the quantity beside it is footage or a piece count. Null is Fixed Price: no quantity, the Price charged once. */
  unit: ProductUnit;
  quantity: number | null;
  note: string | null;
  line_total_cents: number;
}

/** A Product's Line: what the quote bills, with the Components supplied under it (ADR-0006). */
export interface ValidatedQuoteLine extends PricedQuoteLine {
  components: ValidatedComponentLine[];
}

/**
 * A Service's Line: the Service it was sold from, the Type that says what its amount already
 * contains, and the amount it bills per unit — an Each Service's own Price in this build, so a
 * line of `quantity` such Prices (ADR-0019, ADR-0021).
 */
export interface PricedServiceLine {
  source_service_id: number;
  /** The name the Line reads by, which is the Service's own. */
  service_name: string;
  service_image_path: string | null;
  service_type: ServiceType;
  unit: QuoteLineUnit;
  /**
   * The ceiling of the Charge the seller picked, which is what names it in the archive and what a
   * copy re-resolves the Charge by; null for an Each Line, whose amount is per unit (ADR-0022).
   */
  ceiling_qty: number | null;
  /** The range that Charge covered, written out at issue; null for an Each Line. */
  service_range: string | null;
  /** The amount the Line bills per unit: an Each Service's Price, or the picked Charge's. */
  price_cents: number;
  quantity: number | null;
  note: string | null;
  line_total_cents: number;
}

/**
 * A Service Line as the quote issues it: the Service priced from the catalog, and the goods the
 * work uses listed beneath it (GLOSSARY: Products & Components). The goods are read after the
 * Line is priced, which is why they are not part of what the pricer answers.
 */
export interface ValidatedServiceLine extends PricedServiceLine {
  /**
   * The goods the work uses, listed beneath the Service and no Lines of their own. Each is
   * priced exactly as a Product Line is, and carries Include in Price of its own.
   */
  products: ValidatedServiceGood[];
}

/**
 * One Product beneath a Service: a Product Line in every way — its own Material Type, Size,
 * Color, quantity and Components — and the one thing a Line of its own never states, whether
 * its cost sits inside the Service's amount or beside it (GLOSSARY: Include in Price).
 */
export interface ValidatedServiceGood extends ValidatedQuoteLine {
  in_total: boolean;
}


/** A Component's Line: priced exactly like a Product's, and counted only when it is Include in Price. */
export interface ValidatedComponentLine extends PricedQuoteLine {
  in_total: boolean;
}

/** A Component is Include in Price only when the payload says so: every Component starts out of it. */
function parseInTotal(raw: unknown): boolean {
  return raw === true || raw === 'true';
}

/**
 * Prepares the lookups once per quote rather than once per Line, and prices one payload Line
 * from the catalog as it stands at the moment of quoting — its own Material Type, its own
 * Size, its own Product's Unit — so a changed catalog figure is read here and nowhere else
 * (ADR-0003).
 * A Component prices through the same function, which is why a part cannot be billed at
 * anything but its own Price.
 */
function createLinePricer(options: {
  requireAvailable: boolean;
  /**
   * True for a quote that records no quantity and no note: its Lines are read for everything
   * else a Line must state, and demand neither, so nothing on them is priced.
   */
  withoutQuantityAndNotes: boolean;
}) {
  const { requireAvailable, withoutQuantityAndNotes } = options;
  const db = getDb();
  const getProd = db.prepare('SELECT * FROM metal_products WHERE id = ?');
  const getColor = db.prepare('SELECT * FROM metal_colors WHERE id = ?');
  const getColors = db.prepare('SELECT * FROM metal_colors ORDER BY sort_order ASC, id ASC');
  const getProductColorIds = db.prepare(
    'SELECT color_id FROM product_colors WHERE product_id = ? ORDER BY sort_order ASC, id ASC'
  );
  const getProductMaterials = db.prepare(
    'SELECT * FROM product_materials WHERE product_id = ? ORDER BY sort_order ASC, id ASC'
  );
  const getMaterialSizes = db.prepare(
    'SELECT * FROM product_material_sizes WHERE material_id = ? ORDER BY sort_order ASC, id ASC'
  );

  return (payload: unknown, options: { asComponent: boolean }): PricedQuoteLine => {
    const item = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
    const productId = parsePositiveInt(item.product_id);
    if (!productId) {
      throw new ValidationError('Every quote line must have a product selected.');
    }
    // A Color is optional in the payload: the Product decides whether one can be chosen.
    const colorId = parsePositiveInt(item.color_id);

    // A quote that records no note carries none, whatever a payload still holds from before
    // the seller turned its quantity and notes off.
    const note =
      !withoutQuantityAndNotes && typeof item.note === 'string' && item.note.trim()
        ? item.note.trim().slice(0, 500)
        : null;

    const product = getProd.get(productId) as MetalProductRow | undefined;

    if (!product || (requireAvailable && !product.is_available)) {
      throw new ValidationError('One or more selected products are unavailable or deleted.');
    }

    // The Line bills in its Product's Unit, whichever one a payload claims: the catalog's
    // answer is the only one, so an older screen cannot bill by the piece a Product sells by
    // the foot (ADR-0011).
    const unit = productUnit(product);

    // The quantity is read in that Unit: footage in feet, a count in pieces. A Fixed Price
    // Line has none at all, and one a payload sends is ignored rather than refused — a Copied
    // Quote whose Product has since become Fixed Price opens with no quantity, instead of
    // failing over a measure its Product no longer sells in.
    let quantity: number | null = null;
    if (unit !== null && !withoutQuantityAndNotes) {
      const typed = Number(item.quantity);
      if (!Number.isFinite(typed) || typed <= 0 || typed > MAX_LINE_QUANTITY) {
        throw new ValidationError(
          `Every quote line must have ${UNIT_WORDS[unit].quantityLabel} between 0 and ${MAX_LINE_QUANTITY}.`
        );
      }
      // A piece is a whole thing: half a bracket is a length someone typed into the wrong Unit.
      if (UNIT_WORDS[unit].whole && !Number.isInteger(typed)) {
        throw new ValidationError('Every quote line billed in pieces must have a whole number of pieces.');
      }
      quantity = typed;
    }

    // A Product offers its own Colors (ADR-0009): a Line may name only one of them, and a
    // Product offering none leaves its Lines with no Color at all — nothing to pick, and
    // nothing the quote could print beside them.
    const productColorIds = (getProductColorIds.all(product.id) as Array<{ color_id: number }>).map(
      (row) => row.color_id
    );
    const colorChoice = { all_colors: product.all_colors, color_ids: productColorIds };
    const catalogColors = getColors.all() as MetalColorRow[];
    const offered = offeredColors(colorChoice, catalogColors);
    const quotable = quotableColors(colorChoice, catalogColors);
    const color =
      colorId === null ? undefined : (getColor.get(colorId) as MetalColorRow | undefined);

    if (offered.length === 0) {
      if (color) {
        throw new ValidationError(
          `Product "${product.name}" offers no colors, so its line cannot carry one.`
        );
      }
    } else if (quotable.length === 0) {
      // A Product that offers Colors and has none left to sell cannot be quoted at all: there
      // is no Color a Line could carry, and asking for one would ask for something the catalog
      // does not have (ADR-0013).
      throw new ValidationError(noAvailableColorsReason(product.name));
    } else {
      if (!color) {
        throw new ValidationError(
          `Every quote line for "${product.name}" must have a Color selected.`
        );
      }
      if (!offered.some((option) => option.id === color.id)) {
        throw new ValidationError(
          `Color "${color.name}" is not offered for product "${product.name}".`
        );
      }
      if (requireAvailable && !color.is_available) {
        throw new ValidationError('One or more selected colors are unavailable or deleted.');
      }
    }

    // A Component's Line carries no note (GLOSSARY): it is a part supplied with its Product,
    // and the Product's Price already covers what a part costs. Refused rather than quietly
    // corrected — a note on a part would print nowhere the seller could see it.
    if (options.asComponent && note !== null) {
      throw new ValidationError(
        `Component "${product.name}" cannot carry a note: a Component's Line is the part and nothing else.`
      );
    }

    // Material type: comes from the product's product_materials rows (each with its own
    // price per linear ft). The selection must match one of them, and is required because
    // a Product without any is a Preview and was refused above.
    const productMaterials = getProductMaterials.all(product.id) as Array<{
      id: number;
      name: string;
      price_per_lf_cents: number;
    }>;

    // A Product with no Material Types is a Preview: saved for completion later, and
    // never sold, so no Price it carries can be quoted from.
    if (isPreview(productMaterials)) {
      throw new ValidationError(
        `Product "${product.name}" has no material types yet, so it cannot be quoted.`
      );
    }

    const rawMaterialType =
      typeof item.material_type === 'string' ? item.material_type.trim().slice(0, 200) : '';
    if (!rawMaterialType) {
      throw new ValidationError(`Every quote line for "${product.name}" must have a Material Type selected.`);
    }
    const selectedMaterial = productMaterials.find((m) => m.name === rawMaterialType);
    if (!selectedMaterial) {
      throw new ValidationError(
        `Material Type "${rawMaterialType}" is not defined for product "${product.name}".`
      );
    }

    // Size: required whenever the selected Material Type has Sizes, and must be one of
    // them — a Line is never priced from a Size the catalog does not sell. The issued
    // line stores the Size's Dimensions (storage is unchanged: the existing dimension
    // columns are filled from the selected Size, and the label is re-derived on render).
    const materialSizes = getMaterialSizes.all(selectedMaterial.id) as Array<{
      id: number;
      price_per_lf_cents: number;
      width_in: number | null;
      gauge: string | null;
      length_ft: number | null;
    }>;
    const sizeId = parsePositiveInt(item.size_id);
    let selectedSize: (typeof materialSizes)[number] | null = null;
    let widthIn: number | null = null;
    let gauge: string | null = null;
    let lengthFt: number | null = null;
    if (materialSizes.length > 0) {
      if (!sizeId) {
        throw new ValidationError(
          `Every quote line for "${product.name}" whose Material Type "${rawMaterialType}" has sizes must have a Size selected.`
        );
      }
      selectedSize = materialSizes.find((s) => s.id === sizeId) ?? null;
      if (!selectedSize) {
        throw new ValidationError(
          `Size #${sizeId} is not defined for Material Type "${rawMaterialType}" of product "${product.name}".`
        );
      }
      widthIn = selectedSize.width_in;
      gauge = selectedSize.gauge;
      lengthFt = selectedSize.length_ft;
    } else if (sizeId) {
      throw new ValidationError(
        `Material Type "${rawMaterialType}" of product "${product.name}" has no sizes.`
      );
    }

    // Base price is resolved in the shared module: selected Size, else Material Type,
    // else the legacy product price (products that carry no material types).
    const basePriceCents = resolvePricePerLfCents({
      size: selectedSize,
      materialType: selectedMaterial,
      product,
      materialTypes: productMaterials,
    });
    if (basePriceCents === null) {
      throw new ValidationError(`Product "${product.name}" has no price to quote from.`);
    }
    // The Line's money comes from the shared module, so the issued figure and the one the
    // quote view shows are the same expression. The Product carries it: a Color adds
    // nothing (ADR-0007). A quote that records no quantity bills nothing at all, so its Lines
    // carry no figure for the document's Total Price column to print.
    const lineTotal = withoutQuantityAndNotes
      ? 0
      : lineTotalCents({ quantity, pricePerUnitCents: basePriceCents });

    return {
      source_product_id: product.id,
      source_color_id: color?.id ?? null,
      product_name: product.name,
      product_image_path: product.image_path,
      material_type: rawMaterialType,
      width_in: widthIn,
      gauge,
      length_ft: lengthFt,
      // Empty when the Product offers no Colors: nothing was chosen, and the quote prints no
      // swatch for such a Line.
      color_name: color?.name ?? '',
      color_hex: color?.hex_code ?? '',
      product_price_per_lf_cents: basePriceCents,
      // Zero on every Line written since Colors stopped carrying money; the column stays so
      // the rows sold with a colour surcharge still read back through this one path.
      color_price_per_lf_cents: 0,
      combined_price_per_lf_cents: basePriceCents,
      unit,
      quantity,
      note,
      line_total_cents: lineTotal,
    };
  };
}

/**
 * The options every Line of a payload is read under: whether the catalog must still sell what
 * the Line names, and whether the quote records a quantity and a note at all.
 */
interface LineReadingOptions {
  requireAvailable: boolean;
  withoutQuantityAndNotes?: boolean;
  /**
   * The kind of quote the payload is, which every Line must belong to. A caller that names
   * none is building a Product Quote, which is every quote this build has made.
   */
  kind?: QuoteKind;
}

/**
 * The Lines a payload carries as a list, refusing one that holds none or holds more than a
 * document can print. Both builders read their Lines through here, so the two kinds stop at the
 * same bounds (ADR-0021: the limit bounds the document).
 */
function readPayloadLines(rawItemsInput: unknown, kind: QuoteKind): unknown[] {
  const rawItems = Array.isArray(rawItemsInput) ? rawItemsInput : [];
  if (rawItems.length === 0) {
    throw new ValidationError(
      kind === 'service'
        ? 'Add at least one complete service line.'
        : 'Add at least one complete product line.'
    );
  }
  if (rawItems.length > MAX_QUOTE_ITEMS) {
    throw new ValidationError(`A single quote cannot exceed ${MAX_QUOTE_ITEMS} line items.`);
  }
  return rawItems;
}

export function validateAndBuildQuoteLines(
  rawItemsInput: unknown,
  options: LineReadingOptions
): { items: ValidatedQuoteLine[]; totalCents: number } {
  const kind = options.kind ?? DEFAULT_QUOTE_KIND;
  const rawItems = readPayloadLines(rawItemsInput, kind);
  return validateAndBuildProductLines(rawItems, options);
}

/**
 * The sentence a Service Line is refused with when it names no Charge, or one this Service does
 * not state. Both read the same way, because both leave the row with nothing to bill with.
 */
function missingChargeRefusal(
  serviceName: string,
  ceilingQty: number | null,
  unit: ServiceUnit
): string {
  if (ceilingQty === null) {
    return `Service "${serviceName}" has no charge picked, so this line has nothing to bill with.`;
  }
  return `Service "${serviceName}" has no charge ending at ${formatCeiling(ceilingQty)} ${
    UNIT_WORDS[unit].symbol
  }.`;
}

/**
 * Prices one Service Line from the catalog as it stands at the moment of quoting: the Service
 * exists and is still sold, it has something to bill with, and each figure the row states is one
 * the catalog backs. A Service's amount is never carried by the payload — the catalog holds it
 * and is re-read here, as a Product's Price is (ADR-0003) — and a Charge the seller picked is
 * re-read by its ceiling (ADR-0022).
 */
function createServiceLinePricer(options: {
  requireAvailable: boolean;
  withoutQuantityAndNotes: boolean;
}): (payload: unknown) => PricedServiceLine {
  const { requireAvailable, withoutQuantityAndNotes } = options;
  const db = getDb();
  const getService = db.prepare('SELECT * FROM services WHERE id = ?');
  const getCharges = db.prepare(
    'SELECT ceiling_qty, price_cents FROM service_charges WHERE service_id = ? ORDER BY sort_order ASC, id ASC'
  );

  return (payload: unknown): PricedServiceLine => {
    const item = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
    const serviceId = parsePositiveInt(item.service_id);
    if (!serviceId) {
      throw new ValidationError('Every quote line must have a service selected.');
    }

    const service = getService.get(serviceId) as ServiceRow | undefined;
    if (!service) {
      throw new ValidationError('One or more selected services are unavailable or deleted.');
    }

    const charges = getCharges.all(service.id) as Array<{ ceiling_qty: number; price_cents: number }>;
    const amounts = { unit: service.unit, price_cents: service.price_cents, charges };
    // The Status the Services card prints is the rule the quote quotes by: a Service with
    // nothing to bill with is a Preview and is refused first, because Preview outranks being
    // withheld (GLOSSARY).
    const status = serviceStatus(amounts, service.is_available === 1);
    if (status === 'preview') {
      throw new ValidationError(
        `Service "${service.name}" has no price yet, so it cannot be quoted.`
      );
    }
    if (requireAvailable && status !== 'available') {
      throw new ValidationError('One or more selected services are unavailable or deleted.');
    }

    // A Service bills one of three ways, and its measure says which (ADR-0022): a count of work
    // in Each, a Charge picked for a job priced whole, and that Charge once per worker in the
    // Worker-hour. Only Each prices itself from the catalog's own figure.
    const countKind = serviceLineCountKind(service.unit);
    const ceilingQty = countKind === 'count' ? null : parseCeilingQuantity(item.ceiling_qty);
    const picked = countKind === 'count' ? null : servicePricePoint(amounts, ceilingQty);
    if (countKind !== 'count' && picked === null) {
      throw new ValidationError(missingChargeRefusal(service.name, ceilingQty, service.unit));
    }
    // The range as the catalog writes it, kept with the Line so an edited catalog cannot rewrite
    // an invoice already issued (ADR-0022).
    const serviceRange = picked?.rangeLabel ?? null;
    const priceCents = picked?.priceCents ?? service.price_cents;
    if (priceCents === null) {
      throw new ValidationError(
        `Service "${service.name}" has no price yet, so it cannot be quoted.`
      );
    }

    // A quote that records no note carries none, whatever a payload still holds.
    const note =
      !withoutQuantityAndNotes && typeof item.note === 'string' && item.note.trim()
        ? item.note.trim().slice(0, 500)
        : null;

    // The count the row states, in the measure its Service charges by — and none at all by the
    // foot or the square foot, where the picked Charge is the whole of what the row bills. A
    // quote that records no quantity states none either, whatever the payload still holds.
    let quantity: number | null = null;
    if (countKind !== 'none' && !withoutQuantityAndNotes) {
      const typed = Number(item.quantity);
      if (!Number.isFinite(typed) || typed <= 0 || typed > MAX_LINE_QUANTITY) {
        throw new ValidationError(
          `Every quote line must have ${UNIT_WORDS[service.unit].quantityLabel} between 0 and ${MAX_LINE_QUANTITY}.`
        );
      }
      if (!Number.isInteger(typed)) {
        throw new ValidationError(
          countKind === 'crew'
            ? 'A Labor line bills a whole number of workers, one or more.'
            : 'Every quote line billed in Each must be a whole count of work.'
        );
      }
      quantity = typed;
    }

    // The Line's money comes from the shared module the quote screen reads, so the figure the
    // seller watched and the figure issued are the same expression. A quote that records no
    // quantity bills nothing at all.
    const lineTotal = withoutQuantityAndNotes
      ? 0
      : (serviceLineTotalCents({
          unit: service.unit,
          pricePerUnitCents: service.price_cents,
          charges,
          ceilingQty,
          quantity,
        }) ?? 0);

    return {
      source_service_id: service.id,
      service_name: service.name,
      service_image_path: service.image_path,
      service_type: service.type,
      unit: service.unit,
      ceiling_qty: ceilingQty,
      service_range: serviceRange,
      price_cents: priceCents,
      quantity,
      note,
      line_total_cents: lineTotal,
    };
  };
}

/**
 * The Lines of a Service Quote: one kind of row at the top, each Service priced from what the
 * catalog holds, with the goods the work uses listed beneath it. It is the Service side of
 * `validateAndBuildQuoteLines`, and the two are never asked for one payload: a quote holds one
 * kind of Line (ADR-0021).
 */
export function validateAndBuildServiceQuoteLines(
  rawItemsInput: unknown,
  options: LineReadingOptions
): { items: ValidatedServiceLine[]; totalCents: number } {
  const rawItems = readPayloadLines(rawItemsInput, 'service');
  const priceLine = createServiceLinePricer({
    requireAvailable: options.requireAvailable,
    withoutQuantityAndNotes: options.withoutQuantityAndNotes === true,
  });

  // The goods a Service carries are Product Lines, and every rule a Product Line obeys is
  // already written once: they are read through the Product builder, one Line at a time. What
  // this adds is the one rule a Line of its own never states — where its cost sits (ADR-0021).
  const readGoods = (row: Record<string, unknown>, serviceName: string): ValidatedServiceGood[] => {
    const rawProducts = row.products;
    if (rawProducts === undefined || rawProducts === null) return [];
    if (!Array.isArray(rawProducts)) {
      throw new ValidationError(`The products beneath "${serviceName}" must be a list.`);
    }

    return rawProducts.map((rawGood) => {
      const good = rawGood && typeof rawGood === 'object' ? (rawGood as Record<string, unknown>) : {};
      // A good is listed beneath the Service that uses it, where no Notes column stands: a note
      // on it would print nowhere, so it is refused rather than quietly dropped.
      if (typeof good.note === 'string' && good.note.trim()) {
        throw new ValidationError(
          'A Product listed beneath a Service cannot carry a note: its row is the good and nothing else.'
        );
      }

      const { items: priced } = validateAndBuildProductLines([good], {
        ...options,
        kind: 'product',
      });
      const [line] = priced;
      return { ...line, in_total: parseInTotal(good.in_total) };
    });
  };

  const items: ValidatedServiceLine[] = [];
  let totalCents = 0;
  // Every row the document prints, nested ones included: the limit bounds the document, and a
  // good beneath a Service prints like any other row (ADR-0021).
  let documentRows = 0;

  for (const [index, row] of rawItems.entries()) {
    // One kind of line per quote: a Service Quote holds no Product's Line of its own, the goods
    // a job uses arriving beneath the Service.
    const wrongKind = lineKindRefusal(
      row && typeof row === 'object' ? (row as Record<string, unknown>).kind : undefined,
      index + 1,
      'service'
    );
    if (wrongKind !== null) throw new ValidationError(wrongKind);
    const line = priceLine(row);
    const products = readGoods(
      row && typeof row === 'object' ? (row as Record<string, unknown>) : {},
      line.service_name
    );

    documentRows += 1 + products.reduce((rows, good) => rows + 1 + good.components.length, 0);
    if (documentRows > MAX_QUOTE_ITEMS) {
      throw new ValidationError(`A single quote cannot exceed ${MAX_QUOTE_ITEMS} line items.`);
    }

    // A good counts toward the Grand Total only when it is Include in Price, and its Components
    // only inside a good that is: one cost cannot sit inside two amounts (GLOSSARY).
    for (const good of products) {
      if (!good.in_total && good.components.some((component) => component.in_total)) {
        throw new ValidationError(
          `Component of "${good.product_name}" cannot be Include in Price: a Product outside the price is outside it for its parts too.`
        );
      }
      totalCents += goodBilledCents({
        in_total: good.in_total,
        cents: good.line_total_cents,
        components: good.components.map((component) => ({
          in_total: component.in_total,
          cents: component.line_total_cents,
        })),
      });
    }

    totalCents += line.line_total_cents;
    items.push({ ...line, products });
  }
  return { items, totalCents };
}

/**
 * The Lines of a Product Quote: each a Product priced from the catalog, with the Components it
 * declares supplied beneath it (ADR-0005, ADR-0006).
 */
function validateAndBuildProductLines(
  rawItems: unknown[],
  options: LineReadingOptions
): { items: ValidatedQuoteLine[]; totalCents: number } {
  const kind: QuoteKind = 'product';
  const db = getDb();
  const getProd = db.prepare('SELECT * FROM metal_products WHERE id = ?');
  const priceLine = createLinePricer({
    requireAvailable: options.requireAvailable,
    withoutQuantityAndNotes: options.withoutQuantityAndNotes === true,
  });
  const getDeclaredComponents = db.prepare(
    'SELECT component_product_id FROM product_components WHERE parent_product_id = ? ORDER BY sort_order ASC, id ASC'
  );
  // The offer behind a Component's own Product, so the repeat rule reads a colourless part the
  // way the window reads it (ADR-0009).
  const getProductColorIds = db.prepare(
    'SELECT color_id FROM product_colors WHERE product_id = ? ORDER BY sort_order ASC, id ASC'
  );
  const getColors = db.prepare('SELECT * FROM metal_colors ORDER BY sort_order ASC, id ASC');

  const catalogColors = getColors.all() as MetalColorRow[];
  const items: ValidatedQuoteLine[] = [];
  let totalCents = 0;

  // Every row the document prints, the Components beneath each Line included: the limit bounds
  // the document, and a part prints as a row of its own (ADR-0021).
  const documentRows = rawItems.reduce<number>(
    (rows, raw) =>
      rows + 1 + (Array.isArray((raw as { components?: unknown })?.components)
        ? (raw as { components: unknown[] }).components.length
        : 0),
    0
  );
  if (documentRows > MAX_QUOTE_ITEMS) {
    throw new ValidationError(`A single quote cannot exceed ${MAX_QUOTE_ITEMS} line items.`);
  }

  for (const [index, row] of rawItems.entries()) {
    const item = row && typeof row === 'object' ? (row as Record<string, unknown>) : {};
    // One kind of line per quote: a Line of the other kind would print a row the document has no
    // columns for, so it is refused before anything is priced (ADR-0021).
    const wrongKind = lineKindRefusal(item.kind, index + 1, kind);
    if (wrongKind !== null) throw new ValidationError(wrongKind);
    const line = priceLine(item, { asComponent: false });
    totalCents += line.line_total_cents;

    // A Line adds only the Components its Product declares (ADR-0005), and a quote expands
    // exactly one level, so none of them carries Components of its own (ADR-0006).
    const components: ValidatedComponentLine[] = [];
    // What makes each row a variant of its part rather than a repeat of it.
    const variants: ComponentVariant[] = [];
    if (item.components !== undefined && item.components !== null) {
      if (!Array.isArray(item.components)) {
        throw new ValidationError(`The components of "${line.product_name}" must be a list.`);
      }
      const declared = new Set(
        (getDeclaredComponents.all(line.source_product_id) as Array<{ component_product_id: number }>).map(
          (declaration) => declaration.component_product_id
        )
      );

      for (const rawComponent of item.components) {
        const componentItem =
          rawComponent && typeof rawComponent === 'object'
            ? (rawComponent as Record<string, unknown>)
            : {};
        const componentId = parsePositiveInt(componentItem.product_id);
        const componentRow =
          componentId === null
            ? undefined
            : (getProd.get(componentId) as MetalProductRow | undefined);
        const componentName =
          componentRow?.name ?? (componentId === null ? 'A component' : `Product #${componentId}`);

        if (Array.isArray(componentItem.components) && componentItem.components.length > 0) {
          throw new ValidationError(
            `Component "${componentName}" cannot carry Components of its own: a quote adds only the Components a Product declares, one level deep.`
          );
        }
        if (componentId === null || !declared.has(componentId)) {
          throw new ValidationError(
            `Product "${line.product_name}" does not declare "${componentName}" as a Component, so it cannot be added to its Line.`
          );
        }

        const priced = priceLine(componentItem, { asComponent: true });
        const component: ValidatedComponentLine = { ...priced, in_total: parseInTotal(componentItem.in_total) };
        components.push(component);
        // Whether this part offers a Color it can be sold in, asked with the one helper the
        // window asks: a part offering none is complete without one, so two such rows are the
        // same part billed twice (ADR-0009).
        const componentColorChoice: ProductColorChoice = {
          all_colors: componentRow?.all_colors ?? 0,
          color_ids: (getProductColorIds.all(componentId) as Array<{ color_id: number }>).map(
            (colorRow) => colorRow.color_id
          ),
        };
        variants.push({
          productId: component.source_product_id,
          materialType: component.material_type ?? '',
          // The Size is the payload's, since a priced Line keeps only its Dimensions.
          sizeId: parsePositiveInt(componentItem.size_id),
          colorId: component.source_color_id,
          colorRequired: quotableColors(componentColorChoice, catalogColors).length > 0,
        });
        // A Component already sits inside the Price of the Product it came with, so it joins
        // the Grand Total only when it is Include in Price (GLOSSARY).
        if (component.in_total) totalCents += component.line_total_cents;
      }

      // The same part may appear twice only as a different variant; an identical row would
      // bill one part twice, which is the accident the rule exists to prevent.
      const repeated = repeatedComponentRowIndex(variants);
      if (repeated !== null) {
        throw new ValidationError(
          repeatedComponentMessage(repeated + 1, components[repeated].product_name)
        );
      }
    }

    items.push({ ...line, components });
  }

  return { items, totalCents };
}

export function sendBufferDownload(
  res: Response,
  contentType: string,
  filename: string,
  buf: Buffer
): void {
  const safeFilename = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
  res.send(buf);
}
