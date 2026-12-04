// A Product declares its Components: parsing of what a product edit submits, the rule the
// declaration must satisfy, and the transaction that writes it back. Kept out of the route
// layer for the same reason the materials module is — the rule is testable on its own, and
// the database is passed in so a throwaway one can stand behind it (ADR-0005).

import type Database from 'better-sqlite3';
import { getComponentIdsByProductId } from './db.ts';
import { parsePositiveInt } from './validation.ts';

/** The same guard Material Types carry: the whole list arrives in one form field. */
export const MAX_COMPONENTS_PER_PRODUCT = 50;

type ParsedComponentIds = { ok: true; ids: number[] } | { ok: false; error: string };

/**
 * Reads the `components` field of a product edit — a JSON string inside the multipart form,
 * or an array for JSON clients — into the Product ids it names.
 */
export function parseComponentIdsInput(raw: unknown): ParsedComponentIds {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, ids: [] };
  }
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { ok: false, error: 'components must be a valid JSON array.' };
    }
  }
  if (!Array.isArray(parsed)) {
    return { ok: false, error: 'components must be an array.' };
  }
  if (parsed.length > MAX_COMPONENTS_PER_PRODUCT) {
    return {
      ok: false,
      error: `A product can declare at most ${MAX_COMPONENTS_PER_PRODUCT} components.`,
    };
  }

  const ids: number[] = [];
  for (const entry of parsed) {
    const id = parsePositiveInt(entry);
    if (id === null) {
      return { ok: false, error: 'Every component id must be a positive whole number.' };
    }
    if (ids.includes(id)) {
      return { ok: false, error: 'The same component cannot be declared twice.' };
    }
    ids.push(id);
  }
  return { ok: true, ids };
}

/** Reads the `is_component` field: `true` in JSON, `'true'` as a multipart form field. */
export function parseComponentFlag(raw: unknown): boolean {
  return raw === true || raw === 'true';
}

/**
 * What the rule needs of a Product: what it is called, and the flag the save would leave on it
 * — read from the row when the rule runs over stored declarations, and taken from the request
 * while a Product is still being created.
 */
export interface ProductFacts {
  name: string;
  isComponent: boolean;
}

function productFacts(db: Database.Database): Map<number, ProductFacts> {
  const rows = db.prepare('SELECT id, name, is_component FROM metal_products').all() as Array<{
    id: number;
    name: string;
    is_component: number;
  }>;
  return new Map(rows.map((row) => [row.id, { name: row.name, isComponent: row.is_component === 1 }]));
}

/**
 * The chain of declarations leading from `fromId` to `targetId`, as Product ids starting at
 * `fromId` and ending at `targetId`, or null when `targetId` is not reachable that way.
 */
function pathTo(
  declarations: Map<number, number[]>,
  fromId: number,
  targetId: number
): number[] | null {
  const visited = new Set<number>();
  const walk = (current: number, path: number[]): number[] | null => {
    if (current === targetId) return path;
    if (visited.has(current)) return null;
    visited.add(current);
    for (const child of declarations.get(current) ?? []) {
      const found = walk(child, [...path, child]);
      if (found) return found;
    }
    return null;
  };
  return walk(fromId, [fromId]);
}

// Nesting is a setting rather than a rule in code (ADR-0006): it lives in the settings table
// with the workstation settings, and is on until someone closes it.
const COMPONENT_NESTING_KEY = 'component_nesting_allowed';

/** True unless the setting says otherwise, so a catalog nobody has asked allows nesting. */
export function isComponentNestingAllowed(db: Database.Database): boolean {
  const row = db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(COMPONENT_NESTING_KEY) as { value: string } | undefined;
  return row?.value !== '0';
}

/** The Products that make closing impossible: marked as Components and declaring some. */
function productsOnBothSides(db: Database.Database): string[] {
  const rows = db
    .prepare(
      `SELECT name FROM metal_products
       WHERE is_component = 1
         AND EXISTS (SELECT 1 FROM product_components WHERE parent_product_id = metal_products.id)
       ORDER BY sort_order ASC, id ASC`
    )
    .all() as Array<{ name: string }>;
  return rows.map((row) => row.name);
}

function nestingCloseRefusal(products: string[]): string {
  const names = products.map((name) => `"${name}"`).join(', ');
  if (products.length === 1) {
    return `Component nesting cannot be closed while ${names} is both a container and a component. Clear its components, or unmark it as a component, first.`;
  }
  return `Component nesting cannot be closed while ${products.length} products are both a container and a component: ${names}. Clear their components, or unmark them as components, first.`;
}

/**
 * Stores the nesting setting. Closing is refused while any Product is both a container and a
 * Component, and the refusal names every one of them, so the setting is never saved in a state
 * its own catalog contradicts (ADR-0006). Nothing is deleted in either direction.
 */
