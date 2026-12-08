import { type Request, type Response, Router } from 'express';
import multer from 'multer';
import path from 'path';
import sharp from 'sharp';
import { requireAnyPermission, requireAuth, requirePermission } from '../auth.ts';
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
  ensureDataDirs,
  getDb,
  type MetalColorRow,
  type MetalProductRow,
  type ProductMaterialRow,
  type ProductMaterialSizeRow,
  PRODUCT_IMAGES_DIR,
  removeImageFileIfUnused,
  resolveSafeImagePath,
} from '../db.ts';
import { buildColorsPdf, buildProductsPdf } from '../exports.ts';
import {
  addSizeToMaterial,
  materialTypeColumnValue,
  type ParsedMaterialTypeInput,
  parseMaterialsInput,
  parseNewSizeInput,
  replaceProductMaterials,
} from '../materials.ts';
import {
  parseAllColorsFlag,
  parseColorIdsInput,
  replaceProductColors,
} from '../productColors.ts';
import { parseProductUnit, type ProductUnit } from '../../shared/unit.ts';
import {
  normalizeHex,
  paramAsString,
  parseCents,
  parsePositiveInt,
  sendBufferDownload,
} from '../validation.ts';

// Whitelist of allowed upload types. The declared mimetype is client-controlled,
// so the actual magic bytes are verified again in hasValidImageMagic().
const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

const uploadProductImage = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10 MB max per image
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_IMAGE_MIMES.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Only PNG, JPEG, WebP or GIF images are allowed.'));
    }
  },
});

// Verifies actual file content (magic bytes), not just the client-supplied mimetype.
function hasValidImageMagic(buffer: Buffer): boolean {
  if (buffer.length < 12) return false;
  const isPng = buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const head6 = buffer.subarray(0, 6).toString('latin1');
  const isGif = head6 === 'GIF89a' || head6 === 'GIF87a';
  const isWebp =
    buffer.subarray(0, 4).toString('latin1') === 'RIFF' &&
    buffer.subarray(8, 12).toString('latin1') === 'WEBP';
  return isPng || isJpeg || isGif || isWebp;
}

async function processProductImage(buffer: Buffer): Promise<string> {
  ensureDataDirs();
  const filename = `prod-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`;
  const outPath = path.join(PRODUCT_IMAGES_DIR, filename);
  await sharp(buffer, { limitInputPixels: 4096 * 4096 })
    .rotate()
    .resize(128, 128, {
      fit: 'contain',
      background: { r: 247, g: 247, b: 247, alpha: 1 },
    })
    .png({ compressionLevel: 9 })
    .toFile(outPath);
  return `products/${filename}`;
}

function applyReorder(
  table: 'metal_colors' | 'metal_products',
  rawIds: unknown
): { ok: true; order: number[] } | { ok: false; error: string } {
  const ids = Array.isArray(rawIds) ? rawIds : [];
  const parsed = ids.map((v) => parsePositiveInt(v));
  if (parsed.length === 0 || parsed.some((p) => p === null)) {
    return { ok: false, error: 'ids must be a non-empty array of positive integers.' };
  }
  const order = parsed as number[];
  if (new Set(order).size !== order.length) {
    return { ok: false, error: 'ids must not contain duplicates.' };
  }
  const db = getDb();
  const existing = (db.prepare(`SELECT id FROM ${table}`).all() as Array<{ id: number }>).map(
    (r) => r.id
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

// ---------------------------------------------------------------------------
// Shared route-handler factories (colors & products endpoints are structurally
// identical — only the table and labels differ).
// ---------------------------------------------------------------------------

function makeAvailabilityHandler(table: 'metal_colors' | 'metal_products', label: string) {
  return (req: Request, res: Response): void => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: `Invalid ${label.toLowerCase()} ID.` });
      return;
    }
    const isAvailable = req.body?.is_available ? 1 : 0;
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

function makeReorderHandler(table: 'metal_colors' | 'metal_products') {
  return (req: Request, res: Response): void => {
    const result = applyReorder(table, req.body?.ids);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, order: result.order });
  };
}

/** Runs an async export builder and converts failures into a clean 500 JSON. */
async function sendExport(
  res: Response,
  contentType: string,
  filename: string,
  build: () => Promise<Buffer>
): Promise<void> {
  try {
    sendBufferDownload(res, contentType, filename, await build());
  } catch (err) {
    console.error(`Export ${filename} failed:`, err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Export failed. Please try again.' });
    }
  }
}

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
  // A Product says how it is sold; absent sells by the foot, which is every Product the
  // catalog already holds, and a measure the app does not sell in is refused rather than
  // silently recorded as linear feet (ADR-0011). The choice that names no measure — or the
  // null the catalog echoes back — is Fixed Price, which the catalog records as no Unit.
  const parsedUnit = parseProductUnit(b.unit);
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
    return { ok: false, error: 'Valid non-negative price per linear ft is required.' };
  }
  if (req.file && !hasValidImageMagic(req.file.buffer)) {
    return { ok: false, error: 'Only valid PNG, JPEG, WebP or GIF images are allowed.' };
  }
  const materialsResult = parseMaterialsInput(b.materials);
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

