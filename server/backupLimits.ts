// What a backup archive may weigh, in one place: the cap the upload holds it to, the three the
// restore reads it under, and the sentence each refusal is written in.
//
// The invariant these numbers exist for is that a backup the app writes is a backup the app can
// restore. It used to fail quietly: restore refused an archive of more than 1 000 entries while
// the export wrote one entry per quote photo, so a catalog of some 270 issued quotes downloaded a
// file its own app would not read back — and nothing said so until the day it mattered.
//
// Neither cap answers that on its own, which is why the pair is decided together here rather than
// tuned one at a time. The upload cap counts the bytes that arrive; the entry cap counts the files
// an archive may name; and the two meet only through the size of the thing an entry carries. That
// size is a measurement of the photographs this catalog stores, and `server/backupLimits.test.ts`
// states the arithmetic between the two — so raising either cap alone fails a test instead of
// moving the wall.

export const BACKUP_LIMITS = {
  /**
   * The largest compressed archive a restore accepts. It is also what multer holds in memory while
   * the request is read, so a file over it is refused before a byte of it is unpacked.
   */
  maxUploadBytes: 25 * 1024 * 1024,

  /**
   * The most files one archive may name.
   *
   * An archive the app writes holds one entry per file the catalog stores, one per folder it keeps
   * them in, and one for the database. Every one of those photos is a 128×128 PNG
   * (`server/catalogImage.ts`), and a PNG inside a zip stays the size the store wrote it — so how
   * many of them the upload cap can carry is a division, and the leanest photograph this catalog
   * holds is 4.1 KB: about 6 400 of them, comfortably under this cap. A cap below that line is the
   * bug this number closes, an archive the app wrote and then refused to read.
   *
   * What this is not is a floor of the encoder. A square of one flat colour stores at some 300
   * bytes, so a catalog made entirely of those could name ten thousand entries inside a 3 MB
   * archive. The quote store narrows that: it keeps one file per distinct photo rather than one per
   * quote line (ADR-0025), so the entries follow the catalog and no longer the number of quotes —
   * but a catalog of ten thousand flat squares would still reach a cap this size. Raising it to
   * meet that would cost more than it buys: the count is also what bounds how many files a bomb
   * makes a restore write, and ten thousand files is a bound worth keeping.
   */
  maxEntries: 10_000,

  /**
   * The most one entry may inflate to. Above every photo the catalog can hold, since a stored photo
   * is 128×128 and a few kilobytes, and above the database too — which is what makes this a bomb's
   * limit rather than the app's.
   */
  maxSingleEntryBytes: 50 * 1024 * 1024,

  /**
   * The most the whole archive may inflate to while it is read. Six times what the upload cap can
   * carry, and an archive of real photos weighs in the zip roughly what it weighs on disk, so the
   * app's own file is nowhere near this — while a few kilobytes of deflate that would fill a disk
   * is refused before it is written. Left at six rather than raised with the other caps: what the
   * app writes never reaches it, so raising it would widen a bomb's licence and buy nothing.
   */
  maxTotalUncompressedBytes: 150 * 1024 * 1024,
} as const;

/** What an archive naming more files than the app can read is refused with. */
export const TOO_MANY_ENTRIES_REFUSAL = 'Backup archive contains too many entries.';

/** What an archive carrying one file larger than any entry may be is refused with. */
export const OVERSIZED_ENTRY_REFUSAL = 'Backup archive contains an oversized entry.';

/** What an archive that inflates past the total limit is refused with. */
export const UNCOMPRESSED_TOO_LARGE_REFUSAL = 'Backup archive exceeds maximum uncompressed size limit.';
