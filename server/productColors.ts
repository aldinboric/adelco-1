// A Product offers its own Colors: parsing of what a product edit submits, and the transaction
// that writes the offer back. Kept out of the route layer for the same reason the materials and
// components modules are — the rule is testable on its own, and the database is passed in so a
// throwaway one can stand behind it (ADR-0009).

import type Database from 'better-sqlite3';
import { parsePositiveInt } from './validation.ts';

/** A Color list is bounded by the catalog; the cap only refuses a runaway payload. */
export const MAX_COLORS_PER_PRODUCT = 500;

type ParsedColorIds = { ok: true; ids: number[] } | { ok: false; error: string };

/**
 * Reads the `colors` field of a product edit — a JSON string inside the multipart form, or an
 * array for JSON clients — into the Color ids it names.
 */
export function parseColorIdsInput(raw: unknown): ParsedColorIds {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, ids: [] };
  }
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { ok: false, error: 'colors must be a valid JSON array.' };
    }
  }
  if (!Array.isArray(parsed)) {
    return { ok: false, error: 'colors must be an array.' };
  }
  if (parsed.length > MAX_COLORS_PER_PRODUCT) {
    return { ok: false, error: `A product can offer at most ${MAX_COLORS_PER_PRODUCT} colors.` };
  }

  const ids: number[] = [];
  for (const entry of parsed) {
    const id = parsePositiveInt(entry);
    if (id === null) {
      return { ok: false, error: 'Every color id must be a positive whole number.' };
    }
    if (ids.includes(id)) {
      return { ok: false, error: 'The same color cannot be offered twice.' };
    }
    ids.push(id);
  }
  return { ok: true, ids };
}

/**
 * Reads the `all_colors` field: `true` in JSON, `'true'` as a multipart form field. Absent
 * means every Color, which is what a client written before Products had Colors expects — the
 * quote it builds offers the whole catalog, exactly as it used to.
 */
export function parseAllColorsFlag(raw: unknown): boolean {
  if (raw === undefined || raw === null || raw === '') return true;
  return raw === true || raw === 'true';
}

/**
 * Transactionally replace the Colors a Product offers: the submitted list is the whole offer,
 * so saving it twice leaves the same rows rather than a longer list. A Color the catalog does
 * not hold is refused before anything is written, in words the editor can show.
 */
export function replaceProductColors(
  db: Database.Database,
  productId: number,
  colorIds: number[]
): { ok: true } | { ok: false; error: string } {
  if (colorIds.length > 0) {
    const known = new Set(
      (db.prepare('SELECT id FROM metal_colors').all() as Array<{ id: number }>).map((row) => row.id)
    );
    const missing = colorIds.find((id) => !known.has(id));
    if (missing !== undefined) {
      return { ok: false, error: `Color #${missing} is not in the catalog.` };
    }
  }

  const now = new Date().toISOString();
  const del = db.prepare('DELETE FROM product_colors WHERE product_id = ?');
  const insert = db.prepare(`
    INSERT INTO product_colors (product_id, color_id, sort_order, created_at)
    VALUES (?, ?, ?, ?)
  `);

  db.transaction(() => {
    del.run(productId);
    colorIds.forEach((colorId, idx) => {
      insert.run(productId, colorId, idx, now);
    });
  })();
  return { ok: true };
}
