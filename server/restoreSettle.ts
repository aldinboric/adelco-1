// What a boot — or a restore that failed — does about a catalog a killed process left half swapped.

import fs from 'fs';
import path from 'path';
import { closeDb, DB_PATH, getDb, IMAGES_DIR, resolveSafeImagePath } from './db.ts';

/**
 * The rule an interrupted restore is settled by.
 *
 * A restore stages the archive's two halves beside the live files and swaps them in with two
 * renames. Nothing about that swap is atomic, so a process killed between the renames leaves the
 * archive's photos live beside the seller's database, or the seller's photos set aside under
 * another name with no `images/` at all: a catalog half of one snapshot and half of another, which
 * is the one state the app must never answer from.
 *
 * The settle **undoes** it. The seller's own halves are the only copies that exist nowhere else —
 * the archive is a file the seller still holds, so the half of it that landed can be thrown away
 * and staged again, while a photo taken after the backup cannot be recovered from anything.
 * Undoing is also the only direction that is always possible: a kill that lands before the
 * archive's photos are staged leaves nothing on disk to finish the restore with. So there is one
 * rule and not two.
 *
 * The marker file is what makes that reading certain. Each of the four names beside the live files
 * says what it holds, but not whether the rename that consumes it happened — a rename whose reply
 * is lost leaves the file moved and the route believing it was not, which is why every step here
 * asks the disk what is there rather than trusting a flag. The restore writes the marker before
 * the first live move and removes it after the last, so its presence is the one fact the settle
 * needs: the live halves may be half of each snapshot, and the seller's halves are still on disk
 * to put back. Its absence means the live halves are one snapshot's own — whatever stands beside
 * them is the other snapshot's copy, spent and cleared away.
 */
export const RESTORE_FILES = {
  /** The archive's database, staged and validated, waiting for its rename. */
  stagedDatabase: `${DB_PATH}.restore-new`,
  /** The archive's photos, staged from the archive's `images/`. */
  stagedPhotos: `${IMAGES_DIR}.restore-new`,
  /** The seller's database, copied before the database swap so it can be put back. */
  setAsideDatabase: `${DB_PATH}.restore-old`,
  /** The seller's photo folder, moved aside by the first of the two photo renames. */
  setAsidePhotos: `${IMAGES_DIR}.restore-old`,
  /** The marker a restore stands while the live halves move; its presence is the whole message. */
  marker: path.join(path.dirname(DB_PATH), 'restore-in-progress'),
} as const;

/** One row whose photo the catalog names and the files do not hold. */
export interface MissingPhoto {
  table: 'metal_products' | 'services' | 'issued_quote_items';
  id: number;
  /** The path the row carries, as the API returns it. */
  photo: string;
}

/** What a settle found beside the live files, and what it did about it. */
export interface RestoreSettlement {
  /** Nothing was left over; the seller's halves were put back; or a landed restore was cleared away. */
  outcome: 'none' | 'undone' | 'cleared';
  /** The rows the settled catalog names a photo for and cannot show, reported rather than left to a 404. */
  missingPhotos: MissingPhoto[];
}

/**
 * The three places the catalog keeps a photo path in — the same three `removeImageFileIfUnused`
 * looks through before it deletes a file. Spelled out here rather than imported from it: that
 * function asks the question a deletion asks, and this one asks what a screen will ask.
 */
const PHOTO_COLUMNS = [
  { table: 'metal_products', column: 'image_path' },
  { table: 'services', column: 'image_path' },
  { table: 'issued_quote_items', column: 'product_image_path' },
] as const;

/**
 * Settles what an interrupted restore left beside the live files, and says what the settled catalog
 * cannot show. The first thing a boot does, before anything reads the catalog; and the first thing
 * a restore does when its own swap failed, for the same reason and by the same rule.
 */
export function settleInterruptedRestore(): RestoreSettlement {
  const interrupted = fs.existsSync(RESTORE_FILES.marker);
  const leftOver = interrupted || leftBehind().length > 0;

  let bothHalvesBack = true;
  if (interrupted) {
    console.log('restore: a restore stopped in the middle of its swap; putting the catalog back.');
    // A handle a caller already holds describes the file about to be replaced.
    closeDb();
    // Both steps are attempted, and each is keyed on what it finds: a database that could not be
    // put back is no reason to leave the seller's photos set aside as well. A step that fails
    // leaves the marker, so a half this settle could not reach is put back by the next one rather
    // than left standing as one snapshot's rows beside another's.
    const databaseBack = attempt('put the database back', putBackDatabase);
    const photosBack = attempt('put the photos back', putBackPhotos);
    bothHalvesBack = databaseBack && photosBack;
  }
  if (leftOver && !interrupted) {
    console.log('restore: clearing away what a restore that had landed left behind.');
  }
  if (leftOver) clearAway(bothHalvesBack);

  return {
    outcome: interrupted ? 'undone' : leftOver ? 'cleared' : 'none',
    // A settled catalog answers from one snapshot — that is the whole point of settling it — so the
    // rows it can no longer show are reported here, on the settle that made it whole, rather than
    // left for a screen to ask for a file and be told 404 with nothing said about it.
    missingPhotos: leftOver ? reportMissingPhotos() : [],
  };
}

