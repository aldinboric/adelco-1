import Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import type { QuoteKind } from '../shared/quoteKind.ts';
import { DEFAULT_QUOTE_STATUS, QUOTE_STATUSES, type QuoteStatus } from '../shared/quoteStatus.ts';
import type { ServiceType } from '../shared/service.ts';
import type { ProductUnit, ServiceUnit } from '../shared/unit.ts';

const DATA_DIR = process.env.ADELCO_DATA_DIR?.trim()
  ? path.resolve(process.env.ADELCO_DATA_DIR.trim())
  : path.resolve(process.cwd(), 'data');
export const IMAGES_DIR = path.join(DATA_DIR, 'images');
export const PRODUCT_IMAGES_DIR = path.join(IMAGES_DIR, 'products');
export const QUOTE_IMAGES_DIR = path.join(IMAGES_DIR, 'quotes');
export const SERVICE_IMAGES_DIR = path.join(IMAGES_DIR, 'services');
export const DB_PATH = path.join(DATA_DIR, 'adelco.db');

export interface MetalColorRow {
  id: number;
  name: string;
  hex_code: string;
  /** Kept at zero: a Color carries no price (ADR-0007). */
  price_per_lf_cents: number;
  is_available: number;
  sort_order: number;
  created_at: string;
}

export interface MetalProductRow {
  id: number;
  name: string;
  image_path: string | null;
  /** The measure the Product is sold in (ADR-0011); null is no measure at all: Fixed Price. */
  unit: ProductUnit;
  material_type: string | null;
  price_per_lf_cents: number;
  is_available: number;
  /** 1 when other Products may declare this one as a Component; it is still quotable on its own. */
  is_component: number;
  /**
   * 1 when the Product offers every Color in the catalog, including ones added later. The
   * stored Color ids below only matter while this is 0.
   */
  all_colors: number;
  sort_order: number;
  created_at: string;
}

/** One Color a Product offers, when it does not offer the whole catalog. */
interface ProductColorRow {
  id: number;
  product_id: number;
  color_id: number;
  sort_order: number;
  created_at: string;
}

/** One Product's declaration that another Product is one of its Components. */
interface ProductComponentRow {
  id: number;
  parent_product_id: number;
  component_product_id: number;
  sort_order: number;
  created_at: string;
}

export interface ProductMaterialRow {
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
}

export interface ProductMaterialSizeRow {
  id: number;
  material_id: number;
  price_per_lf_cents: number;
  width_in: number | null;
  gauge: string | null;
  length_ft: number | null;
  sort_order: number;
  created_at: string;
}

/** A Material Type as the API returns it: its Sizes in creation order. */
export type MaterialTypeWithSizes = ProductMaterialRow & { sizes: ProductMaterialSizeRow[] };

export type MetalProductWithMaterials = MetalProductRow & { materials: MaterialTypeWithSizes[] };

/**
 * A Service as the catalog stores it: a name, a Service Type, one Unit, and — for a Service
 * charged in Each — one Price (ADR-0018, ADR-0019). It holds no Material Types, Sizes or
 * Colors, which is why it is a table of its own rather than a row of the Products table.
 */
export interface ServiceRow {
  id: number;
  name: string;
  image_path: string | null;
  /** What the amount already contains: `'inclusive'` the workers and products, `'labor'` time. */
  type: ServiceType;
  /** The measure it charges by, which the Type decides. */
  unit: ServiceUnit;
  /** The one Price an Each Service charges by; null while it has none, and for a measure. */
  price_cents: number | null;
  is_available: number;
  sort_order: number;
  created_at: string;
}

/** One Charge a Service bills by: a ceiling in the Service's Unit and the amount up to it. */
export interface ServiceChargeRow {
  id: number;
  service_id: number;
  ceiling_qty: number;
  price_cents: number;
  sort_order: number;
  created_at: string;
}

/** A Service as the API returns it: its Charges in schedule order. */
export type ServiceWithCharges = ServiceRow & { charges: ServiceChargeRow[] };

export interface IssuedQuoteRow {
  id: number;
  quote_number: string;
  quote_date: string;
  customer_name: string | null;
  /** Where the Customer is reached, printed under the name in the quote's metadata card. */
  customer_address: string | null;
  seller_name: string | null;
  /** The Down Payment share of the Grand Total, or null when none was agreed. */
  down_payment_pct: number | null;
  /** The Senior Discount taken off the Grand Total, or null when none was agreed. */
  senior_discount_pct: number | null;
  total_cents: number;
  /** The outcome the seller recorded as the customer answered; a new quote opens Pending. */
  status: QuoteStatus;
  /**
   * The day the work itself was done, or null for every Status but Finished. Written the moment
   * the seller marks the quote Finished, and editable afterward from the Issued Quotes table;
   * a Status that leaves Finished takes the date with it.
   */
  finished_date: string | null;
  created_by: string | null;
  created_at: string;
}

/**
 * One archived Line's columns, whichever kind of quote it belongs to: one table holds both, so
 * a Product's row leaves the Service's columns null and a Service's row leaves the Product's
 * (ADR-0023). `product_name` is the name the row is read by either way — a Product's, or a
 * Service's — since one column names a line on both kinds of document.
 */
export interface IssuedQuoteItemBase {
  id: number;
  quote_id: number;
  source_product_id: number | null;
  source_color_id: number | null;
  /** The Service this row was sold from, or null for a Product's Line. */
  source_service_id: number | null;
  /** What the Service's amount already contains, or null for a Product's Line. */
  service_type: ServiceType | null;
  /**
   * The amount a Service's Line bills per unit, in cents, or null for a Product's Line — whose
   * amount is the Product's price columns, held per the measure it was sold in.
   */
  service_price_cents: number | null;
  /**
   * The ceiling of the Charge a Service's Line was sold at, which is what names it, or null in
   * Each and for a Product's Line (ADR-0022).
   */
  service_ceiling_qty: number | null;
  /**
   * The range that Charge covered, written out at issue — `3 – 4 wh` — so the words an old
   * invoice prints survive the catalog being edited. Null in Each and for a Product's Line.
   */
  service_range: string | null;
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
  quantity: number | null;
  note: string | null;
  line_total_cents: number;
  /**
   * The row this one hangs off, or null when it is the top row of its block. A Product Quote's
   * Components hang off the Product Line that carries them (ADR-0006); a Service Quote's goods
   * hang off the Service Line they are supplied with, and their own Components off the good
   * (ADR-0021).
   */
  parent_item_id: number | null;
  /** Whether the Line counted toward the Grand Total: always true for top rows. */
  in_total: number;
}

/**
 * A Product's Line, billed in its Product's measure — or in none at all, for a Fixed Price
 * Line. `kind` is the discriminant both readers branch on, so a document that prints one kind
 * cannot be handed the other by accident.
 */
