import { type Request, type Response, Router } from 'express';
import {
  type AuthenticatedRequest,
  type PermissionKey,
  requireAnyPermission,
  requireAuth,
  requirePermission,
  roleHasPermission,
} from '../auth.ts';
import {
  hasValidImageMagic,
  IMAGE_TYPE_REFUSAL,
} from '../catalogImage.ts';
import {
  checkComponentDeclaration,
  parseComponentFlag,
  parseComponentIdsInput,
  replaceProductComponents,
  withdrawComponent,
} from '../components.ts';
import {
  attachColors,
  attachComponents,
  attachMaterials,
  attachProductCount,
  getDb,
  type MetalColorCatalogRow,
  type MetalColorRow,
  type MetalProductRow,
  PRODUCT_IMAGES_DIR,
  removeImageFileIfUnused,
  resolveSafeImagePath,
} from '../db.ts';
import { buildColorsPdf, buildProductsPdf, sendExport } from '../exports.ts';
import { makeAvailabilityHandler, makeReorderHandler } from './catalogRowHandlers.ts';
import { photoField, storePhoto } from './photoField.ts';
import {
  materialTypeColumnValue,
  type ParsedMaterialTypeInput,
  parseMaterialsInput,
  replaceProductMaterials,
} from '../materials.ts';
import {
  parseAllColorsFlag,
  parseColorIdsInput,
  replaceProductColors,
} from '../productColors.ts';
import { parseProductUnitField, priceWording, type ProductUnit } from '../../shared/unit.ts';
import {
  normalizeHex,
  paramAsString,
  parseCents,
  parsePositiveInt,
} from '../validation.ts';

interface ColorInput {
  name: string;
  hex: string;
}

function parseColorInput(body: unknown): { ok: true; value: ColorInput } | { ok: false; error: string } {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const name = typeof b.name === 'string' ? b.name.trim().slice(0, 120) : '';
  const hex = normalizeHex(b.hex_code);
  if (!name) return { ok: false, error: 'Color name is required.' };
  if (!hex) return { ok: false, error: 'Valid 6-digit HEX code (e.g. #084091) is required.' };
  return { ok: true, value: { name, hex } };
}

interface ProductInput {
  name: string;
  /** The measure the Product is sold in (ADR-0011); null is no Unit at all: Fixed Price. */
  unit: ProductUnit;
  materialType: string;
  /** Null when the form sends none: the legacy product-level price is then left as recorded. */
  priceCents: number | null;
  removeImage: boolean;
  materials: ParsedMaterialTypeInput[];
  /** Whether other Products may include this one; the editor always sends it. */
  isComponent: boolean;
  /** The Products this one declares as Components; the editor always sends the whole list. */
  componentIds: number[];
  /** Whether this Product offers every Color in the catalog, including ones added later. */
  allColors: boolean;
  /** The Colors this Product offers while it does not offer them all; sent whole every save. */
  colorIds: number[];
  /** Explicit Preview confirmation (saveAsPreview): required to save with no material types. */
  saveAsPreview: boolean;
  imageValid: boolean;
}