function getAllColors(): MetalColorRow[] {
  return getDb()
    .prepare('SELECT * FROM metal_colors ORDER BY sort_order ASC, id ASC')
    .all() as MetalColorRow[];
}

function getAllProducts(): MetalProductRow[] {
  return getDb()
    .prepare('SELECT * FROM metal_products ORDER BY sort_order ASC, id ASC')
    .all() as MetalProductRow[];
}

export function createCatalogRouter(): Router {
  const router = Router();

  // Serve stored product & quote snapshot images safely (authenticated)
  router.get(
    '/images/:folder/:filename',
    requireAuth,
    requireAnyPermission('customer_quote', 'issued_quotes_view', 'products_view'),
    (req: Request, res: Response) => {
      const folder = paramAsString(req.params.folder);
      const filename = paramAsString(req.params.filename);
      if (folder !== 'products' && folder !== 'quotes') {
        res.status(404).end();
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
    const created = db.prepare('SELECT * FROM metal_colors WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json(created);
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
    res.json(db.prepare('SELECT * FROM metal_colors WHERE id = ?').get(id));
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
    uploadProductImage.single('image'),
    async (req: Request, res: Response) => {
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

        const imagePath = req.file ? await processProductImage(req.file.buffer) : null;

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
              imagePath,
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
    uploadProductImage.single('image'),
    async (req: Request, res: Response) => {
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
          nextImagePath = await processProductImage(req.file.buffer);
        } else if (removeImage) {
          nextImagePath = null;
        }

        // One transaction: the flag, the withdrawal it causes, the row, its Material Types and
        // its declaration stand or fall together — a refused declaration writes nothing at all.
        let removedDeclarations: number;
        try {
          removedDeclarations = db.transaction(() => {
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
        } catch (err) {
          if (err instanceof DeclarationRefused) {
            // The image this save had already written belongs to nothing now.
            if (req.file && nextImagePath) removeImageFileIfUnused(nextImagePath);
            res.status(400).json({ error: err.message });
            return;
          }
          throw err;
        }

        if ((req.file || removeImage) && existing.image_path && existing.image_path !== nextImagePath) {
          removeImageFileIfUnused(existing.image_path);
        }

        const updated = db.prepare('SELECT * FROM metal_products WHERE id = ?').get(id) as MetalProductRow;
        res.json({
          ...attachColors(db, attachComponents(db, attachMaterials(db, [updated])))[0],
          removed_declarations: removedDeclarations,
        });
      } catch (err) {
        console.error('Failed to update product:', err);
        res.status(400).json({ error: 'Failed to update product. Please check the uploaded image and try again.' });
      }
    }
  );

  // Add one Size to a Material Type from the catalog editor: validated exactly as the
  // editor validates any other Size (including the duplicate-label refusal), written to the
  // catalog, and returned with the updated Material Type so the editor reflects it at once.
  router.post(
    '/products/:id/materials/:materialId/sizes',
    requireAuth,
    requirePermission('products_manage'),
    (req: Request, res: Response) => {
      const productId = parsePositiveInt(req.params.id);
      const materialId = parsePositiveInt(req.params.materialId);
      if (!productId || !materialId) {
        res.status(400).json({ error: 'Invalid product or material type ID.' });
        return;
      }
      const db = getDb();
      const material = db
        .prepare('SELECT * FROM product_materials WHERE id = ? AND product_id = ?')
        .get(materialId, productId) as ProductMaterialRow | undefined;
      if (!material) {
        res.status(404).json({ error: 'Material type not found.' });
        return;
      }
      const existingSizes = db
        .prepare('SELECT * FROM product_material_sizes WHERE material_id = ? ORDER BY sort_order ASC, id ASC')
        .all(material.id) as ProductMaterialSizeRow[];

      const parsed = parseNewSizeInput(req.body, material.name, existingSizes);
      if (!parsed.ok) {
        res.status(400).json({ error: parsed.error });
        return;
      }

      const result = addSizeToMaterial(db, material, parsed.size);
      res.status(201).json(result);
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
    const removedDeclarations = withdrawComponent(db, id);
    db.prepare('DELETE FROM metal_products WHERE id = ?').run(id);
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
