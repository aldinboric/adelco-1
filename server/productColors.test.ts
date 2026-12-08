import Database from 'better-sqlite3';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getColorIdsByProductId, initSchema } from './db.ts';
import {
  MAX_COLORS_PER_PRODUCT,
  parseAllColorsFlag,
  parseColorIdsInput,
  replaceProductColors,
} from './productColors.ts';

// Every test runs against a throwaway data directory: a real SQLite file in tmp, dropped
// afterwards, so saving is exercised through the same statements production uses.
let dataDir: string;
let db: Database.Database;
let productId: number;
let whiteId: number;
let charcoalId: number;

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adelco-product-colors-'));
  db = new Database(path.join(dataDir, 'adelco.db'));
  db.pragma('foreign_keys = ON');
  initSchema(db);

  const now = new Date().toISOString();
  const insertColor = db.prepare(
    'INSERT INTO metal_colors (name, hex_code, price_per_lf_cents, is_available, sort_order, created_at) VALUES (?, ?, 0, 1, ?, ?)'
  );
  whiteId = Number(insertColor.run('White', '#ffffff', 0, now).lastInsertRowid);
  charcoalId = Number(insertColor.run('Charcoal', '#333333', 1, now).lastInsertRowid);

  productId = Number(
    db
      .prepare(
        'INSERT INTO metal_products (name, image_path, price_per_lf_cents, is_available, sort_order, created_at) VALUES (?, NULL, ?, 1, 0, ?)'
      )
      .run('Fascia', 1200, now).lastInsertRowid
  );
});

afterEach(() => {
  db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

/** Saves the given Colors the way the product endpoints do, then reads them back. */
function savedColors(raw: unknown) {
  const parsed = parseColorIdsInput(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  const written = replaceProductColors(db, productId, parsed.ids);
  if (!written.ok) throw new Error(written.error);
  return getColorIdsByProductId(db).get(productId) ?? [];
}

describe('parseColorIdsInput', () => {
  it('reads the ids out of the multipart JSON string', () => {
    expect(parseColorIdsInput('[3,1]')).toEqual({ ok: true, ids: [3, 1] });
  });

  it('treats an absent list as no colors', () => {
    expect(parseColorIdsInput(undefined)).toEqual({ ok: true, ids: [] });
  });

  it('refuses an id that is not a positive whole number', () => {
    const parsed = parseColorIdsInput(['x']);
    expect(parsed.ok ? '' : parsed.error).toBe('Every color id must be a positive whole number.');
  });

  it('refuses the same color twice', () => {
    const parsed = parseColorIdsInput([1, 1]);
    expect(parsed.ok ? '' : parsed.error).toBe('The same color cannot be offered twice.');
  });

  it('refuses a list longer than a Product may offer', () => {
    const tooMany = Array.from({ length: MAX_COLORS_PER_PRODUCT + 1 }, (_, index) => index + 1);
    const parsed = parseColorIdsInput(tooMany);
    expect(parsed.ok).toBe(false);
  });

  it('refuses a malformed JSON string', () => {
    const parsed = parseColorIdsInput('[not json');
    expect(parsed.ok ? '' : parsed.error).toBe('colors must be a valid JSON array.');
  });
});

describe('parseAllColorsFlag', () => {
  it('reads the switch as sent by the editor', () => {
    expect(parseAllColorsFlag('true')).toBe(true);
    expect(parseAllColorsFlag(true)).toBe(true);
    expect(parseAllColorsFlag('false')).toBe(false);
  });

  it('offers every Color when the field is absent, as the quote always did', () => {
    expect(parseAllColorsFlag(undefined)).toBe(true);
    expect(parseAllColorsFlag('')).toBe(true);
  });
});

describe('replaceProductColors', () => {
  it('keeps exactly the submitted Colors, in that order', () => {
    savedColors([charcoalId, whiteId]);
    expect(getColorIdsByProductId(db).get(productId)).toEqual([charcoalId, whiteId]);

    savedColors([whiteId]);
    expect(getColorIdsByProductId(db).get(productId)).toEqual([whiteId]);
  });

  it('leaves a Product offering no Colors when the list is emptied', () => {
    savedColors([whiteId]);
    savedColors([]);
    expect(getColorIdsByProductId(db).get(productId) ?? []).toEqual([]);
  });

  it('refuses a Color the catalog does not hold, writing nothing', () => {
    savedColors([whiteId]);
    const written = replaceProductColors(db, productId, [whiteId, 999]);
    expect(written.ok ? '' : written.error).toBe('Color #999 is not in the catalog.');
    expect(getColorIdsByProductId(db).get(productId)).toEqual([whiteId]);
  });

  it('takes its rows with the Product when the Product is deleted', () => {
    savedColors([whiteId, charcoalId]);
    db.prepare('DELETE FROM metal_products WHERE id = ?').run(productId);
    expect(getColorIdsByProductId(db).get(productId)).toBeUndefined();
  });
});
