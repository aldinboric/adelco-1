import type { Response } from 'express';
import { normalizeHexStrict } from '../shared/hex.ts';
import { lineTotalCents } from '../shared/lineTotal.ts';
import { isPreview } from '../shared/preview.ts';
import { offeredColors } from '../shared/productColor.ts';
import {
  type ComponentVariant,
  repeatedComponentMessage,
  repeatedComponentRowIndex,
} from '../shared/quoteComponents.ts';
import { resolvePricePerLfCents } from '../shared/size.ts';
import { type LineUnit, parseLineUnit, UNIT_WORDS } from '../shared/unit.ts';
import { getDb, type MetalColorRow, type MetalProductRow } from './db.ts';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/** User-facing validation error — safe to send to the client. Anything else is logged server-side only. */
export class ValidationError extends Error {}

export const MAX_PRICE_CENTS = 100_000_000; // $1,000,000.00 max
export const MAX_LINE_QUANTITY = 1_000_000;
export const MAX_QUOTE_ITEMS = 200;

export function paramAsString(raw: string | string[] | undefined): string {
  if (Array.isArray(raw)) return raw[0] ?? '';
  return raw ?? '';
}

export function parsePositiveInt(raw: unknown): number | null {
  const str = Array.isArray(raw) ? raw[0] : raw;
  const n = typeof str === 'number' ? str : Number(str);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

export function normalizeHex(raw: unknown): string | null {
  return normalizeHexStrict(raw);
}

export function parseCents(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= MAX_PRICE_CENTS) {
    return raw;
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 0) {
      const rounded = Math.round(n);
      if (rounded <= MAX_PRICE_CENTS) return rounded;
    }
  }
  return null;
}

