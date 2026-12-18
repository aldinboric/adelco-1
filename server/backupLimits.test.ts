// The arithmetic a backup archive's caps are set by: how many entries the upload cap can carry,
// and the entry cap above it.
//
// The invariant is that a backup the app writes is a backup the app can restore, and the number it
// turned on was the entry cap: restore refused an archive of more than 1 000 entries while the
// export wrote one entry per quote photo. The cap is only sound as long as it sits above what the
// upload cap can carry, so this test states that relationship — a cap checked against a number
// nobody compares is the bug again, one wall further out.

import { describe, expect, it } from 'vitest';
import { BACKUP_LIMITS } from './backupLimits.ts';

/**
 * The leanest photograph this catalog holds, in the archive: 4.1 KB.
 *
 * It is a measurement, not a rule the encoder enforces. Every photo the catalog stores is written
 * as a 128×128 PNG (`server/catalogImage.ts`) and a PNG goes into the zip at the size the store
 * wrote it, so the number is sharp's output for a photograph — the photos in a real catalog measure
 * 4.1–17.5 KB. Sharp can go lower for a synthetic image: a square of one flat colour stores at
 * some 300 bytes, and a catalog made only of those would reach the entry cap inside the upload cap.
 * That is the wall `BACKUP_LIMITS.maxEntries` does not remove, which 023 moves by storing one file
 * per distinct photo rather than one per quote line.
 */
const LEANEST_STORED_PHOTO_BYTES = 4 * 1024;

describe('the caps a backup archive is read under', () => {
  it('sets the entry cap above what the upload cap can carry', () => {
    const photosTheUploadCapCanCarry = BACKUP_LIMITS.maxUploadBytes / LEANEST_STORED_PHOTO_BYTES;

    expect(BACKUP_LIMITS.maxEntries).toBeGreaterThan(photosTheUploadCapCanCarry);
  });

  // The entry cap is not there to catch the app's own archive — it is there to refuse an archive
  // that names a great many files at almost no cost to itself, which is what a bomb is. It still
  // does that job inside the upload cap: the format charges a header for every entry, so an archive
  // of empty ones reaches this count at well under a megabyte, and a bomb cannot walk past the
  // count into a million tiny writes.
  it('still refuses a bomb well inside the upload cap', () => {
    // What the zip format itself charges per entry, before any content: a local file header and a
    // central directory record, each without its name.
    const zipEntryOverheadBytes = 30 + 46;

    const bytesAnArchiveOfTheCapWouldWeigh =
      BACKUP_LIMITS.maxEntries * zipEntryOverheadBytes;

    expect(bytesAnArchiveOfTheCapWouldWeigh).toBeLessThan(BACKUP_LIMITS.maxUploadBytes);
  });
});
