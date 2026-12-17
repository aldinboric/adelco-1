// The Services catalog's routes: a router of its own, mounted beside the catalog router under
// the same session and permission gates (ADR-0018). It offers what the products router offers
// for products — read, save, hide, reorder and delete — and never reads a Product to answer.

import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import multer from 'multer';
import { requireAnyPermission, requireAuth, requirePermission } from '../auth.ts';
import {
  ALLOWED_IMAGE_MIMES,
  hasValidImageMagic,
  IMAGE_TOO_LARGE_REFUSAL,
  IMAGE_TYPE_REFUSAL,
  MAX_IMAGE_BYTES,
  processCatalogImage,
  UnreadableImage,
} from '../catalogImage.ts';
import {
  getDb,
  removeImageFileIfUnused,
  type ServiceRow,
  SERVICE_IMAGES_DIR,
} from '../db.ts';
import { buildServicesPdf, sendExport } from '../exports.ts';
import {
  attachCharges,
  getAllServices,
  parseServiceInput,
  readService,
  replaceServiceCharges,
} from '../services.ts';
import { parsePositiveInt } from '../validation.ts';
import { makeAvailabilityHandler, makeReorderHandler } from './catalogRowHandlers.ts';

// The panel submits a Service as multipart form data, as the product panel does, so a photo can
// join the row: the same kinds, the same weight and the same thumbnail the products card keeps.
const uploadServiceImage = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_IMAGE_MIMES.has(file.mimetype)) cb(null, true);
    else cb(new Error(IMAGE_TYPE_REFUSAL));
  },
});

/**
 * The photo field, read into memory. A file multer itself turns away — too heavy, or not one
 * image — is answered in the sentence that names the fault, so a refusal reads like every other
 * refusal on the card rather than as a failed upload the seller cannot act on.
 */
function servicePhoto(req: Request, res: Response, next: NextFunction): void {
  uploadServiceImage.single('image')(req, res, (err?: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError) {
      res.status(400).json({
        error:
          err.code === 'LIMIT_FILE_SIZE'
            ? IMAGE_TOO_LARGE_REFUSAL
            : 'Attach one image file: a PNG, JPEG, WebP or GIF.',
      });
      return;
    }
    // The type filter's own sentence, written above in the words the seller is refused in.
    if (err instanceof Error && err.message === IMAGE_TYPE_REFUSAL) {
      res.status(400).json({ error: IMAGE_TYPE_REFUSAL });
      return;
    }
    next(err);
  });
}

function idOrRefuse(req: Request, res: Response, label: string): number | null {
  const id = parsePositiveInt(req.params.id);
  if (!id) {
    res.status(400).json({ error: `Invalid ${label} ID.` });
    return null;
  }
  return id;
}

/**
 * Writes the row a save holds, and answers with it whole — its Charges included, and the photo
 * the card draws beside it.
 */
async function saveService(
  req: Request,
  res: Response,
  serviceId: number | null
): Promise<void> {
  const parsed = parseServiceInput(req.body ?? {});
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  // A file that is not an image is refused by the kind it is, before anything reaches the disk.
  if (req.file && !hasValidImageMagic(req.file.buffer)) {
    res.status(400).json({ error: IMAGE_TYPE_REFUSAL });
    return;
  }
  const { name, type, unit, priceCents, charges } = parsed.value;
  const removeImage = req.body?.remove_image === 'true' || req.body?.remove_image === true;

  const db = getDb();
  const existing = serviceId
    ? (db.prepare('SELECT * FROM services WHERE id = ?').get(serviceId) as ServiceRow | undefined)
    : undefined;
  if (serviceId && !existing) {
    res.status(404).json({ error: 'Service not found.' });
    return;
  }

  // The photo is written before the row that names it, so a save either holds a row with a file
  // or holds neither: a save that fails below removes what it had already written.
  let newImagePath: string | null = null;
  if (req.file) {
    try {
      newImagePath = await processCatalogImage(req.file.buffer, SERVICE_IMAGES_DIR);
    } catch (err) {
      // A header that says PNG and bytes no decoder can read is refused by the kinds that would
      // have been read, and nothing reaches the disk.
      if (err instanceof UnreadableImage) {
        res.status(400).json({ error: err.message });
        return;
      }
      throw err;
    }
  }
  const nextImagePath = newImagePath ?? (removeImage ? null : (existing?.image_path ?? null));

  let id: number;
  try {
    id = db.transaction(() => {
      if (existing) {
        // An edit writes what the panel states and leaves the row's place and its stock state as
        // they were: hiding a Service is its own switch, and its order is the seller's drag.
        db.prepare(
          'UPDATE services SET name = ?, image_path = ?, type = ?, unit = ?, price_cents = ? WHERE id = ?'
        ).run(name, nextImagePath, type, unit, priceCents, serviceId);
        // The schedule is written as one schedule: what the panel states replaces what it held.
        replaceServiceCharges(db, existing.id, charges);
        return existing.id;
      }
      const now = new Date().toISOString();
      const maxSort = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM services').get() as {
        m: number;
      };
      const info = db
        .prepare(
          'INSERT INTO services (name, image_path, type, unit, price_cents, is_available, sort_order, created_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)'
        )
        .run(name, nextImagePath, type, unit, priceCents, maxSort.m + 1, now);
      const createdId = Number(info.lastInsertRowid);
      replaceServiceCharges(db, createdId, charges);
      return createdId;
    })();
  } catch (err) {
    // The photo this save had already written belongs to nothing now.
    if (newImagePath) removeImageFileIfUnused(newImagePath);
    throw err;
  }

  // A photo this save replaced or removed leaves no file behind.
  if (existing?.image_path && existing.image_path !== nextImagePath) {
    removeImageFileIfUnused(existing.image_path);
  }

  const written = readService(db, id);
  if (!written) {
    res.status(404).json({ error: 'Service not found.' });
    return;
  }
  res.status(existing ? 200 : 201).json(written);
}