export function setComponentNestingAllowed(
  db: Database.Database,
  allowed: boolean
): { ok: true } | { ok: false; error: string; products: string[] } {
  if (!allowed) {
    const products = productsOnBothSides(db);
    if (products.length > 0) {
      return { ok: false, error: nestingCloseRefusal(products), products };
    }
  }
  db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)').run(
    COMPONENT_NESTING_KEY,
    allowed ? '1' : '0'
  );
  return { ok: true };
}

/**
 * Checks a declaration without writing it. A Product may not contain itself, and may not
 * contain itself indirectly through what its Components declare (ADR-0006): the walk reads
 * the declarations already stored, so a cycle is refused before a single row is written.
 * `productId` is null while a Product is being created — nothing declares it yet, so only
 * the list itself can be wrong, and `save.name` is the one the request is giving it.
 */
export function checkComponentDeclaration(
  db: Database.Database,
  productId: number | null,
  componentIds: number[],
  save: ProductFacts
): { ok: true } | { ok: false; error: string } {
  const products = productFacts(db);
  const nameOf = (id: number | null): string => {
    // A Product being created names itself from the request; a stored one from the catalog, so
    // a stale id is reported as the row it names rather than as the Product doing the saving.
    if (id === null) return `"${save.name}"`;
    const name = products.get(id)?.name;
    return name === undefined ? `Product #${id}` : `"${name}"`;
  };
  // The chain reads as a path, so its steps are named plainly rather than quoted one by one.
  const stepOf = (id: number): string => products.get(id)?.name ?? `Product #${id}`;

  if (productId !== null && componentIds.includes(productId)) {
    return { ok: false, error: `${nameOf(productId)} cannot include itself as a component.` };
  }

  for (const componentId of componentIds) {
    // Only a Product marked as a Component may be included elsewhere (ADR-0005), so a stale
    // client cannot slip in one the picker would never have offered.
    if (products.get(componentId)?.isComponent !== true) {
      return {
        ok: false,
        error: `${nameOf(componentId)} is not marked as a component, so it cannot be included in another product.`,
      };
    }
  }

  // With nesting closed a Product may be a container or a Component, never both (ADR-0006).
  // The test is on the state this save would leave, so a save that clears one side passes and
  // the refusal names the side that has to give way.
  if (save.isComponent && componentIds.length > 0 && !isComponentNestingAllowed(db)) {
    const wasComponent = productId !== null && products.get(productId)?.isComponent === true;
    return {
      ok: false,
      error: wasComponent
        ? `${nameOf(productId)} is marked as a component, so it cannot declare components while component nesting is closed. Remove its components, or allow nesting in Settings.`
        : `${nameOf(productId)} declares components, so it cannot be marked as a component while component nesting is closed. Remove its components, or allow nesting in Settings.`,
    };
  }

  if (productId === null) return { ok: true };

  // The declaration as it would stand after this save, so the walk sees the graph the save
  // would create rather than the one it replaces.
  const declarations = getComponentIdsByProductId(db);
  declarations.set(productId, componentIds);
  for (const componentId of componentIds) {
    const path = pathTo(declarations, componentId, productId);
    if (path) {
      const chain = [productId, ...path].map(stepOf).join(' → ');
      return {
        ok: false,
        error: `${nameOf(productId)} cannot include ${nameOf(componentId)}: that would close a cycle — ${chain}.`,
      };
    }
  }
  return { ok: true };
}

/**
 * Transactionally replace a Product's declared Components: the submitted list is the whole
 * declaration, so saving it twice leaves the same rows rather than a longer list. A
 * declaration the rule refuses is written nowhere. The row is read through, not supplied, so
 * the rule sees the flag this save leaves — the route writes it before this call.
 */
export function replaceProductComponents(
  db: Database.Database,
  productId: number,
  componentIds: number[]
): { ok: true } | { ok: false; error: string } {
  const row = db
    .prepare('SELECT name, is_component FROM metal_products WHERE id = ?')
    .get(productId) as { name: string; is_component: number } | undefined;
  const checked = checkComponentDeclaration(db, productId, componentIds, {
    name: row?.name ?? `Product #${productId}`,
    isComponent: row?.is_component === 1,
  });
  if (!checked.ok) return checked;

  const now = new Date().toISOString();
  const del = db.prepare('DELETE FROM product_components WHERE parent_product_id = ?');
  const insert = db.prepare(`
    INSERT INTO product_components (parent_product_id, component_product_id, sort_order, created_at)
    VALUES (?, ?, ?, ?)
  `);

  db.transaction(() => {
    del.run(productId);
    componentIds.forEach((componentId, idx) => {
      insert.run(productId, componentId, idx, now);
    });
  })();
  return { ok: true };
}

/**
 * Takes a Product out of every declaration naming it, and reports how many Products had
 * declared it (ADR-0005): deleting a Product and clearing its Component flag are the same
 * act, so both say how many Products they touched.
 */
export function withdrawComponent(db: Database.Database, componentProductId: number): number {
  const info = db
    .prepare('DELETE FROM product_components WHERE component_product_id = ?')
    .run(componentProductId);
  return info.changes;
}