function parseProductInput(req: Request): { ok: true; value: ProductInput } | { ok: false; error: string } {
  const b = req.body ?? {};
  const name = typeof b.name === 'string' ? b.name.trim().slice(0, 120) : '';
  const materialType = typeof b.material_type === 'string' ? b.material_type.trim().slice(0, 200) : '';
  // A Product says how it is sold. The field is read, not only its value: a unit the payload
  // sends as null is the Fixed Price the catalog echoes back, so a client that reads a Product
  // and saves it back keeps it, while a body that carries no unit at all sells by the foot —
  // every Product the catalog already holds — and a measure the app does not sell in is refused
  // rather than silently recorded as linear feet (ADR-0011).
  const parsedUnit = parseProductUnitField(b);
  // ADR-0001: prices live on Material Types and Sizes, so the form no longer asks for one.
  // The legacy column is still accepted, but only written when a value is actually sent.
  const priceProvided =
    b.price_per_lf_cents !== undefined && b.price_per_lf_cents !== null && b.price_per_lf_cents !== '';
  const priceCents = priceProvided ? parseCents(b.price_per_lf_cents) : null;
  const removeImage = b.remove_image === 'true' || b.remove_image === true;
  // The API shape for "save as Preview" (ADR-0002): the request carries saveAsPreview —
  // `true` in JSON, 'true' as a multipart form field.
  const saveAsPreview = b.saveAsPreview === true || b.saveAsPreview === 'true';

  if (!name) return { ok: false, error: 'Product name is required.' };
  if (!parsedUnit.ok) return { ok: false, error: parsedUnit.error };
  if (priceProvided && priceCents === null) {
    return { ok: false, error: `Valid non-negative ${priceWording(parsedUnit.unit)} is required.` };
  }
  if (req.file && !hasValidImageMagic(req.file.buffer)) {
    return { ok: false, error: IMAGE_TYPE_REFUSAL };
  }
  const materialsResult = parseMaterialsInput(b.materials, parsedUnit.unit);
  if (!materialsResult.ok) return materialsResult;

  // Like Material Types, the whole list is submitted on every save, so removing a Component is
  // a save that omits it rather than a separate call.
  const componentsResult = parseComponentIdsInput(b.components);
  if (!componentsResult.ok) return componentsResult;

  // Colors are submitted whole as well, and the switch decides whether the list is read at
  // all: a Product offering every Color is offered the whole catalog, however it was curated
  // before the switch was turned on.
  const colorsResult = parseColorIdsInput(b.colors);
  if (!colorsResult.ok) return colorsResult;

  // #5: a Product with no Material Types is a Preview, and Preview is an explicit choice —
  // a client that submits no material types must say so, or the save is refused.
  if (materialsResult.materials.length === 0 && !saveAsPreview) {
    return {
      ok: false,
      error: 'Add at least one material type, or confirm saving as a Preview (saveAsPreview: true).',
    };
  }

  return {
    ok: true,
    value: {
      name,
      unit: parsedUnit.unit,
      materialType,
      priceCents,
      removeImage,
      materials: materialsResult.materials,
      isComponent: parseComponentFlag(b.is_component),
      componentIds: componentsResult.ids,
      allColors: parseAllColorsFlag(b.all_colors),
      colorIds: colorsResult.ids,
      saveAsPreview,
      imageValid: true,
    },
  };
}


/** A refused declaration, whose message is meant for the user; thrown to roll the save back. */
class DeclarationRefused extends Error {}

/**
 * The Colors catalog as the Colors tab and its PDF are served: every row, each carrying how
 * many Products offer it — the one figure neither the row nor the Product table can answer
 * on its own.
 */
function getAllColors(): MetalColorCatalogRow[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM metal_colors ORDER BY sort_order ASC, id ASC')
    .all() as MetalColorRow[];
  return attachProductCount(db, rows);
}

function getAllProducts(): MetalProductRow[] {
  return getDb()
    .prepare('SELECT * FROM metal_products ORDER BY sort_order ASC, id ASC')
    .all() as MetalProductRow[];
}

/**
 * Which folder of stored photos is served to whom. A Product's photo is catalog and quote
 * material, so any of the three screens that draw one may read it; a Service's photo belongs to
 * the Services card alone, and a session that cannot open that card cannot read it either.
 */
const IMAGE_FOLDER_PERMISSIONS: Record<string, readonly PermissionKey[]> = {
  products: ['customer_quote', 'issued_quotes_view', 'products_view'],
  quotes: ['customer_quote', 'issued_quotes_view', 'products_view'],
  services: ['services_view'],
};

