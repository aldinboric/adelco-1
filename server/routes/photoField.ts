// The photo field every catalog card takes: one upload, read into memory, and the one set of
// sentences its refusals are answered in — multer turning a file away, or the decoder finding
// there is no image under the header. The picture rules and their words live in catalogImage.ts;
// this keeps the transport that carries them, once, for both routers, so a refusal reads the same
// on a Product as on a Service.

import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import {
  ALLOWED_IMAGE_MIMES,
  DisallowedImageType,
  IMAGE_FIELD_REFUSAL,
  IMAGE_TOO_LARGE_REFUSAL,
  MAX_IMAGE_BYTES,
  processCatalogImage,
  UnreadableImage,
} from '../catalogImage.ts';

// A declared mimetype is the client's word and the weight is the server's limit; the bytes are
// settled in the decoder, on the row's own save.
const uploadPhoto = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_IMAGE_MIMES.has(file.mimetype)) cb(null, true);
    else cb(new DisallowedImageType());
  },
});

/**
 * The photo field, read into memory as `req.file`. A file multer itself turns away — too heavy,
 * or not one image — is answered here in the sentence that names the fault, so a refusal reads
 * like every other refusal on the card rather than as a failed upload the seller cannot act on.
 */
export function photoField(req: Request, res: Response, next: NextFunction): void {
  uploadPhoto.single('image')(req, res, (err?: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError) {
      res.status(400).json({
        error: err.code === 'LIMIT_FILE_SIZE' ? IMAGE_TOO_LARGE_REFUSAL : IMAGE_FIELD_REFUSAL,
      });
      return;
    }
    if (err instanceof DisallowedImageType) {
      res.status(400).json({ error: err.message });
      return;
    }
    next(err);
  });
}

/** The photo a save carries, stored — or the sentence its save is refused in. */
export type StoredPhoto = { ok: true; imagePath: string } | { ok: false; error: string };

/**
 * Writes the photo a save carries as the thumbnail the card draws, named by the folder it lands
 * in. A file the decoder refuses — a PNG header over bytes no decoder can read — comes back as
 * the sentence the save is refused in, and nothing reaches the disk.
 */
export async function storePhoto(
  file: Express.Multer.File,
  dir: string
): Promise<StoredPhoto> {
  try {
    return { ok: true, imagePath: await processCatalogImage(file.buffer, dir) };
  } catch (err) {
    if (err instanceof UnreadableImage) return { ok: false, error: err.message };
    throw err;
  }
}