export function createServicesRouter(): Router {
  const router = Router();

  // The list the Services card and the quote's Service picker both read, so a seller who may
  // quote may see the work they are quoting: the same pair of permissions the products list
  // answers to (`GET /products`), since a quote is built from both catalogs and never from one.
  router.get(
    '/services',
    requireAuth,
    requireAnyPermission('services_view', 'customer_quote'),
    (_req, res: Response) => {
      const db = getDb();
      res.json(attachCharges(db, getAllServices(db)));
    }
  );

  // The catalog as a sheet: what the card shows, printed. It is gated on `exports` beside
  // `services_view`, as the products sheet is — seeing the card and taking it away are two
  // permissions, and a reader holding only the first is not handed the document.
  router.get(
    '/services/export/pdf',
    requireAuth,
    requirePermission('services_view', 'exports'),
    (_req: Request, res: Response) => {
      const db = getDb();
      void sendExport(res, 'application/pdf', 'AdelCo-Services.pdf', async () =>
        buildServicesPdf(attachCharges(db, getAllServices(db)))
      );
    }
  );

  router.post(
    '/services',
    requireAuth,
    requirePermission('services_manage'),
    servicePhoto,
    async (req: Request, res: Response) => {
      try {
        await saveService(req, res, null);
      } catch (err) {
        // Log the real error server-side; never leak internal details (paths, stack) to the client.
        console.error('Failed to create service:', err);
        res.status(400).json({ error: 'Failed to save service. Please try again.' });
      }
    }
  );

  router.put(
    '/services/:id',
    requireAuth,
    requirePermission('services_manage'),
    servicePhoto,
    async (req: Request, res: Response) => {
      const id = idOrRefuse(req, res, 'service');
      if (!id) return;
      try {
        await saveService(req, res, id);
      } catch (err) {
        console.error('Failed to update service:', err);
        res.status(400).json({ error: 'Failed to save service. Please try again.' });
      }
    }
  );

  router.patch(
    '/services/:id/availability',
    requireAuth,
    requirePermission('services_manage'),
    makeAvailabilityHandler('services', 'Service')
  );

  router.patch(
    '/services/reorder',
    requireAuth,
    requirePermission('catalog_reorder'),
    makeReorderHandler('services')
  );

  router.delete(
    '/services/:id',
    requireAuth,
    requirePermission('services_manage'),
    (req: Request, res: Response) => {
      const id = idOrRefuse(req, res, 'service');
      if (!id) return;
      const db = getDb();
      const existing = db.prepare('SELECT * FROM services WHERE id = ?').get(id) as
        | ServiceRow
        | undefined;
      // A Service declares nothing and nothing declares it, so deleting one leaves no
      // declaration to withdraw and no dependent to warn about.
      const info = db.prepare('DELETE FROM services WHERE id = ?').run(id);
      if (info.changes === 0) {
        res.status(404).json({ error: 'Service not found.' });
        return;
      }
      // The photo left the catalog with the row it named.
      removeImageFileIfUnused(existing?.image_path);
      res.json({ deleted: true });
    }
  );

  return router;
}