export function parseIsoDate(raw: unknown): string {
  const today = new Date().toISOString().slice(0, 10);
  if (typeof raw !== 'string') return today;
  const trimmed = raw.trim();
  if (!ISO_DATE_REGEX.test(trimmed)) {
    throw new ValidationError('Quote date must be in YYYY-MM-DD format.');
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
  /** The Unit the Line bills in; the quantity beside it is footage or a piece count. */
  unit: LineUnit;
  linear_feet: number;
  additional_costs_cents: number;
  additional_costs_description: string | null;
  note: string | null;
  line_total_cents: number;
}

/** A Product's Line: what the quote bills, with the Components supplied under it (ADR-0006). */
export interface ValidatedQuoteLine extends PricedQuoteLine {
  components: ValidatedComponentLine[];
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
 * Size, its own Unit — so a changed catalog figure is read here and nowhere else (ADR-0003).
 * A Component prices through the same function, which is why a part cannot be billed at
 * anything but its own Price.
 */
function createLinePricer(requireAvailable: boolean) {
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

    // A payload that names no Unit bills in linear feet, so everything written before a
    // Line could choose keeps quoting unchanged; a Unit it does not bill in is refused.
    const unit = parseLineUnit(item.unit);
    if (!unit) {
      throw new ValidationError('Every quote line must bill in linear feet or in pieces.');
    }

    // The quantity is read in the Line's Unit: footage in feet, a count in pieces.
    const quantity = Number(item.linear_feet);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > MAX_LINE_QUANTITY) {
      throw new ValidationError(
        `Every quote line must have ${UNIT_WORDS[unit].quantityLabel} between 0 and ${MAX_LINE_QUANTITY}.`
      );
    }
    // A piece is a whole thing: half a bracket is a length someone typed into the wrong Unit.
    if (UNIT_WORDS[unit].whole && !Number.isInteger(quantity)) {
      throw new ValidationError('Every quote line billed in pieces must have a whole number of pieces.');
    }

    let additionalCostsCents = 0;
    if (
      item.additional_costs_cents !== undefined &&
      item.additional_costs_cents !== null &&
      item.additional_costs_cents !== ''
    ) {
      const parsedAdd = parseCents(item.additional_costs_cents);
      if (parsedAdd === null) {
        throw new ValidationError('Additional Costs must be a valid non-negative amount.');
      }
      additionalCostsCents = parsedAdd;
    }

    const additionalCostsDescription =
      typeof item.additional_costs_description === 'string' &&
      item.additional_costs_description.trim()
        ? item.additional_costs_description.trim().slice(0, 200)
        : null;

    const note =
      typeof item.note === 'string' && item.note.trim() ? item.note.trim().slice(0, 500) : null;

    const product = getProd.get(productId) as MetalProductRow | undefined;

    if (!product || (requireAvailable && !product.is_available)) {
      throw new ValidationError('One or more selected products are unavailable or deleted.');
    }

    // A Product offers its own Colors (ADR-0009): a Line may name only one of them, and a
    // Product offering none leaves its Lines with no Color at all — nothing to pick, and
    // nothing the quote could print beside them.
    const productColorIds = (getProductColorIds.all(product.id) as Array<{ color_id: number }>).map(
      (row) => row.color_id
    );
    const offered = offeredColors(
      { all_colors: product.all_colors, color_ids: productColorIds },
      getColors.all() as MetalColorRow[]
    );
    const color =
      colorId === null ? undefined : (getColor.get(colorId) as MetalColorRow | undefined);

    if (offered.length === 0) {
      if (color) {
        throw new ValidationError(
          `Product "${product.name}" offers no colors, so its line cannot carry one.`
        );
      }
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

    // A Component's Line carries neither Additional Costs nor a note (GLOSSARY): it is a part
    // supplied with its Product, and the Product's Price already covers what a part costs.
    // Refused rather than quietly corrected — money typed onto a part would be billed
    // nowhere or twice, and either way the seller could not tell which.
    if (options.asComponent) {
      if (additionalCostsCents > 0 || additionalCostsDescription !== null) {
        throw new ValidationError(
          `Component "${product.name}" cannot carry Additional Costs: a Component's Line is the part and nothing else.`
        );
      }
      if (note !== null) {
        throw new ValidationError(
          `Component "${product.name}" cannot carry a note: a Component's Line is the part and nothing else.`
        );
      }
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
    // nothing (ADR-0007).
    const lineTotal = lineTotalCents({
      quantity,
      pricePerUnitCents: basePriceCents,
      additionalCostsCents,
    });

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
      linear_feet: quantity,
      additional_costs_cents: additionalCostsCents,
      additional_costs_description: additionalCostsDescription,
      note,
      line_total_cents: lineTotal,
    };
  };
}

export function validateAndBuildQuoteLines(
  rawItemsInput: unknown,
  options: { requireAvailable: boolean }
): { items: ValidatedQuoteLine[]; totalCents: number } {
  const rawItems = Array.isArray(rawItemsInput) ? rawItemsInput : [];
  if (rawItems.length === 0) {
    throw new ValidationError('Add at least one complete product line.');
  }
  if (rawItems.length > MAX_QUOTE_ITEMS) {
    throw new ValidationError(`A single quote cannot exceed ${MAX_QUOTE_ITEMS} line items.`);
  }

  const db = getDb();
  const getProd = db.prepare('SELECT * FROM metal_products WHERE id = ?');
  const priceLine = createLinePricer(options.requireAvailable);
  const getDeclaredComponents = db.prepare(
    'SELECT component_product_id FROM product_components WHERE parent_product_id = ? ORDER BY sort_order ASC, id ASC'
  );

  const items: ValidatedQuoteLine[] = [];
  let totalCents = 0;

  for (const row of rawItems) {
    const item = row && typeof row === 'object' ? (row as Record<string, unknown>) : {};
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
        variants.push({
          productId: component.source_product_id,
          materialType: component.material_type ?? '',
          // The Size is the payload's, since a priced Line keeps only its Dimensions.
          sizeId: parsePositiveInt(componentItem.size_id),
          colorId: component.source_color_id,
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