export interface IssuedQuoteProductItemRow extends IssuedQuoteItemBase {
  kind: 'product';
  unit: ProductUnit;
}

/** A Service's Line, billed in the measure its Service charges by, and never Fixed Price. */
export interface IssuedQuoteServiceItemRow extends IssuedQuoteItemBase {
  kind: 'service';
  unit: ServiceUnit;
}

/** One archived Line: a Product's or a Service's, read by the kind that says which (ADR-0023). */
export type IssuedQuoteItemRow = IssuedQuoteProductItemRow | IssuedQuoteServiceItemRow;

export interface UserRow {
  id: number;
  username: string;
  display_name: string;
  password_hash: string;
  role: 'admin' | 'user';
  is_active: number;
  must_change_password: number;
  permissions_json: string;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

export function ensureDataDirs(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(PRODUCT_IMAGES_DIR, { recursive: true });
  fs.mkdirSync(QUOTE_IMAGES_DIR, { recursive: true });
  fs.mkdirSync(SERVICE_IMAGES_DIR, { recursive: true });
}

let dbInstance: Database.Database | null = null;

export function getDb(): Database.Database {
  if (!dbInstance) {
    ensureDataDirs();
    dbInstance = new Database(DB_PATH);
    dbInstance.pragma('journal_mode = WAL');
    dbInstance.pragma('foreign_keys = ON');
    dbInstance.pragma('busy_timeout = 5000');
    initSchema(dbInstance);
  }
  return dbInstance;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

export function reloadDb(): Database.Database {
  closeDb();
  return getDb();
}

// Table/column names passed here are internal constants only (never user input).
function ensureColumn(
  db: Database.Database,
  table: string,
  column: string,
  ddl: string,
  after?: () => void
): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (cols.some((c) => c.name === column)) return;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl};`);
  after?.();
}

/**
 * The catalog's Product table, written the one way it is written: a fresh database is born
 * with this shape, and a rebuild of an older one is left carrying the same. Its `unit` CHECK
 * names every measure the app sells in, so a measure the vocabulary gains has to be added
 * here too — a table that predates it refuses the new one rather than storing it.
 */
function createMetalProductsTable(table: string): string {
  return `
    CREATE TABLE IF NOT EXISTS ${table} (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      image_path TEXT,
      unit TEXT DEFAULT 'lf' CHECK (unit IN ('lf', 'sf', 'qty', 'lbs')),
      material_type TEXT,
      price_per_lf_cents INTEGER NOT NULL CHECK (price_per_lf_cents >= 0),
      is_available INTEGER NOT NULL DEFAULT 1,
      is_component INTEGER NOT NULL DEFAULT 0,
      all_colors INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );`;
}

/**
 * The archive's Line table, written the one way it is written: a fresh database is born with
 * this shape, and a rebuild of an older one is left carrying the same. A null Unit is a Line
 * that bills in no Unit at all — a Fixed Price Line — and then holds no quantity either, and a
 * Line that says nothing about `in_total` starts out of the price, since a part is supplied
 * with its Product and charged only when the seller marks it (GLOSSARY: Include in Price).
 *
 * One table holds both kinds of quote, and `kind` says which a row is (ADR-0023): a Product's
 * Line leaves the Service's columns null, and a Service's Line — named in `product_name` like
 * any other row — leaves the Product's at zero, since the Product's price columns are NOT NULL
 * and zero is what "none of this" is in them. A Service's amount stands in `service_price_cents`,
 * which a Product's row leaves null. The Unit takes the measures a Product sells in and the two
 * only a Service declares, since one column stores both and neither kind may bill in the
 * other's. A Line that names no kind is a Product's: that is every row written before a Service
 * Quote could be issued.
 */
function createIssuedQuoteItemsTable(table: string): string {
  return `
    CREATE TABLE IF NOT EXISTS ${table} (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quote_id INTEGER NOT NULL,
      kind TEXT NOT NULL DEFAULT 'product' CHECK (kind IN ('product', 'service')),
      source_product_id INTEGER,
      source_color_id INTEGER,
      source_service_id INTEGER,
      service_type TEXT,
      service_price_cents INTEGER,
      service_ceiling_qty REAL,
      service_range TEXT,
      product_name TEXT NOT NULL,
      product_image_path TEXT,
      material_type TEXT,
      width_in REAL,
      gauge TEXT,
      length_ft REAL,
      color_name TEXT NOT NULL,
      color_hex TEXT NOT NULL,
      product_price_per_lf_cents INTEGER NOT NULL,
      color_price_per_lf_cents INTEGER NOT NULL,
      combined_price_per_lf_cents INTEGER NOT NULL,
      quantity REAL,
      unit TEXT DEFAULT 'lf' CHECK (unit IN ('lf', 'sf', 'qty', 'lbs', 'ea', 'wh')),
      line_total_cents INTEGER NOT NULL,
      parent_item_id INTEGER,
      in_total INTEGER NOT NULL DEFAULT 0 CHECK (in_total IN (0, 1)),
      note TEXT,
      FOREIGN KEY (quote_id) REFERENCES issued_quotes(id) ON DELETE CASCADE
    );`;
}

/**
 * Every column the archive's Line table carries, in the order it writes them: the ones it was
 * created with and each one a later build added in place. The rebuild copies all of them, so a
 * database from any build before this one keeps every figure it was sold with.
 */
const ISSUED_QUOTE_ITEM_COLUMNS = [
  'id',
  'quote_id',
  'kind',
  'source_product_id',
  'source_color_id',
  'source_service_id',
  'service_type',
  'service_price_cents',
  'service_ceiling_qty',
  'service_range',
  'product_name',
  'product_image_path',
  'material_type',
  'width_in',
  'gauge',
  'length_ft',
  'color_name',
  'color_hex',
  'product_price_per_lf_cents',
  'color_price_per_lf_cents',
  'combined_price_per_lf_cents',
  'quantity',
  'unit',
  'line_total_cents',
  'parent_item_id',
  'in_total',
  'note',
] as const;

/**
 * Rebuilds an older archive's Line table into the one shape every build since reads: `unit`
 * takes pounds, square feet and null, the quantity stops being called footage, and a Line
 * nobody marked starts out of the price instead of charged. Discovered from the table itself —
 * one whose CHECK already accepts `'lbs'` and `'sf'` and whose `in_total` already defaults to
 * zero has had its turn — rather than from a settings flag, so a database restored from an
 * older backup is rebuilt again on its next open while one created fresh is never touched.
 * Rows keep their id, their parent and their figures, which is the two-level tree an Issued
 * Quote stores.
 */
function rebuildIssuedQuoteItems(db: Database.Database): void {
  const stored = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'issued_quote_items'")
    .get() as { sql: string } | undefined;
  if (!stored?.sql) return;

  // The quantity was footage before it was anything, and only a table from before the Unit
  // still calls it that.
  const callsQuantityFootage = !stored.sql.includes("'lbs'");
  // A part starts out of the price (GLOSSARY: Include in Price), so a table that charges a Line
  // nobody marked predates this and is rebuilt to say otherwise.
  const chargesByDefault = /in_total\s+INTEGER\s+NOT\s+NULL\s+DEFAULT\s+1\b/i.test(stored.sql);
  // A Unit CHECK written before square feet existed refuses one, so the table is rebuilt to
  // take it — the archive keeps what it was sold in, and a Copied Quote reads it back.
  const takesSquareFeet = stored.sql.includes("'sf'");
  // A Service bills in Each or in the Worker-hour (ADR-0019), and one column stores both kinds
  // of Line, so a table whose CHECK predates those measures refuses every Service Line.
  const takesServiceUnits = stored.sql.includes("'ea'") && stored.sql.includes("'wh'");
  // A table written before a Service Quote existed has no `kind`, so it could not say which
  // shape of row it holds — and its rows are all Products', which is what the rebuild says. Nor
  // has it a column for a Service's own amount: the Product's price columns are the wrong place
  // for it, and they are NOT NULL besides.
  const namesTheKind = stored.sql.includes('kind');
  const holdsServicePrice = stored.sql.includes('service_price_cents');
  // A Service Line prices itself by a picked Charge (ADR-0022), and an invoice keeps the range
  // that Charge covered written out — so a table without either column cannot hold one.
  const holdsServiceCharge =
    stored.sql.includes('service_ceiling_qty') && stored.sql.includes('service_range');
  if (
    !callsQuantityFootage &&
    !chargesByDefault &&
    takesSquareFeet &&
    takesServiceUnits &&
    namesTheKind &&
    holdsServicePrice &&
    holdsServiceCharge
  ) {
    return;
  }

  const columns = ISSUED_QUOTE_ITEM_COLUMNS.join(', ');
  const before = ISSUED_QUOTE_ITEM_COLUMNS.map((column) =>
    column === 'quantity' && callsQuantityFootage ? 'linear_feet' : column
  ).join(', ');

  db.transaction(() => {
    db.exec(createIssuedQuoteItemsTable('issued_quote_items_rebuilt'));
    db.exec(
      `INSERT INTO issued_quote_items_rebuilt (${columns}) SELECT ${before} FROM issued_quote_items;`
    );
    db.exec('DROP TABLE issued_quote_items;');
    db.exec('ALTER TABLE issued_quote_items_rebuilt RENAME TO issued_quote_items;');
    // The old table took its index down with it, and the quote's own read still needs it.
    db.exec('CREATE INDEX IF NOT EXISTS idx_quote_items_quote ON issued_quote_items(quote_id);');
  })();
}

/**
 * Every column the catalog's Product table carries, in the order it writes them: the ones it
 * was created with and each one a later build added in place.
 */
const METAL_PRODUCT_COLUMNS = [
  'id',
  'name',
  'image_path',
  'unit',
  'material_type',
  'price_per_lf_cents',
  'is_available',
  'is_component',
  'all_colors',
  'sort_order',
  'created_at',
] as const;

/**
 * Rebuilds an older catalog's Product table so its `unit` CHECK takes square feet beside the
 * measures it already knows, and so every Product's colors, Material Types and declared
 * Components survive it. Discovered from the table itself — one whose CHECK already accepts
 * `'sf'` has had its turn — for the same reason the archive is: a database restored from an
 * older backup is rebuilt again, while one created fresh is the shape already.
 *
 * The children hang off this table by foreign key with ON DELETE CASCADE, so the rebuild drops
 * the old table with foreign keys off; otherwise dropping it would take every color and
 * Material Type with it. A fresh table is renamed into its place, which leaves the children
 * pointing at the name they always named.
 */
function rebuildMetalProductsUnit(db: Database.Database): void {
  const stored = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'metal_products'")
    .get() as { sql: string } | undefined;
  if (!stored?.sql || stored.sql.includes("'sf'")) return;

  const columns = METAL_PRODUCT_COLUMNS.join(', ');
  const foreignKeysWereOn = db.pragma('foreign_keys', { simple: true }) === 1;
  if (foreignKeysWereOn) db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      db.exec(createMetalProductsTable('metal_products_rebuilt'));
      db.exec(
        `INSERT INTO metal_products_rebuilt (${columns}) SELECT ${columns} FROM metal_products;`
      );
      db.exec('DROP TABLE metal_products;');
      db.exec('ALTER TABLE metal_products_rebuilt RENAME TO metal_products;');
    })();
  } finally {
    if (foreignKeysWereOn) db.pragma('foreign_keys = ON');
  }
}

/**
 * Every table the app reads, created if it is missing and never rebuilt here. The two Services
 * tables are the catalog's own kind (ADR-0018): `services` carries a name, a Service Type, one
 * Unit and — for a Service charged in Each — one Price, with two CHECKs carrying the model
 * rather than the routes. `unit` takes the four measures a Service charges by, `type` and `unit`
 * must agree — a Labor Service at the Worker-hour and nothing else, an All-inclusive one at
 * linear feet, square feet or Each (ADR-0019) — and `price_cents` is null or an amount, so
 * `$0.00` is stored as the amount it is and a negative one cannot be. `service_charges` holds the
 * ranges a Service bills by (ADR-0020): a ceiling quantity in the Service's own measure and the
 * amount that covers work up to it, cascading with its Service. There is no floor column — the
 * floor is the previous Charge's ceiling, and zero for the first — so a schedule cannot hold a
 * gap or an overlap, and no two Charges of one Service may share a ceiling.
 */
/**
 * The Status column every issued_quotes shape carries, derived from the one shared list so the
 * table's CHECK can never drift from the vocabulary the routes and the table render: a status
 * the word list gains is a status the database accepts, and one it drops is refused.
 */
const ISSUED_QUOTE_STATUS_DDL = `status TEXT NOT NULL DEFAULT '${DEFAULT_QUOTE_STATUS}' CHECK (status IN (${QUOTE_STATUSES.map((s) => `'${s}'`).join(', ')}))`;

/**
 * The archive's quote table, written the one way it is written: a fresh database is born with
 * this shape, and a rebuild of an older one is left carrying the same. The Status CHECK derives
 * from the shared list (above), so a Status the vocabulary gains has to be let in here too — a
 * table that predates it refuses the new one rather than storing it, which is what the rebuild
 * below exists for. The Completed Date is null for every Status but Finished.
 */
function createIssuedQuotesTable(table: string): string {
  return `
    CREATE TABLE IF NOT EXISTS ${table} (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quote_number TEXT UNIQUE NOT NULL,
      quote_date TEXT NOT NULL,
      customer_name TEXT,
      customer_address TEXT,
      seller_name TEXT,
      down_payment_pct INTEGER,
      senior_discount_pct INTEGER,
      total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
      ${ISSUED_QUOTE_STATUS_DDL},
      finished_date TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL
    );`;
}

/**
 * Every column the archive's quote table carries, in the order it writes them: the ones it was
 * created with and each one a later build added in place. The rebuild copies all of them, so a
 * database from any build before this one keeps every figure it was sold with.
 */
const ISSUED_QUOTE_COLUMNS = [
  'id',
  'quote_number',
  'quote_date',
  'customer_name',
  'customer_address',
  'seller_name',
  'down_payment_pct',
  'senior_discount_pct',
  'total_cents',
  'status',
  'finished_date',
  'created_by',
  'created_at',
] as const;

/**
 * Rebuilds an older archive's quote table so its Status CHECK takes every Status the shared
 * list knows — SQLite cannot widen a CHECK in place, so the table is rebuilt around it.
 * Discovered from the table itself — one whose CHECK already accepts `'finished'` has had its
 * turn — rather than from a settings flag, so a database restored from an older backup is
 * rebuilt again on its next open while one created fresh is never touched. A table that
 * predates the Status column altogether never needs this: `ensureColumn` hands it the column
 * with the current CHECK already written.
 *
 * The Lines hang off this table by foreign key with ON DELETE CASCADE, so the rebuild drops
 * the old table with foreign keys off; otherwise dropping it would take every Line with it. A
 * fresh table is renamed into its place, which leaves the children pointing at the name they
 * always named. Rows keep their id, their number and their figures, and a quote already marked
 * Finished keeps the date it was marked with.
 */
function rebuildIssuedQuotesStatus(db: Database.Database): void {
  const stored = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'issued_quotes'")
    .get() as { sql: string } | undefined;
  if (!stored?.sql) return;
  // The CHECK carries the vocabulary: a table whose CHECK already names Finished is current.
  if (stored.sql.includes("'finished'")) return;
  // A table with no Status column at all gets the current one from ensureColumn, CHECK included.
  if (!stored.sql.includes('status')) return;

  const columns = ISSUED_QUOTE_COLUMNS.join(', ');
  const foreignKeysWereOn = db.pragma('foreign_keys', { simple: true }) === 1;
  if (foreignKeysWereOn) db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      db.exec(createIssuedQuotesTable('issued_quotes_rebuilt'));
      db.exec(
        `INSERT INTO issued_quotes_rebuilt (${columns}) SELECT ${columns} FROM issued_quotes;`
      );
      db.exec('DROP TABLE issued_quotes;');
      db.exec('ALTER TABLE issued_quotes_rebuilt RENAME TO issued_quotes;');
      // The old table took its index down with it, and the quote's own read still needs it.
      db.exec(
        'CREATE INDEX IF NOT EXISTS idx_issued_quotes_date ON issued_quotes(quote_date);'
      );
    })();
  } finally {
    if (foreignKeysWereOn) db.pragma('foreign_keys = ON');
  }
}

export function initSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS metal_colors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      hex_code TEXT NOT NULL,
      price_per_lf_cents INTEGER NOT NULL CHECK (price_per_lf_cents >= 0),
      is_available INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    ${createMetalProductsTable('metal_products')}

    CREATE TABLE IF NOT EXISTS product_components (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      parent_product_id INTEGER NOT NULL,
      component_product_id INTEGER NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE (parent_product_id, component_product_id),
      CHECK (parent_product_id <> component_product_id),
      FOREIGN KEY (parent_product_id) REFERENCES metal_products(id) ON DELETE CASCADE,
      FOREIGN KEY (component_product_id) REFERENCES metal_products(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS product_colors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      color_id INTEGER NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE (product_id, color_id),
      FOREIGN KEY (product_id) REFERENCES metal_products(id) ON DELETE CASCADE,
      FOREIGN KEY (color_id) REFERENCES metal_colors(id) ON DELETE CASCADE
    );

    ${createIssuedQuotesTable('issued_quotes')}

    ${createIssuedQuoteItemsTable('issued_quote_items')}

    CREATE TABLE IF NOT EXISTS product_materials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      price_per_lf_cents INTEGER NOT NULL CHECK (price_per_lf_cents >= 0),
      width_in REAL,
      gauge TEXT,
      length_ft REAL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (product_id) REFERENCES metal_products(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS product_material_sizes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      material_id INTEGER NOT NULL,
      price_per_lf_cents INTEGER NOT NULL CHECK (price_per_lf_cents >= 0),
      width_in REAL,
      gauge TEXT,
      length_ft REAL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (material_id) REFERENCES product_materials(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS services (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      image_path TEXT,
      type TEXT NOT NULL CHECK (type IN ('inclusive', 'labor')),
      unit TEXT NOT NULL CHECK (unit IN ('lf', 'sf', 'ea', 'wh')),
      price_cents INTEGER CHECK (price_cents IS NULL OR price_cents >= 0),
      is_available INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      CHECK (
        (type = 'labor' AND unit = 'wh') OR
        (type = 'inclusive' AND unit IN ('lf', 'sf', 'ea'))
      )
    );

    CREATE TABLE IF NOT EXISTS service_charges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      service_id INTEGER NOT NULL,
      ceiling_qty REAL NOT NULL CHECK (ceiling_qty > 0),
      price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE (service_id, ceiling_qty),
      FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS quote_sequences (
      year INTEGER PRIMARY KEY,
      last_seq INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'user')) DEFAULT 'user',
      is_active INTEGER NOT NULL DEFAULT 1,
      must_change_password INTEGER NOT NULL DEFAULT 0,
      permissions_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_login_at TEXT
    );

    CREATE TABLE IF NOT EXISTS user_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT UNIQUE NOT NULL,
      user_id INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_user_sessions_token ON user_sessions(token_hash);
    CREATE INDEX IF NOT EXISTS idx_user_sessions_expires ON user_sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_quote_items_quote ON issued_quote_items(quote_id);
    CREATE INDEX IF NOT EXISTS idx_issued_quotes_date ON issued_quotes(quote_date);
    CREATE INDEX IF NOT EXISTS idx_product_materials_product ON product_materials(product_id);
    CREATE INDEX IF NOT EXISTS idx_product_material_sizes_material ON product_material_sizes(material_id);
    CREATE INDEX IF NOT EXISTS idx_product_components_parent ON product_components(parent_product_id);
    CREATE INDEX IF NOT EXISTS idx_product_components_component ON product_components(component_product_id);
    CREATE INDEX IF NOT EXISTS idx_services_sort ON services(sort_order);
    CREATE INDEX IF NOT EXISTS idx_service_charges_service ON service_charges(service_id);
  `);

  // The card named the Customer by name alone until the address joined it, so every quote
  // issued before then carries none.
  ensureColumn(db, 'issued_quotes', 'customer_address', 'customer_address TEXT');
  ensureColumn(db, 'issued_quotes', 'seller_name', 'seller_name TEXT');
  ensureColumn(db, 'issued_quotes', 'down_payment_pct', 'down_payment_pct INTEGER');
  ensureColumn(db, 'issued_quotes', 'senior_discount_pct', 'senior_discount_pct INTEGER');
  // A quote issued before its outcome could be recorded carries none, so it reads as the one
  // state that says so: Pending, awaiting an answer no one wrote down.
  ensureColumn(db, 'issued_quotes', 'status', ISSUED_QUOTE_STATUS_DDL);
  // The day the work was done exists only for a Finished quote; every quote issued before the
  // Status could say so carries none, which is what the null column says of its rows.
  ensureColumn(db, 'issued_quotes', 'finished_date', 'finished_date TEXT');
  ensureColumn(db, 'issued_quote_items', 'note', 'note TEXT');
  ensureColumn(db, 'issued_quote_items', 'material_type', 'material_type TEXT');
  ensureColumn(db, 'issued_quote_items', 'width_in', 'width_in REAL');
  ensureColumn(db, 'issued_quote_items', 'gauge', 'gauge TEXT');
  ensureColumn(db, 'issued_quote_items', 'length_ft', 'length_ft REAL');
  // Every Line issued before a Unit could be chosen was footage, which is what the column
  // default makes of its rows: a stored quantity says nothing without the Unit beside it.
  // It arrives in the shape that build gave it; the rebuild below lends the table the one
  // shape every reader since expects.
  ensureColumn(
    db,
    'issued_quote_items',
    'unit',
    "unit TEXT NOT NULL DEFAULT 'lf' CHECK (unit IN ('lf', 'qty'))"
  );
  // A Component's Line hangs off its Product's (ADR-0006), so the part is recorded beneath
  // the row that carries it rather than as a product of its own. Every Line issued before
  // Components existed is a Product's, which is what the null parent says of its rows.
  ensureColumn(db, 'issued_quote_items', 'parent_item_id', 'parent_item_id INTEGER');
  // Whether a Component was charged on top of its Product. Every Line issued before
  // Components existed counts, and so does every Product's: that is how a row written without
  // the column reads. A new Line's own default is the other way round — a part starts out of
  // the price — which the rebuild below settles, since a default cannot be changed in place.
  ensureColumn(
    db,
    'issued_quote_items',
    'in_total',
    'in_total INTEGER NOT NULL DEFAULT 1 CHECK (in_total IN (0, 1))'
  );
  // A Service Quote archives a Service's Line beside a Product's in the one table (ADR-0023),
  // so a row says which kind it is and, when it is a Service's, what its amount already
  // contains. Every row written before this is a Product's, which is what the default says.
  ensureColumn(
    db,
    'issued_quote_items',
    'kind',
    "kind TEXT NOT NULL DEFAULT 'product' CHECK (kind IN ('product', 'service'))"
  );
  ensureColumn(db, 'issued_quote_items', 'source_service_id', 'source_service_id INTEGER');
  ensureColumn(db, 'issued_quote_items', 'service_type', 'service_type TEXT');
  ensureColumn(db, 'issued_quote_items', 'service_price_cents', 'service_price_cents INTEGER');
  // A Service Line prices itself by the Charge the seller picked rather than by a quantity times
  // a rate (ADR-0022): the ceiling is what names that Charge, and the range it covered is kept
  // written out, so editing the catalog cannot rewrite an invoice already issued.
  ensureColumn(db, 'issued_quote_items', 'service_ceiling_qty', 'service_ceiling_qty REAL');
  ensureColumn(db, 'issued_quote_items', 'service_range', 'service_range TEXT');
  // The archive's Line table takes its final shape here, once every column a build added in
  // place is present to be carried across.
  rebuildIssuedQuoteItems(db);

  // sort_order migrations for drag & drop reordering (backfill preserves id order)
  ensureColumn(db, 'metal_colors', 'sort_order', 'sort_order INTEGER NOT NULL DEFAULT 0', () => {
    db.exec(
      'UPDATE metal_colors SET sort_order = (SELECT COUNT(*) FROM metal_colors AS c2 WHERE c2.id < metal_colors.id);'
    );
  });
  // A Product says how it is sold (ADR-0011). The column's default is the backfill: every
  // Product recorded before the choice was sold by the foot, so nothing in the catalog starts
  // behaving differently until someone opens it and chooses otherwise.
  ensureColumn(
    db,
    'metal_products',
    'unit',
    "unit TEXT DEFAULT 'lf' CHECK (unit IN ('lf', 'sf', 'qty', 'lbs'))"
  );
  ensureColumn(db, 'metal_products', 'material_type', 'material_type TEXT');
  // Additive and defaulting to 0: every Product recorded before Components existed stays
  // unflagged, so none of them is silently offered as a part of another.
  ensureColumn(db, 'metal_products', 'is_component', 'is_component INTEGER NOT NULL DEFAULT 0');
  // Every Product recorded before a Product offered Colors offered all of them — that is what
  // the quote showed — so the column defaults to 1 and the catalog reads exactly as it did.
  // A Product saved by the editor says which Colors it offers, and the stored list holds only
  // the Colors chosen for it.
  ensureColumn(db, 'metal_products', 'all_colors', 'all_colors INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'metal_products', 'sort_order', 'sort_order INTEGER NOT NULL DEFAULT 0', () => {
    db.exec(
      'UPDATE metal_products SET sort_order = (SELECT COUNT(*) FROM metal_products AS p2 WHERE p2.id < metal_products.id);'
    );
  });

  // If an older build already created product_materials without measure columns
  // (legacy two-table layout), add the missing columns in place — no data loss.
  ensureColumn(db, 'product_materials', 'width_in', 'width_in REAL');
  ensureColumn(db, 'product_materials', 'gauge', 'gauge TEXT');
  ensureColumn(db, 'product_materials', 'length_ft', 'length_ft REAL');

  migrateProductMaterials(db);
  migrateMaterialSizes(db);

  // The catalog takes a measure it did not know when this database was written. Last, so
  // every column a build added in place is there to be carried across.
  rebuildMetalProductsUnit(db);

  // The archive takes a Status it did not know when this database was written, its CHECK
  // widened around the rows it already holds. Last, so every column a build added in place —
  // the Completed Date among them — is there to be carried across.
  rebuildIssuedQuotesStatus(db);
}

