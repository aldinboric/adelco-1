import Database from 'better-sqlite3';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkComponentDeclaration,
  isComponentNestingAllowed,
  parseComponentIdsInput,
  replaceProductComponents,
  setComponentNestingAllowed,
  withdrawComponent,
} from './components.ts';
import { getComponentIdsByProductId, initSchema } from './db.ts';

// Every test runs against a throwaway data directory: a real SQLite file in tmp, dropped
// afterwards, so a declaration is written by the same statements production uses.
let dataDir: string;
let db: Database.Database;

function addProduct(name: string, options: { isComponent?: boolean } = {}): number {
  const info = db
    .prepare(
      `INSERT INTO metal_products (name, image_path, price_per_lf_cents, is_available, is_component, sort_order, created_at)
       VALUES (?, NULL, 500, 1, ?, 0, ?)`
    )
    .run(name, options.isComponent ? 1 : 0, new Date().toISOString());
  return Number(info.lastInsertRowid);
}

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adelco-components-'));
  db = new Database(path.join(dataDir, 'adelco.db'));
  db.pragma('foreign_keys = ON');
  initSchema(db);
});

afterEach(() => {
  db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('parseComponentIdsInput', () => {
  it('reads Component ids from the multipart JSON string or from an array', () => {
    expect(parseComponentIdsInput('[3,7]')).toEqual({ ok: true, ids: [3, 7] });
    expect(parseComponentIdsInput([3, 7])).toEqual({ ok: true, ids: [3, 7] });
    expect(parseComponentIdsInput(undefined)).toEqual({ ok: true, ids: [] });
    expect(parseComponentIdsInput('')).toEqual({ ok: true, ids: [] });
  });

  it('refuses an id that is not a positive whole number', () => {
    const parsed = parseComponentIdsInput(['3', 0]);

    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.error).toMatch(/positive whole number/i);
  });

  it('refuses the same Component declared twice', () => {
    const parsed = parseComponentIdsInput([4, 4]);

    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.error).toMatch(/twice|duplicate/i);
  });
});

describe('a catalog recorded before Components existed', () => {
  it('gains the flag and the declaration table, leaving every Product unflagged', () => {
    // The shape on disk before this change: no is_component column, no product_components.
    const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adelco-legacy-'));
    const legacy = new Database(path.join(legacyDir, 'adelco.db'));
    legacy.exec(`
      CREATE TABLE metal_products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        image_path TEXT,
        material_type TEXT,
        price_per_lf_cents INTEGER NOT NULL CHECK (price_per_lf_cents >= 0),
        is_available INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      INSERT INTO metal_products (name, price_per_lf_cents, created_at) VALUES ('Fascia', 1200, '2026-01-01');
    `);

    initSchema(legacy);

    const fascia = legacy.prepare('SELECT * FROM metal_products WHERE name = ?').get('Fascia') as {
      id: number;
      is_component: number;
      price_per_lf_cents: number;
    };
    expect(fascia.price_per_lf_cents).toBe(1200);
    expect(fascia.is_component).toBe(0);
    expect(getComponentIdsByProductId(legacy).get(fascia.id) ?? []).toEqual([]);

    legacy.close();
    fs.rmSync(legacyDir, { recursive: true, force: true });
  });
});

describe('replaceProductComponents', () => {
  it('replaces the declarations a Product had instead of appending to them', () => {
    const fascia = addProduct('Fascia');
    const brackets = addProduct('Brackets', { isComponent: true });
    const elbows = addProduct('Elbows', { isComponent: true });
    const straps = addProduct('Straps', { isComponent: true });

    const first = replaceProductComponents(db, fascia, [brackets, elbows]);
    expect(first.ok).toBe(true);
    expect(getComponentIdsByProductId(db).get(fascia)).toEqual([brackets, elbows]);

    // The second save is the whole declaration, not one more: Straps replaces the pair.
    const second = replaceProductComponents(db, fascia, [straps]);
    expect(second.ok).toBe(true);
    expect(getComponentIdsByProductId(db).get(fascia)).toEqual([straps]);
  });

  it('refuses a Product that includes itself, and leaves the declaration it had', () => {
    const fascia = addProduct('Fascia');
    const brackets = addProduct('Brackets', { isComponent: true });
    expect(replaceProductComponents(db, fascia, [brackets]).ok).toBe(true);

    const refused = replaceProductComponents(db, fascia, [brackets, fascia]);

    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.error).toContain('"Fascia"');
    expect(refused.error).toMatch(/itself/i);
    expect(getComponentIdsByProductId(db).get(fascia)).toEqual([brackets]);
  });

  it('refuses a declaration that would close a cycle through other Products, naming the chain', () => {
    const fascia = addProduct('Fascia', { isComponent: true });
    const elbows = addProduct('Elbows', { isComponent: true });
    const brackets = addProduct('Brackets', { isComponent: true });
    expect(replaceProductComponents(db, fascia, [elbows]).ok).toBe(true);
    expect(replaceProductComponents(db, elbows, [brackets]).ok).toBe(true);

    // Brackets → Fascia → Elbows → Brackets would make every one of them contain itself.
    const refused = replaceProductComponents(db, brackets, [fascia]);

    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.error).toContain('Brackets → Fascia → Elbows → Brackets');
    expect(getComponentIdsByProductId(db).get(brackets) ?? []).toEqual([]);
  });

  it('refuses a Product that is not marked as a Component', () => {
    const fascia = addProduct('Fascia');
    const brackets = addProduct('Brackets');

    const refused = replaceProductComponents(db, fascia, [brackets]);

    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.error).toContain('"Brackets"');
    expect(refused.error).toMatch(/not marked as a component/i);
    expect(getComponentIdsByProductId(db).get(fascia) ?? []).toEqual([]);
  });
});

