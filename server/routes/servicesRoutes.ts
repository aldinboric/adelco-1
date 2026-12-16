// The Services catalog's routes: a router of its own, mounted beside the catalog router under
// the same session and permission gates (ADR-0018). It offers what the products router offers
// for products — read, save, hide, reorder and delete — and never reads a Product to answer.

import { type Request, type Response, Router } from 'express';
import multer from 'multer';
import { requireAuth, requirePermission } from '../auth.ts';
import { getDb, type ServiceRow } from '../db.ts';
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
// join the row in a later release. The bytes are not stored yet: a Service photo is refused in
// words rather than silently dropped.
const uploadServiceImage = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
});

const SERVICE_PHOTO_NOT_YET =
  'A service photo cannot be saved yet. Remove the image and save the service again.';

function idOrRefuse(req: Request, res: Response, label: string): number | null {
  const id = parsePositiveInt(req.params.id);
  if (!id) {
    res.status(400).json({ error: `Invalid ${label} ID.` });
    return null;
  }
  return id;
}

/** Writes the row a save holds, and answers with it whole — its Charges included. */
function saveService(req: Request, res: Response, serviceId: number | null): void {
  if (req.file) {
    res.status(400).json({ error: SERVICE_PHOTO_NOT_YET });
    return;
  }
  const parsed = parseServiceInput(req.body ?? {});
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const { name, type, unit, priceCents, charges } = parsed.value;

  const db = getDb();
  const existing = serviceId
    ? (db.prepare('SELECT * FROM services WHERE id = ?').get(serviceId) as ServiceRow | undefined)
    : undefined;
  if (serviceId && !existing) {
    res.status(404).json({ error: 'Service not found.' });
    return;
  }

  const id = db.transaction(() => {
    if (existing) {
      // An edit writes what the panel states and leaves the row's place and its stock state as
      // they were: hiding a Service is its own switch, and its order is the seller's drag.
      db.prepare('UPDATE services SET name = ?, type = ?, unit = ?, price_cents = ? WHERE id = ?').run(
        name,
        type,
        unit,
        priceCents,
        serviceId
      );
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
        'INSERT INTO services (name, image_path, type, unit, price_cents, is_available, sort_order, created_at) VALUES (?, NULL, ?, ?, ?, 1, ?, ?)'
      )
      .run(name, type, unit, priceCents, maxSort.m + 1, now);
    const createdId = Number(info.lastInsertRowid);
    replaceServiceCharges(db, createdId, charges);
    return createdId;
  })();

  const written = readService(db, id);
  if (!written) {
    res.status(404).json({ error: 'Service not found.' });
    return;
  }
  res.status(existing ? 200 : 201).json(written);
}

export function createServicesRouter(): Router {
  const router = Router();

  router.get('/services', requireAuth, requirePermission('services_view'), (_req, res: Response) => {
    const db = getDb();
    res.json(attachCharges(db, getAllServices(db)));
  });

  router.post(
    '/services',
    requireAuth,
    requirePermission('services_manage'),
    uploadServiceImage.single('image'),
    (req: Request, res: Response) => {
      try {
        saveService(req, res, null);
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
    uploadServiceImage.single('image'),
    (req: Request, res: Response) => {
      const id = idOrRefuse(req, res, 'service');
      if (!id) return;
      try {
        saveService(req, res, id);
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
      // A Service declares nothing and nothing declares it, so deleting one leaves no
      // declaration to withdraw and no dependent to warn about.
      const info = db.prepare('DELETE FROM services WHERE id = ?').run(id);
      if (info.changes === 0) {
        res.status(404).json({ error: 'Service not found.' });
        return;
      }
      res.json({ deleted: true });
    }
  );

  return router;
}