/** The restore's names that are still standing beside the live files. */
function leftBehind(): string[] {
  return Object.values(RESTORE_FILES).filter((target) => fs.existsSync(target));
}

/**
 * Puts the seller's database back under the live name, with one rename, so there is never a moment
 * with no database at all. A settle that finds no copy set aside has nothing to undo here: the
 * swap never took the live file, or a rename put it back before the kill.
 */
function putBackDatabase(): void {
  const setAside = RESTORE_FILES.setAsideDatabase;
  if (!fs.existsSync(setAside)) return;
  fs.renameSync(setAside, DB_PATH);
  // The write-ahead files still on disk describe the database that has just been replaced: left
  // beside the seller's file, SQLite would read them as its own and replay another database's
  // pages into it. They hold nothing this copy is missing — the copy was taken from a database
  // that had been checkpointed and closed.
  discard([`${DB_PATH}-wal`, `${DB_PATH}-shm`]);
}

/**
 * Puts the seller's photos back under the live name. The folder standing at `images/` is the
 * archive's — the seller still holds it in the zip — so it is moved back to the staging name and
 * cleared away below, never deleted where it stands: what a settle removes is never the half it is
 * bringing back. A settle that finds no folder set aside has nothing to undo here either: the
 * photos were never moved, so `images/` already holds the seller's own.
 */
function putBackPhotos(): void {
  const setAside = RESTORE_FILES.setAsidePhotos;
  if (!fs.existsSync(setAside)) return;
  if (fs.existsSync(IMAGES_DIR)) {
    // The archive's photos staged by this very restore, when the kill landed between the two photo
    // renames: the name has to be free for the folder that is coming back.
    discard([RESTORE_FILES.stagedPhotos]);
    fs.renameSync(IMAGES_DIR, RESTORE_FILES.stagedPhotos);
  }
  fs.renameSync(setAside, IMAGES_DIR);
}

/**
 * Removes what a settled catalog has no use for. The two staged names are the archive's own copies
 * — the seller's zip holds them — and are spent however the settle went. The two set-aside names
 * are the seller's halves, and are removed only once each is back where it was: a settle that could
 * not put one back leaves it, and the marker beside it, for the next one to try again.
 */
function clearAway(bothHalvesBack: boolean): void {
  discard([RESTORE_FILES.stagedDatabase, RESTORE_FILES.stagedPhotos]);
  if (!bothHalvesBack) return;
  discard([RESTORE_FILES.setAsideDatabase, RESTORE_FILES.setAsidePhotos, RESTORE_FILES.marker]);
}

/**
 * Every photo the catalog names, checked against the files it has. Read from the database the
 * settle has just put back, which is why it runs after the halves and not before.
 */
function reportMissingPhotos(): MissingPhoto[] {
  const db = getDb();
  const missing: MissingPhoto[] = [];
  for (const { table, column } of PHOTO_COLUMNS) {
    const rows = db
      .prepare(`SELECT id, ${column} AS photo FROM ${table} WHERE ${column} IS NOT NULL`)
      .all() as Array<{ id: number; photo: string }>;
    for (const row of rows) {
      if (!resolveSafeImagePath(row.photo)) missing.push({ table, id: row.id, photo: row.photo });
    }
  }
  if (missing.length > 0) {
    console.warn(
      `catalog: ${missing.length} photo(s) the catalog names cannot be shown — ` +
        missing.map((row) => `${row.table} #${row.id} (${row.photo})`).join(', ')
    );
  }
  return missing;
}

/**
 * Runs one step of the settle and says so in the log when the disk refuses it. A step that fails
 * leaves the marker where it is: the next settle reads the same state and tries again, which is
 * what makes a settle that cannot finish non-destructive rather than half-done.
 */
function attempt(what: string, step: () => void): boolean {
  try {
    step();
    return true;
  } catch (err) {
    console.error(`restore: could not ${what}`, err);
    return false;
  }
}

/**
 * Removes files and folders a restore is finished with, best-effort, and says nothing when it
 * cannot: every caller has already settled that the paths are spent, and one left behind is a path
 * the next settle sweeps.
 */
export function discard(paths: readonly string[]): void {
  for (const target of paths) {
    try {
      fs.rmSync(target, { recursive: true, force: true });
    } catch {
      // Best-effort by contract; the caller has already decided the path is spent.
    }
  }
}