describe('withdrawComponent', () => {
  it('drops the declarations of a Product that stops being a Component, reporting how many Products used it', () => {
    const brackets = addProduct('Brackets', { isComponent: true });
    const fascia = addProduct('Fascia');
    const soffit = addProduct('Soffit');
    const panels = addProduct('Panels', { isComponent: true });
    expect(replaceProductComponents(db, fascia, [brackets, panels]).ok).toBe(true);
    expect(replaceProductComponents(db, soffit, [brackets]).ok).toBe(true);

    // Two Products declared Brackets; both lose it, and nothing else is disturbed.
    expect(withdrawComponent(db, brackets)).toBe(2);

    expect(getComponentIdsByProductId(db).get(fascia)).toEqual([panels]);
    expect(getComponentIdsByProductId(db).get(soffit) ?? []).toEqual([]);
    // Withdrawing a Component no one declares removes nothing and says so.
    expect(withdrawComponent(db, brackets)).toBe(0);
  });
});

describe('the setting that closes nesting', () => {
  it('starts on, so a catalog nobody has told otherwise allows a Product to be both', () => {
    expect(isComponentNestingAllowed(db)).toBe(true);
  });

  it('refuses to close while any Product is both a container and a Component, naming every one', () => {
    const brackets = addProduct('Brackets', { isComponent: true });
    const fascia = addProduct('Fascia', { isComponent: true });
    const soffit = addProduct('Soffit', { isComponent: true });
    expect(replaceProductComponents(db, fascia, [brackets]).ok).toBe(true);
    expect(replaceProductComponents(db, soffit, [brackets]).ok).toBe(true);

    const refused = setComponentNestingAllowed(db, false);

    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    // Both offenders are named: the refusal reports the list, not the first it met.
    expect(refused.error).toContain('"Fascia"');
    expect(refused.error).toContain('"Soffit"');
    expect(refused.products).toEqual(['Fascia', 'Soffit']);
    // And the setting is never saved in a state its own data contradicts.
    expect(isComponentNestingAllowed(db)).toBe(true);
  });

  it('closes when no Product is both, and keeps every declaration while it is closed', () => {
    const brackets = addProduct('Brackets', { isComponent: true });
    const fascia = addProduct('Fascia');
    expect(replaceProductComponents(db, fascia, [brackets]).ok).toBe(true);

    expect(setComponentNestingAllowed(db, false)).toEqual({ ok: true });
    expect(isComponentNestingAllowed(db)).toBe(false);
    // Closing is non-destructive: the declaration is invalid to add to, not deleted.
    expect(getComponentIdsByProductId(db).get(fascia)).toEqual([brackets]);

    // Reopening restores what was allowed before, with the declaration still in place.
    expect(setComponentNestingAllowed(db, true)).toEqual({ ok: true });
    expect(isComponentNestingAllowed(db)).toBe(true);
    expect(getComponentIdsByProductId(db).get(fascia)).toEqual([brackets]);
  });
});

describe('with nesting closed', () => {
  // The catalog is empty at this point, so the setting closes without standing in anyone's way.
  beforeEach(() => {
    expect(setComponentNestingAllowed(db, false).ok).toBe(true);
  });

  const subject = (name: string, isComponent: boolean) => ({ name, isComponent });

  it('refuses to mark a Product as a Component while it declares Components, naming it', () => {
    const brackets = addProduct('Brackets', { isComponent: true });
    const fascia = addProduct('Fascia');
    // Declared before the setting closed, which is why the state exists at all.
    expect(setComponentNestingAllowed(db, true).ok).toBe(true);
    expect(replaceProductComponents(db, fascia, [brackets]).ok).toBe(true);
    expect(setComponentNestingAllowed(db, false).ok).toBe(true);

    const refused = checkComponentDeclaration(db, fascia, [brackets], subject('Fascia', true));

    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.error).toContain('"Fascia"');
    expect(refused.error).toMatch(/cannot be marked as a component/i);
  });

  it('refuses to declare Components on a Product marked as a Component, naming it', () => {
    const brackets = addProduct('Brackets', { isComponent: true });
    const straps = addProduct('Straps', { isComponent: true });

    const refused = replaceProductComponents(db, brackets, [straps]);

    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.error).toContain('"Brackets"');
    expect(refused.error).toMatch(/cannot declare components/i);
    expect(getComponentIdsByProductId(db).get(brackets) ?? []).toEqual([]);
  });

  it('still permits a Product that is only one of the two', () => {
    const brackets = addProduct('Brackets', { isComponent: true });
    const fascia = addProduct('Fascia');

    // A container that is not a Component may declare them...
    expect(replaceProductComponents(db, fascia, [brackets]).ok).toBe(true);
    // ...and a Component that declares nothing may be marked as one.
    expect(checkComponentDeclaration(db, brackets, [], subject('Brackets', true)).ok).toBe(true);
    // A Product that is neither stays free of both.
    expect(checkComponentDeclaration(db, fascia, [], subject('Fascia', false)).ok).toBe(true);
  });
});

describe('with nesting open', () => {
  it('permits a Product to be both a container and a Component', () => {
    const brackets = addProduct('Brackets', { isComponent: true });
    const fascia = addProduct('Fascia', { isComponent: true });

    expect(checkComponentDeclaration(db, fascia, [brackets], { name: 'Fascia', isComponent: true }).ok).toBe(true);
    expect(replaceProductComponents(db, fascia, [brackets]).ok).toBe(true);
    expect(getComponentIdsByProductId(db).get(fascia)).toEqual([brackets]);
  });
});
