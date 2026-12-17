// The rules a catalog photo obeys, once, for every card that takes one: what may be uploaded,
// what the stored file is, and the sentences a refusal is written in. The routers keep the
// transport (multipart fields, statuses) and this keeps the picture.

import path from 'path';
import sharp from 'sharp';
import { ensureDataDirs } from './db.ts';

/**
 * Whitelist of allowed upload types. The declared mimetype is client-controlled, so the actual
 * magic bytes are verified again in `hasValidImageMagic()` before anything is written.
 */
export const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

/** The most a single photo may weigh; the panel and the router both state it. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/** What a file that is not an image is refused with — naming the kinds that are. */
export const IMAGE_TYPE_REFUSAL = 'Only valid PNG, JPEG, WebP or GIF images are allowed.';

/** What a file too large to store is refused with, in the size it may be. */
export const IMAGE_TOO_LARGE_REFUSAL = `The image is too large: a photo must be ${
  MAX_IMAGE_BYTES / (1024 * 1024)
} MB or smaller.`;

/** What a multipart upload that is not one photo in one field is refused with — the fallback for
 * every way multer refuses the field's shape, a second file among them. */
export const IMAGE_FIELD_REFUSAL = 'Attach one image file: a PNG, JPEG, WebP or GIF.';

/**
 * A file whose declared mimetype is not one of the kinds a photo may be. It is raised in the
 * sentence the seller is refused in, so the field answers it as it answers every other refusal.
 */
export class DisallowedImageType extends Error {
  constructor() {
    super(IMAGE_TYPE_REFUSAL);
    this.name = 'DisallowedImageType';
  }
}

/**
 * A file the upload accepted by its header and the decoder then refused: an image only as far
 * as its first twelve bytes go. It is raised in the sentence the seller is refused in, so the
 * panel can show it as it shows every other refusal.
 */
export class UnreadableImage extends Error {
  constructor() {
    super(IMAGE_TYPE_REFUSAL);
    this.name = 'UnreadableImage';
  }
}

// Verifies actual file content (magic bytes), not just the client-supplied mimetype.
export function hasValidImageMagic(buffer: Buffer): boolean {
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

/**
 * The thumbnail one upload leaves behind: square, on the paper colour every tile is drawn on,
 * and named by the folder it lands in — so the path stored on the row is the path the image is
 * served from, and the process's own camera roll never reaches a table or a sheet.
 *
 * The bytes are decoded here, which is the only place the file's claim to be an image is
 * settled: a buffer sharp cannot read leaves no file and raises {@link UnreadableImage}.
 */
export async function processCatalogImage(buffer: Buffer, dir: string): Promise<string> {
  ensureDataDirs();
  const folder = path.basename(dir);
  const filename = `${folder}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`;
  try {
    await sharp(buffer, { limitInputPixels: 4096 * 4096 })
      .rotate()
      .resize(128, 128, {
        fit: 'contain',
        background: { r: 247, g: 247, b: 247, alpha: 1 },
      })
      .png({ compressionLevel: 9 })
      .toFile(path.join(dir, filename));
  } catch {
    throw new UnreadableImage();
  }
  return `${folder}/${filename}`;
}
