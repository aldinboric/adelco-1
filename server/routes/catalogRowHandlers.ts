// The handlers the catalog's reorderable tables share. Colors, Products and Services answer a
// hide and a drag the same way — only the table and the label differ — so the logic lives here
// once rather than once per router.

import type { Request, Response } from 'express';
import { statedActive } from '../../shared/permissions.ts';
import { getDb } from '../db.ts';
import { parsePositiveInt } from '../validation.ts';

/** The catalog rows that are hidden in place and dragged into an order of the seller's own. */
export type CatalogRowTable = 'metal_colors' | 'metal_products' | 'services';

/**
 * Writes the order the seller dropped a table into: every row of that table named exactly once,
 * top to bottom. A list that names some rows and not others, or one row twice, is refused rather
 * than half-applied — a table ordered by a partial list would shuffle the rows it never named.
 */
function applyReorder(
  table: CatalogRowTable,
  rawIds: unknown
): { ok: true; order: number[] } | { ok: false; error: string } {
  const ids = Array.isArray(rawIds) ? rawIds : [];
  const parsed = ids.map((value) => parsePositiveInt(value));
  if (parsed.length === 0 || parsed.some((id) => id === null)) {
    return { ok: false, error: 'ids must be a non-empty array of positive integers.' };
  }
  const order = parsed as number[];
  if (new Set(order).size !== order.length) {
    return { ok: false, error: 'ids must not contain duplicates.' };
  }
  const db = getDb();
  const existing = (db.prepare(`SELECT id FROM ${table}`).all() as Array<{ id: number }>).map(
    (row) => row.id
  );
  if (existing.length !== order.length || !order.every((id) => existing.includes(id))) {
    return { ok: false, error: 'ids must match exactly the existing rows.' };
  }
  const stmt = db.prepare(`UPDATE ${table} SET sort_order = ? WHERE id = ?`);
  db.transaction(() => {
    order.forEach((id, idx) => stmt.run(idx, id));
  })();
  return { ok: true, order };
}

/** Answers a row's availability switch, with the row as it now stands. */
export function makeAvailabilityHandler(table: CatalogRowTable, label: string) {
  return (req: Request, res: Response): void => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: `Invalid ${label.toLowerCase()} ID.` });
      return;
    }
    // `is_available` is read through the same strict parser the auth routes use: a body that
    // states something a boolean cannot carry (`"false"` as a string, `1`, `null`) is refused
    // rather than read by truthiness — `"false"` is a non-empty string and would set the row
    // available, the opposite of what the sender meant.
    const active = statedActive(req.body?.is_available);
    if (active === null || active === undefined) {
      res.status(400).json({ error: 'is_available must be true or false.' });
      return;
    }
    const isAvailable = active ? 1 : 0;
    const db = getDb();
    const existing = db.prepare(`SELECT id FROM ${table} WHERE id = ?`).get(id);
    if (!existing) {
      res.status(404).json({ error: `${label} not found.` });
      return;
    }
    db.prepare(`UPDATE ${table} SET is_available = ? WHERE id = ?`).run(isAvailable, id);
    res.json(db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id));
  };
}

/** Answers the order a table was dragged into. */
export function makeReorderHandler(table: CatalogRowTable) {
  return (req: Request, res: Response): void => {
    const result = applyReorder(table, req.body?.ids);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, order: result.order });
  };
}