/** Marks the one-time split of flat material rows into Material Types holding Sizes. */
export const MATERIAL_SIZES_MIGRATED_KEY = 'product_material_sizes_migrated';

/**
 * One-time, non-destructive move to Material Types that hold Sizes: each material row's
 * recorded Dimensions become one Size carrying that row's Price, and rows sharing a name
 * collapse into a single Material Type that keeps the first row's Price. The legacy
 * product_materials columns keep their values, so older readers and exports still find
 * what they expect.
 */
export function migrateMaterialSizes(db: Database.Database): void {
  const flag = db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(MATERIAL_SIZES_MIGRATED_KEY) as { value: string } | undefined;
  if (flag?.value === '1') return;

  const rows = db
    .prepare('SELECT * FROM product_materials ORDER BY product_id ASC, sort_order ASC, id ASC')
    .all() as ProductMaterialRow[];

  db.transaction(() => {
    // The first row of each name stays the Material Type and keeps its own Price;
    // later rows of that name give their Dimensions and Price up as one more Size.
    const typeIdByKey = new Map<string, number>();
    const sizeCountByType = new Map<number, number>();
    const insertSize = db.prepare(`
      INSERT INTO product_material_sizes (material_id, price_per_lf_cents, width_in, gauge, length_ft, sort_order, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const deleteType = db.prepare('DELETE FROM product_materials WHERE id = ?');
    const now = new Date().toISOString();

    for (const row of rows) {
      const key = `${row.product_id}\u0000${row.name.trim().toLowerCase()}`;
      const keptTypeId = typeIdByKey.get(key);
      const typeId = keptTypeId ?? row.id;
      typeIdByKey.set(key, typeId);

      if (hasRecordedDimensions(row)) {
        const sizeIndex = sizeCountByType.get(typeId) ?? 0;
        insertSize.run(
          typeId,
          row.price_per_lf_cents,
          row.width_in,
          row.gauge,
          row.length_ft,
          sizeIndex,
          now
        );
        sizeCountByType.set(typeId, sizeIndex + 1);
      }

      if (keptTypeId !== undefined && keptTypeId !== row.id) {
        deleteType.run(row.id);
      }
    }

    db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)').run(
      MATERIAL_SIZES_MIGRATED_KEY,
      '1'
    );
  })();
}

/** True when a row carries at least one Dimension, so it describes a Size rather than a general Price. */
function hasRecordedDimensions(row: {
  gauge: string | null;
  width_in: number | null;
  length_ft: number | null;
}): boolean {
  return (
    Boolean(row.gauge && row.gauge.trim()) ||
    (row.width_in !== null && row.width_in > 0) ||
    (row.length_ft !== null && row.length_ft > 0)
  );
}

// One-time, non-destructive migration to the single-table product_materials layout:
// 1. If the legacy two-table layout exists (product_material_measures), copy each
//    material's measures (and a per-measure price override, first one wins) into
//    product_materials. The legacy table itself is left untouched.
// 2. Unpack legacy comma-separated metal_products.material_type values into
//    product_materials rows, each inheriting the product's current price.
// The material_type column stays in sync (comma-joined names) for legacy readers.
function migrateProductMaterials(db: Database.Database): void {
  const flag = db
    .prepare("SELECT value FROM app_settings WHERE key = 'product_materials_migrated'")
    .get() as { value: string } | undefined;
  if (flag?.value === '1') return;

  const legacyMeasuresTable = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'product_material_measures'")
    .get();

  const products = db
    .prepare('SELECT id, material_type, price_per_lf_cents FROM metal_products ORDER BY id ASC')
    .all() as Array<{ id: number; material_type: string | null; price_per_lf_cents: number }>;
  const hasMaterials = db.prepare('SELECT product_id, COUNT(*) AS cnt FROM product_materials GROUP BY product_id');
  const existing = new Set(
    (hasMaterials.all() as Array<{ product_id: number }>).map((r) => r.product_id)
  );
  const insert = db.prepare(`
    INSERT INTO product_materials (product_id, name, price_per_lf_cents, sort_order, created_at)
    VALUES (?, ?, ?, ?, ?)
  `);
  const now = new Date().toISOString();
  db.transaction(() => {
    // Step 1: absorb legacy product_material_measures rows into product_materials.
    if (legacyMeasuresTable) {
      const legacyRows = db
        .prepare(
          'SELECT material_id, width_in, gauge, length_ft, price_per_lf_cents FROM product_material_measures ORDER BY material_id ASC, id ASC'
        )
        .all() as Array<{
        material_id: number;
        width_in: number | null;
        gauge: string | null;
        length_ft: number | null;
        price_per_lf_cents: number | null;
      }>;
      const merge = db.prepare(`
        UPDATE product_materials
        SET width_in = COALESCE(width_in, ?),
            gauge = COALESCE(gauge, ?),
            length_ft = COALESCE(length_ft, ?),
            price_per_lf_cents = COALESCE(?, price_per_lf_cents)
        WHERE id = ?
      `);
      const priceTakenFor = new Set<number>();
      for (const m of legacyRows) {
        const priceOverride =
          m.price_per_lf_cents !== null && !priceTakenFor.has(m.material_id)
            ? m.price_per_lf_cents
            : null;
        if (m.price_per_lf_cents !== null) priceTakenFor.add(m.material_id);
        merge.run(m.width_in, m.gauge, m.length_ft, priceOverride, m.material_id);
      }
    }

    // Step 2: unpack comma-separated material_type for products without material rows, reading
    // the names the way the catalog writer reads them: trimmed, and one per spelling. A legacy
    // column holding "Aluminum, aluminum" would otherwise yield two Material Types that differ
    // only in case, and the quote could never select the second — the writer refuses that pair.
    for (const p of products) {
      if (existing.has(p.id)) continue;
      const seen = new Set<string>();
      const names: string[] = [];
      for (const part of (p.material_type ?? '').split(',')) {
        const name = part.trim();
        if (!name) continue;
        const key = name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        names.push(name);
      }
      names.forEach((name, idx) => {
        insert.run(p.id, name, p.price_per_lf_cents, idx, now);
      });
    }
    db.prepare(
      "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('product_materials_migrated', '1')"
    ).run();
  })();
}

function groupBy<T, K>(rows: readonly T[], keyOf: (row: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const list = map.get(key);
    if (list) {
      list.push(row);
    } else {
      map.set(key, [row]);
    }
  }
  return map;
}

/** Fetch all product materials grouped by product_id, each with its Sizes in creation order. */
export function getMaterialsByProductId(
  db: Database.Database
): Map<number, MaterialTypeWithSizes[]> {
  const rows = db
    .prepare('SELECT * FROM product_materials ORDER BY product_id ASC, sort_order ASC, id ASC')
    .all() as ProductMaterialRow[];
  const sizesByMaterial = getSizesByMaterialId(db);
  const result = new Map<number, MaterialTypeWithSizes[]>();
  for (const [productId, materials] of groupBy(rows, (row) => row.product_id)) {
    result.set(
      productId,
      materials.map((m) => ({ ...m, sizes: sizesByMaterial.get(m.id) ?? [] }))
    );
  }
  return result;
}

/** Fetch all Sizes grouped by material_id, in creation order. */
function getSizesByMaterialId(
  db: Database.Database
): Map<number, ProductMaterialSizeRow[]> {
  const rows = db
    .prepare('SELECT * FROM product_material_sizes ORDER BY material_id ASC, sort_order ASC, id ASC')
    .all() as ProductMaterialSizeRow[];
  return groupBy(rows, (row) => row.material_id);
}

/** Attach a nested `materials` array to product rows (empty array when none defined). */
export function attachMaterials<T extends { id: number }>(
  db: Database.Database,
  products: T[]
): Array<T & { materials: MaterialTypeWithSizes[] }> {
  const byProduct = getMaterialsByProductId(db);
  return products.map((p) => ({ ...p, materials: byProduct.get(p.id) ?? [] }));
}

/**
 * Every Product's declared Component ids, grouped by the Product declaring them, in the
 * order they were declared. The catalog read carries these ids rather than copies of the
 * Products, so the Products table and the Component picker resolve names and Statuses
 * against the one payload the client already holds.
 */
export function getComponentIdsByProductId(db: Database.Database): Map<number, number[]> {
  const rows = db
    .prepare('SELECT * FROM product_components ORDER BY parent_product_id ASC, sort_order ASC, id ASC')
    .all() as ProductComponentRow[];

  const idsByProduct = new Map<number, number[]>();
  for (const row of rows) {
    const ids = idsByProduct.get(row.parent_product_id);
    if (ids) {
      ids.push(row.component_product_id);
    } else {
      idsByProduct.set(row.parent_product_id, [row.component_product_id]);
    }
  }
  return idsByProduct;
}

/** Attach the declared Component ids to product rows (empty array when it declares none). */
export function attachComponents<T extends { id: number }>(
  db: Database.Database,
  products: T[]
): Array<T & { component_ids: number[] }> {
  const byProduct = getComponentIdsByProductId(db);
  return products.map((p) => ({ ...p, component_ids: byProduct.get(p.id) ?? [] }));
}

/**
 * Every Product's offered Color ids, grouped by Product, in the order the editor recorded them.
 * A Product offering the whole catalog still carries the ids it was saved with, so the editor
 * can show what it would offer were the flag turned off.
 */
export function getColorIdsByProductId(db: Database.Database): Map<number, number[]> {
  const rows = db
    .prepare('SELECT * FROM product_colors ORDER BY product_id ASC, sort_order ASC, id ASC')
    .all() as ProductColorRow[];

  const idsByProduct = new Map<number, number[]>();
  for (const row of rows) {
    const ids = idsByProduct.get(row.product_id);
    if (ids) {
      ids.push(row.color_id);
    } else {
      idsByProduct.set(row.product_id, [row.color_id]);
    }
  }
  return idsByProduct;
}

/** Attach the offered Color ids to product rows (empty array when it offers none). */
export function attachColors<T extends { id: number }>(
  db: Database.Database,
  products: T[]
): Array<T & { color_ids: number[] }> {
  const byProduct = getColorIdsByProductId(db);
  return products.map((p) => ({ ...p, color_ids: byProduct.get(p.id) ?? [] }));
}

/** A Color as the Colors table lists it: the stored row, plus how many Products offer it. */
export interface MetalColorCatalogRow extends MetalColorRow {
  product_count: number;
}

/**
 * How many Products offer each Color, keyed by Color id: the answer the Colors table prints
 * and the printed catalog repeats.
 *
 * A Product offering the whole catalog counts for every Color at once, and one offering a
 * chosen few counts only for those (ADR-0009). While the flag is on, the ids the Product was
 * saved with say nothing about what it offers, so they are not counted — a Color cannot be
 * counted twice for one Product, and a Product cannot count for a Color it does not offer.
 */
export function getProductCountByColorId(db: Database.Database): Map<number, number> {
  const rows = db
    .prepare(
      `SELECT
         c.id AS color_id,
         (SELECT COUNT(*) FROM metal_products WHERE all_colors = 1) + COALESCE(chosen.n, 0)
           AS product_count
       FROM metal_colors c
       LEFT JOIN (
         SELECT pc.color_id AS color_id, COUNT(*) AS n
         FROM product_colors pc
         JOIN metal_products p ON p.id = pc.product_id
         WHERE p.all_colors = 0
         GROUP BY pc.color_id
       ) AS chosen ON chosen.color_id = c.id`
    )
    .all() as Array<{ color_id: number; product_count: number }>;

  const counts = new Map<number, number>();
  for (const row of rows) counts.set(row.color_id, row.product_count);
  return counts;
}

/** Attach how many Products offer each Color to the Color rows the catalog serves. */
export function attachProductCount<T extends { id: number }>(
  db: Database.Database,
  colors: T[]
): Array<T & { product_count: number }> {
  const counts = getProductCountByColorId(db);
  return colors.map((color) => ({ ...color, product_count: counts.get(color.id) ?? 0 }));
}

async function createProfileThumbnail(filename: string, svgMarkup: string): Promise<string> {
  ensureDataDirs();
  const outPath = path.join(PRODUCT_IMAGES_DIR, filename);
  if (!fs.existsSync(outPath)) {
    await sharp(Buffer.from(svgMarkup))
      .resize(128, 128, { fit: 'contain', background: { r: 247, g: 247, b: 247, alpha: 1 } })
      .png()
      .toFile(outPath);
  }
  return `products/${filename}`;
}

export async function seedInitialDataIfEmpty(): Promise<void> {
  const db = getDb();
  const seededRow = db
    .prepare("SELECT value FROM app_settings WHERE key = 'initial_seeded'")
    .get() as { value: string } | undefined;

  if (seededRow?.value === '1') {
    return;
  }

  const colorCount = (db.prepare('SELECT COUNT(*) as cnt FROM metal_colors').get() as { cnt: number }).cnt;
  const productCount = (db.prepare('SELECT COUNT(*) as cnt FROM metal_products').get() as { cnt: number }).cnt;

  if (colorCount === 0 && productCount === 0) {
    const now = new Date().toISOString();

    const insertColor = db.prepare(`
      INSERT INTO metal_colors (name, hex_code, price_per_lf_cents, is_available, created_at)
      VALUES (?, ?, 0, 1, ?)
    `);

    // A Color carries no price: name and HEX only (ADR-0007).
    const seedColors: Array<[string, string]> = [
      ['AdelCo Cobalt Blue', '#084091'],
      ['Forest Pine Green', '#2A6F3B'],
      ['Charcoal Slate', '#36414C'],
      ['Matte Obsidian Black', '#1B1F23'],
      ['Galvalume Silver', '#B8C2CC'],
    ];

    for (const [name, hex] of seedColors) {
      insertColor.run(name, hex, now);
    }

    const ribbedSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
      <rect width="128" height="128" fill="#f7f7f7"/>
      <polyline points="8,88 24,88 32,48 48,48 56,88 72,88 80,48 96,48 104,88 120,88" fill="none" stroke="#084091" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>
      <line x1="8" y1="98" x2="120" y2="98" stroke="#94a3b8" stroke-width="2" stroke-dasharray="4 4"/>
    </svg>`;

    const seamSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
      <rect width="128" height="128" fill="#f7f7f7"/>
      <polyline points="10,88 34,88 34,38 42,38 42,88 86,88 86,38 94,38 94,88 118,88" fill="none" stroke="#084091" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>
      <line x1="10" y1="98" x2="118" y2="98" stroke="#2a6f3b" stroke-width="2"/>
    </svg>`;

    const corrugatedSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
      <rect width="128" height="128" fill="#f7f7f7"/>
      <path d="M8,68 Q20,42 32,68 T56,68 T80,68 T104,68 T120,56" fill="none" stroke="#084091" stroke-width="6" stroke-linecap="round"/>
      <line x1="8" y1="92" x2="120" y2="92" stroke="#94a3b8" stroke-width="2" stroke-dasharray="4 4"/>
    </svg>`;

    const boardBattenSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
      <rect width="128" height="128" fill="#f7f7f7"/>
      <polyline points="8,86 22,86 22,46 38,46 38,86 64,86 64,46 80,46 80,86 106,86 106,46 120,46" fill="none" stroke="#2a6f3b" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>
    </svg>`;

    const p1 = await createProfileThumbnail('seed-ribbed-29ga.png', ribbedSvg);
    const p2 = await createProfileThumbnail('seed-standing-seam.png', seamSvg);
    const p3 = await createProfileThumbnail('seed-corrugated.png', corrugatedSvg);
    const p4 = await createProfileThumbnail('seed-board-batten.png', boardBattenSvg);

    const insertProduct = db.prepare(`
      INSERT INTO metal_products (name, image_path, price_per_lf_cents, is_available, created_at)
      VALUES (?, ?, ?, 1, ?)
    `);

    insertProduct.run('29 Ga Ribbed Roof Panel (36" Coverage)', p1, 425, now);
    insertProduct.run('16" Snap-Lock Standing Seam (26 Ga)', p2, 680, now);
    insertProduct.run('7/8" Structural Corrugated Sheet', p3, 510, now);
    insertProduct.run('12" Board & Batten Vertical Siding', p4, 595, now);
  }

  db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('initial_seeded', '1')").run();
}

export function getSetting(key: string, fallback = ''): string {
  const db = getDb();
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : fallback;
}

export function setSetting(key: string, value: string): void {
  const db = getDb();
  db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)').run(key, value);
}

/**
 * The characters a Quote Number code may hold: digits and upper-case letters with the ones that
 * look alike when read aloud or typed by hand left out — no 0 or O, no 1 or I. Thirty-two
 * characters, so five of them hold over 33 million distinct codes.
 */
const QUOTE_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/** The length of a Quote Number code: five characters from the alphabet above. */
const QUOTE_CODE_LENGTH = 5;

/**
 * A short random code that identifies an Issued Quote: five characters from an alphabet that
 * leaves out the ones read alike (0/O, 1/I), checked against the numbers already issued so a
 * collision never writes. The year, the prefix and the yearly sequence it replaces are gone —
 * the code is the whole number, and it never repeats.
 */
export function generateQuoteCode(db: Database.Database): string {
  const checkStmt = db.prepare('SELECT 1 FROM issued_quotes WHERE quote_number = ?');
  for (;;) {
    let code = '';
    for (let i = 0; i < QUOTE_CODE_LENGTH; i++) {
      code += QUOTE_CODE_ALPHABET[crypto.randomInt(QUOTE_CODE_ALPHABET.length)];
    }
    if (!checkStmt.get(code)) return code;
  }
}

export function resolveSafeImagePath(relPath: string | null | undefined): string | null {
  if (!relPath) return null;
  const cleaned = relPath.replace(/^\/+/, '');
  const full = path.resolve(IMAGES_DIR, cleaned);
  if (!full.startsWith(IMAGES_DIR + path.sep)) {
    return null;
  }
  return fs.existsSync(full) ? full : null;
}

/**
 * Copies a catalog Photo into the quote's own image store, so deleting the Product or the
 * Service from the catalog leaves an issued quote looking as it did (ADR-0023). A Product's
 * Photo and a Service's are both stored under `images/`, and both land in `images/quotes/`.
 *
 * The copy is named by its bytes: two quotes carrying one catalog Photo name one file, so the
 * store grows with the catalog and not with the number of quotes (ADR-0025). Sharing the file is
 * safe because {@link removeImageFileIfUnused} looks for a row that names it before deleting it,
 * so the name lives until the last quote carrying it is gone. A file an older database already
 * names keeps its timestamped name: a path is a string in `issued_quote_items`, and nothing here
 * rewrites one.
 */
export function copyCatalogImageToQuoteSnapshot(relPath: string | null): string | null {
  const srcFull = resolveSafeImagePath(relPath);
  if (!srcFull) return null;
  ensureDataDirs();
  const ext = path.extname(srcFull) || '.png';
  const bytes = fs.readFileSync(srcFull);
  // Cut to 32 hex characters: 128 bits is far past the point where two photos of one catalog could
  // name the same file, and a name half that width still reads in a log.
  const digest = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 32);
  const snapshotName = `quote-${digest}${ext}`;
  const destFull = path.join(QUOTE_IMAGES_DIR, snapshotName);
  // The first quote to carry these bytes writes the file; every later one names what it finds. A
  // copy cut short by a crash is written again: the length is what says whether it is whole.
  const stored = fs.statSync(destFull, { throwIfNoEntry: false });
  if (!stored || stored.size !== bytes.length) {
    // Written beside the name and renamed onto it, so a reader never sees half a picture — a
    // second quote may be reading the file while this one writes it. The staged name carries no
    // photo's extension, so debris a crash leaves behind is no picture a row can name.
    const temp = path.join(QUOTE_IMAGES_DIR, `.${snapshotName}.${process.pid}.tmp`);
    fs.writeFileSync(temp, bytes);
    fs.renameSync(temp, destFull);
  }
  return `quotes/${snapshotName}`;
}

export function removeImageFileIfUnused(relPath: string | null | undefined): void {
  if (!relPath) return;
  const db = getDb();
  const prodRef = db
    .prepare('SELECT 1 FROM metal_products WHERE image_path = ? LIMIT 1')
    .get(relPath);
  const quoteRef = db
    .prepare('SELECT 1 FROM issued_quote_items WHERE product_image_path = ? LIMIT 1')
    .get(relPath);
  const serviceRef = db
    .prepare('SELECT 1 FROM services WHERE image_path = ? LIMIT 1')
    .get(relPath);
  if (prodRef || quoteRef || serviceRef) {
    return;
  }

  const full = resolveSafeImagePath(relPath);
  if (full && fs.existsSync(full)) {
    try {
      fs.unlinkSync(full);
    } catch {
      // ignore unlink error
    }
  }
}