export function createCatalogRouter(): Router {
  const router = Router();

  // Serve stored product, service & quote snapshot images safely (authenticated)
  router.get(
    '/images/:folder/:filename',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const folder = paramAsString(req.params.folder);
      const filename = paramAsString(req.params.filename);
      // Own property only: a folder named after a property every object carries is no folder
      // this route holds.
      const readers = Object.hasOwn(IMAGE_FOLDER_PERMISSIONS, folder)
        ? IMAGE_FOLDER_PERMISSIONS[folder]
        : undefined;
      if (!readers) {
        res.status(404).end();
        return;
      }
      // Readable by a live session that holds one of the folder's permissions.
      const user = req.authUser;
      if (
        !user ||
        !user.is_active ||
        !readers.some((key) => roleHasPermission(user.role, user.permissions, key))
      ) {
        res.status(403).json({ error: 'You do not have permission to access this resource.' });
        return;
      }
      if (!/^[a-zA-Z0-9._-]+$/.test(filename)) {
        res.status(400).end();
        return;
      }
      const fullPath = resolveSafeImagePath(`${folder}/${filename}`);
      if (!fullPath) {
        res.status(404).end();
        return;
      }
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.sendFile(fullPath);
    }
  );

  // ============================================================================
  // METAL COLORS
  // ============================================================================
  router.get(
    '/colors',
    requireAuth,
    requireAnyPermission('colors_view', 'customer_quote'),
    (_req: Request, res: Response) => {
      res.json(getAllColors());
    }
  );

  router.post('/colors', requireAuth, requirePermission('colors_manage'), (req: Request, res: Response) => {
    const parsed = parseColorInput(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const { name, hex } = parsed.value;

    const db = getDb();
    const now = new Date().toISOString();
    const maxSort = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM metal_colors').get() as {
      m: number;
    };
    // A Color carries no price, so the column it used to fill is written as
    // zero — the constraint on it stays, and no request can put a price back (ADR-0007).
    const info = db
      .prepare(
        'INSERT INTO metal_colors (name, hex_code, price_per_lf_cents, is_available, sort_order, created_at) VALUES (?, ?, 0, 1, ?, ?)'
      )
      .run(name, hex, maxSort.m + 1, now);
    const created = db.prepare('SELECT * FROM metal_colors WHERE id = ?').get(info.lastInsertRowid) as MetalColorRow;
    // A Color added now is already offered by every Product that offers the whole catalog, so
    // its usage is read back rather than assumed to be none.
    res.status(201).json(attachProductCount(db, [created])[0]);
  });

  router.put('/colors/:id', requireAuth, requirePermission('colors_manage'), (req: Request, res: Response) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid color ID.' });
      return;
    }
    const parsed = parseColorInput(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const { name, hex } = parsed.value;

    const db = getDb();
    const existing = db.prepare('SELECT * FROM metal_colors WHERE id = ?').get(id);
    if (!existing) {
      res.status(404).json({ error: 'Color not found.' });
      return;
    }

    // An edit writes the name and HEX and leaves the price column at zero (ADR-0007).
    db.prepare('UPDATE metal_colors SET name = ?, hex_code = ?, price_per_lf_cents = 0 WHERE id = ?').run(
      name,
      hex,
      id
    );
    // The saved row goes back whole, with the usage figure the table prints beside it.
    const updated = db.prepare('SELECT * FROM metal_colors WHERE id = ?').get(id) as MetalColorRow;
    res.json(attachProductCount(db, [updated])[0]);
  });

  router.patch(
    '/colors/:id/availability',
    requireAuth,
    requirePermission('colors_manage'),
    makeAvailabilityHandler('metal_colors', 'Color')
  );

  router.patch(
    '/colors/reorder',
    requireAuth,
    requirePermission('catalog_reorder'),
    makeReorderHandler('metal_colors')
  );

  router.delete('/colors/:id', requireAuth, requirePermission('colors_manage'), (req: Request, res: Response) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid color ID.' });
      return;
    }
    const db = getDb();
    const info = db.prepare('DELETE FROM metal_colors WHERE id = ?').run(id);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Color not found.' });
      return;
    }
    res.json({ deleted: true });
  });

  router.get(
    '/colors/export/pdf',
    requireAuth,
    requirePermission('colors_view', 'exports'),
    (_req: Request, res: Response) => {
      void sendExport(res, 'application/pdf', 'AdelCo-Colors.pdf', async () =>
        buildColorsPdf(getAllColors())
      );
    }
  );

  // ============================================================================
  // METAL PRODUCTS
  // ============================================================================
  router.get(
    '/products',
    requireAuth,
    requireAnyPermission('products_view', 'customer_quote'),
    (_req: Request, res: Response) => {
      // One payload answers both: what each Product declares, and which Products may be chosen
      // as a Component when editing another (ids the client resolves against this same list).
      const db = getDb();
      res.json(attachColors(db, attachComponents(db, attachMaterials(db, getAllProducts()))));
    }
  );

  router.post(
    '/products',
    requireAuth,
    requirePermission('products_manage'),
    photoField,
    async (req: Request, res: Response) => {
      // The photo is written before the row that names it, so a save either holds a row with a
      // file or holds neither: a save that fails below removes what it had already written. The
      // name is declared outside the `try` so the catch can see it.
      let nextImagePath: string | null = null;
      try {
        const parsed = parseProductInput(req);
        if (!parsed.ok) {
          res.status(400).json({ error: parsed.error });
          return;
        }
        const { name, unit, materialType, priceCents, materials, isComponent, componentIds, allColors, colorIds } =
          parsed.value;

        const db = getDb();
        // A refused declaration must not leave a Product behind, so the check runs before the
        // insert: nothing is written when it fails.
        const declaration = checkComponentDeclaration(db, null, componentIds, {
          name,
          isComponent,
        });
        if (!declaration.ok) {
          res.status(400).json({ error: declaration.error });
          return;
        }

        if (req.file) {
          const stored = await storePhoto(req.file, PRODUCT_IMAGES_DIR);
          if (!stored.ok) {
            res.status(400).json({ error: stored.error });
            return;
          }
          nextImagePath = stored.imagePath;
        }

        // One transaction: the row, its Material Types and its declaration appear together or
        // not at all.
        const productId = db.transaction(() => {
          const now = new Date().toISOString();
          const maxSort = db
            .prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM metal_products')
            .get() as { m: number };
          const info = db
            .prepare(
              'INSERT INTO metal_products (name, image_path, unit, material_type, price_per_lf_cents, is_available, is_component, all_colors, sort_order, created_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)'
            )
            .run(
              name,
              nextImagePath,
              unit,
              materialTypeColumnValue(materials, materialType),
              // The legacy column is still NOT NULL: a new product records 0 it never quotes from.
              priceCents ?? 0,
              isComponent ? 1 : 0,
              allColors ? 1 : 0,
              maxSort.m + 1,
              now
            );
          const id = Number(info.lastInsertRowid);
          replaceProductMaterials(db, id, materials);
          const written = replaceProductComponents(db, id, componentIds);
          if (!written.ok) throw new DeclarationRefused(written.error);
          const colorsWritten = replaceProductColors(db, id, colorIds);
          if (!colorsWritten.ok) throw new DeclarationRefused(colorsWritten.error);
          return id;
        })();

        const created = db.prepare('SELECT * FROM metal_products WHERE id = ?').get(productId) as MetalProductRow;
        res.status(201).json(attachColors(db, attachComponents(db, attachMaterials(db, [created])))[0]);
      } catch (err) {
        // The photo this save had already written belongs to nothing now.
        removeImageFileIfUnused(nextImagePath);
        if (err instanceof DeclarationRefused) {
          res.status(400).json({ error: err.message });
          return;
        }
        // Log the real error server-side; never leak internal details (paths, stack) to the client.
        console.error('Failed to create product:', err);
        res.status(400).json({ error: 'Failed to create product. Please check the uploaded image and try again.' });
      }
    }
  );

  router.put(
    '/products/:id',
    requireAuth,
    requirePermission('products_manage'),
    photoField,
    async (req: Request, res: Response) => {
      // As on a create, the photo is written before the row that names it: the file this save
      // writes is named outside the `try`, so the catch that answers a failure can take it with
      // the row that was never written. `newImagePath` is that file; `nextImagePath` below is what
      // the row is to name, which is the Product's own photo until this save replaces it.
      let newImagePath: string | null = null;
      try {
        const id = parsePositiveInt(req.params.id);
        if (!id) {
          res.status(400).json({ error: 'Invalid product ID.' });
          return;
        }
        const parsed = parseProductInput(req);
        if (!parsed.ok) {
          res.status(400).json({ error: parsed.error });
          return;
        }
        const { name, unit, materialType, priceCents, removeImage, materials, isComponent, componentIds, allColors, colorIds } =
          parsed.value;

        const db = getDb();
        const existing = db.prepare('SELECT * FROM metal_products WHERE id = ?').get(id) as
          | MetalProductRow
          | undefined;
        if (!existing) {
          res.status(404).json({ error: 'Product not found.' });
          return;
        }

        // Unset fields keep what is recorded; the whole declaration is checked before anything
        // is written, so a refused cycle leaves the Product exactly as it was.
        const nextIsComponent = isComponent ? 1 : 0;

        let nextImagePath = existing.image_path;
        if (req.file) {
          const stored = await storePhoto(req.file, PRODUCT_IMAGES_DIR);
          if (!stored.ok) {
            // The same refusal as on a create — the kinds that would have been read — and the
            // Product keeps the photo it already carried.
            res.status(400).json({ error: stored.error });
            return;
          }
          nextImagePath = stored.imagePath;
          newImagePath = stored.imagePath;
        } else if (removeImage) {
          nextImagePath = null;
        }

        // One transaction: the flag, the withdrawal it causes, the row, its Material Types and
        // its declaration stand or fall together — a refused declaration writes nothing at all.
        const removedDeclarations = db.transaction(() => {
          // Clearing the flag withdraws this Product from every declaration naming it, exactly
          // as deleting it would, and that act is what the rule then walks: a cycle the same
          // save removes was never a cycle (ADR-0005).
          const withdrawn =
            existing.is_component === 1 && nextIsComponent === 0 ? withdrawComponent(db, id) : 0;

          const declaration = checkComponentDeclaration(db, id, componentIds, {
            name,
            isComponent: nextIsComponent === 1,
          });
          if (!declaration.ok) throw new DeclarationRefused(declaration.error);

          // The legacy product-level price is only touched when this save supplies one, so an
          // edit can never erase a price recorded before Material Types existed.
          if (priceCents === null) {
            db.prepare(
              'UPDATE metal_products SET name = ?, image_path = ?, unit = ?, material_type = ?, is_component = ?, all_colors = ? WHERE id = ?'
            ).run(
              name,
              nextImagePath,
              unit,
              materialTypeColumnValue(materials, materialType),
              nextIsComponent,
              allColors ? 1 : 0,
              id
            );
          } else {
            db.prepare(
              'UPDATE metal_products SET name = ?, image_path = ?, unit = ?, material_type = ?, is_component = ?, all_colors = ?, price_per_lf_cents = ? WHERE id = ?'
            ).run(
              name,
              nextImagePath,
              unit,
              materialTypeColumnValue(materials, materialType),
              nextIsComponent,
              allColors ? 1 : 0,
              priceCents,
              id
            );
          }
          replaceProductMaterials(db, id, materials);
          const written = replaceProductComponents(db, id, componentIds);
          if (!written.ok) throw new DeclarationRefused(written.error);
          const colorsWritten = replaceProductColors(db, id, colorIds);
          if (!colorsWritten.ok) throw new DeclarationRefused(colorsWritten.error);
          return withdrawn;
        })();

        if ((req.file || removeImage) && existing.image_path && existing.image_path !== nextImagePath) {
          removeImageFileIfUnused(existing.image_path);
        }

        const updated = db.prepare('SELECT * FROM metal_products WHERE id = ?').get(id) as MetalProductRow;
        res.json({
          ...attachColors(db, attachComponents(db, attachMaterials(db, [updated])))[0],
          removed_declarations: removedDeclarations,
        });
      } catch (err) {
        // The photo this save had already written belongs to nothing now — and the guard in
        // `removeImageFileIfUnused` keeps it where a row still names it, so a throw that lands
        // after the commit cannot take a committed photo with it.
        removeImageFileIfUnused(newImagePath);
        if (err instanceof DeclarationRefused) {
          res.status(400).json({ error: err.message });
          return;
        }
        console.error('Failed to update product:', err);
        res.status(400).json({ error: 'Failed to update product. Please check the uploaded image and try again.' });
      }
    }
  );

  router.patch(
    '/products/:id/availability',
    requireAuth,
    requirePermission('products_manage'),
    makeAvailabilityHandler('metal_products', 'Product')
  );

  router.patch(
    '/products/reorder',
    requireAuth,
    requirePermission('catalog_reorder'),
    makeReorderHandler('metal_products')
  );

  router.delete('/products/:id', requireAuth, requirePermission('products_manage'), (req: Request, res: Response) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid product ID.' });
      return;
    }
    const db = getDb();
    const existing = db.prepare('SELECT * FROM metal_products WHERE id = ?').get(id) as
      | MetalProductRow
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    // The declarations naming this Product leave with it; the caller is told how many (ADR-0005).
    // The database work is one transaction: a failure partway through leaves the Product and
    // its declarations exactly as they were. The photo cleanup runs after the commit, best-effort
    // — a file that cannot be removed is housekeeping, not a reason to undo a delete.
    const removedDeclarations = db.transaction(() => {
      const withdrawn = withdrawComponent(db, id);
      db.prepare('DELETE FROM metal_products WHERE id = ?').run(id);
      return withdrawn;
    })();
    removeImageFileIfUnused(existing.image_path);
    res.json({ deleted: true, removed_declarations: removedDeclarations });
  });

  router.get(
    '/products/export/pdf',
    requireAuth,
    requirePermission('products_view', 'exports'),
    (_req: Request, res: Response) => {
      void sendExport(res, 'application/pdf', 'AdelCo-Products.pdf', async () =>
        buildProductsPdf(attachMaterials(getDb(), getAllProducts()))
      );
    }
  );

  return router;
}
