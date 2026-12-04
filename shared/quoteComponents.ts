// The one place that answers what a Component row on a quote is, so the window that adds the
// rows and the server that prices them agree. A Component may appear twice only when its
// Material Type, Size or Color differs: an otherwise identical row is the same part, and
// billing it twice is the accident this rule exists to prevent (ADR-0005).

import { type LineUnit, UNIT_WORDS } from './unit.ts';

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
}

/**
 * The row's identity as one comparable string, or null while the row is still incomplete —
 * a row with a choice missing has no variant yet, and is refused for being incomplete
 * instead of for repeating.
 */
export function componentVariantKey(row: ComponentVariant): string | null {
  const materialType = row.materialType.trim();
  if (row.productId === null || row.colorId === null || materialType === '') return null;
  return `${row.productId}|${materialType}|${row.sizeId ?? ''}|${row.colorId}`;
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
 * The refusal for a repeated row, in the one wording the window and the server both use, so
 * a seller is told the same thing wherever the rule bites.
 */
export function repeatedComponentMessage(rowNumber: number, componentName: string): string {
  return `${componentRowName(rowNumber, componentName)} repeats an earlier row: the same Component billed twice needs a different Material Type, Size or Color.`;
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
  quantity: number;
  unit: LineUnit;
}

/**
 * What the row is still missing, in one sentence naming the row, or null when it is complete.
 * Confirm is refused while any row has a problem, so the window can never add a part that
 * would be priced from a guess.
 */
export function componentRowProblem(row: ComponentRowChoices): string | null {
  const rowName = componentRowName(row.rowNumber, row.componentName);
  if (row.materialType.trim() === '') return `${rowName}: choose a Material Type.`;
  if (row.sizeCount > 0 && row.sizeId === null) return `${rowName}: choose a Size.`;
  if (row.colorId === null) return `${rowName}: choose a Color.`;
  if (!Number.isFinite(row.quantity) || row.quantity <= 0) {
    return `${rowName}: enter a quantity greater than 0.`;
  }
  if (UNIT_WORDS[row.unit].whole && !Number.isInteger(row.quantity)) {
    return `${rowName}: enter a whole number of pieces.`;
  }
  return null;
}
