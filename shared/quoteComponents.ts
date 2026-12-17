// The one place that answers what a Component row on a quote is, so the window that adds the
// rows and the server that prices them agree. A Component may appear twice only when its
// Material Type, Size or Color differs: an otherwise identical row is the same part, and
// billing it twice is the accident this rule exists to prevent (ADR-0005).

import { type ProductUnit, UNIT_WORDS } from './unit.ts';

/**
 * What identifies a Component row: the part it names, and the three choices that make it a
 * variant rather than a repeat.
 */
export interface ComponentVariant {
  /** The Component's own Product id, or null while the row names none. */
  productId: number | null;
  materialType: string;
  sizeId: number | null;
  colorId: number | null;
  /**
   * Whether the row is held to a Color at all: false when the Component's own Product offers
   * none it can be sold in (ADR-0009). Absent means it is, so a row that says nothing is held
   * to the rule it has always been held to.
   */
  colorRequired?: boolean;
}

/**
 * What a row with no Color to choose reads as in its key: the absence itself, so two
 * colourless rows of the same part are recognised as the same part. A chosen Color is its own
 * id, and no Color id can spell this word, so the two can never be confused.
 */
const NO_COLOR_VARIANT = 'none';

/**
 * The row's identity as one comparable string, or null while the row is still incomplete —
 * a row with a choice missing has no variant yet, and is refused for being incomplete
 * instead of for repeating.
 */
function componentVariantKey(row: ComponentVariant): string | null {
  const materialType = row.materialType.trim();
  if (row.productId === null || materialType === '') return null;
  const color =
    row.colorRequired === false ? NO_COLOR_VARIANT : row.colorId === null ? null : String(row.colorId);
  if (color === null) return null;
  return `${row.productId}|${materialType}|${row.sizeId ?? ''}|${color}`;
}

/** The index of the first row that repeats an earlier one exactly, or null when all differ. */
export function repeatedComponentRowIndex(rows: readonly ComponentVariant[]): number | null {
  const seen = new Set<string>();
  for (let index = 0; index < rows.length; index++) {
    const key = componentVariantKey(rows[index]);
    if (key === null) continue;
    if (seen.has(key)) return index;
    seen.add(key);
  }
  return null;
}

/** `Component row 2 (Brackets)` — how a refusal names the row it is about. */
export function componentRowName(rowNumber: number, componentName: string): string {
  return `Component row ${rowNumber} (${componentName})`;
}

/**
 * The repeat rule's reason, before the row is named: one wording, so a seller who meets this
 * rule in the table, in the window or at issue time reads the same sentence each time.
 */
export const REPEATED_COMPONENT_REASON =
  'the same Component billed twice needs a different Material Type, Size or Color.';

/**
 * The refusal for a repeated row, in the one wording the window and the server both use, so
 * a seller is told the same thing wherever the rule bites.
 */
export function repeatedComponentMessage(rowNumber: number, componentName: string): string {
  return `${componentRowName(rowNumber, componentName)} repeats an earlier row: ${REPEATED_COMPONENT_REASON}`;
}

/** One row of the Components window, as the window checks it before closing. */
export interface ComponentRowChoices {
  /** The row's number as the window shows it, counting from 1, so a refusal names the row. */
  rowNumber: number;
  componentName: string;
  materialType: string;
  /** How many Sizes the chosen Material Type has; a Size is required when it has any. */
  sizeCount: number;
  sizeId: number | null;
  colorId: number | null;
  /**
   * Whether the Component's own Product offers any Colors (ADR-0009). A part whose Product
   * offers none is complete without one; absent means the Product offers Colors, so the row
   * is held to the rule it has always been held to.
   */
  colorRequired?: boolean;
  /** The quantity read in that Unit, or null when the part is Fixed Price and has none. */
  quantity: number | null;
  unit: ProductUnit;
}

/**
 * What the row is still missing, in one sentence naming the row, or null when it is complete.
 * Confirm is refused while any row has a problem, so the window can never add a part that
 * would be priced from a guess.
 */
export function componentRowProblem(row: ComponentRowChoices): string | null {
  const reason = componentRowReason(row);
  return reason === null ? null : `${componentRowName(row.rowNumber, row.componentName)}: ${reason}`;
}

/**
 * The choices a Component row is checked on, without the name it is refused by — the quote's
 * own table cannot use a row number, because a Component carries none there.
 */
export type ComponentRowGaps = Omit<ComponentRowChoices, 'rowNumber' | 'componentName'>;

/**
 * What the row is still missing, before the row has a name to be refused by, so the table —
 * which names a Component rather than numbering it — refuses it in the window's words.
 */
export function componentRowReason(row: ComponentRowGaps): string | null {
  if (row.materialType.trim() === '') return 'choose a Material Type.';
  if (row.sizeCount > 0 && row.sizeId === null) return 'choose a Size.';
  if (row.colorRequired !== false && row.colorId === null) return 'choose a Color.';
  // A Fixed Price part is charged its Price once, so it has no quantity to be missing.
  if (row.unit === null) return null;
  const quantity = row.quantity;
  if (quantity === null || !Number.isFinite(quantity) || quantity <= 0) {
    return 'enter a quantity greater than 0.';
  }
  if (UNIT_WORDS[row.unit].whole && !Number.isInteger(quantity)) {
    return 'enter a whole number of pieces.';
  }
  return null;
}

/**
 * The Component row after its Material Type is changed on the quote itself. A Size belongs to
 * one Material Type, so the old Size does not travel: keeping it would price the Component
 * from a Size its type never offered, which is the misprice this rule exists to prevent.
 */
export function withComponentMaterialType<
  T extends { material_type: string; size_id: number | null },
>(component: T, materialType: string): T {
  return { ...component, material_type: materialType, size_id: null };
}
