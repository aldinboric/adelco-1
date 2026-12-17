import AdmZip from 'adm-zip';
import Database from 'better-sqlite3';
import { type Request, type Response, Router } from 'express';
import fs from 'fs';
import multer from 'multer';
import os from 'os';
import path from 'path';
import { todayIsoDate } from '../../shared/format.ts';
import { ensureInitialAdminUser, requireAdmin, requireAuth, requirePermission } from '../auth.ts';
import { isComponentNestingAllowed, parseComponentFlag, setComponentNestingAllowed } from '../components.ts';
import {
  cleanQuotePrefix,
  closeDb,
  DB_PATH,
  ensureDataDirs,
  getDb,
  getSetting,
  IMAGES_DIR,
  reloadDb,
  setSetting,
} from '../db.ts';
import { sendBufferDownload } from '../validation.ts';

const MAX_ZIP_ENTRIES = 1000;
const MAX_SINGLE_ENTRY_BYTES = 50 * 1024 * 1024;
const MAX_TOTAL_UNCOMPRESSED_BYTES = 150 * 1024 * 1024;
const ALLOWED_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

const uploadBackupZip = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024, // 25 MB compressed archive limit
    files: 1,
  },
});

function safelyExtractBackupArchive(zipBuffer: Buffer, destDir: string): string {
  const zip = new AdmZip(zipBuffer);
  const entries = zip.getEntries();

  if (entries.length > MAX_ZIP_ENTRIES) {
    throw new Error('Backup archive contains too many entries.');
  }

  let totalUncompressed = 0;
  let dbTargetPath: string | null = null;
  const resolvedDest = path.resolve(destDir);

  for (const entry of entries) {
    if (entry.isDirectory) continue;

    // Detect symlinks stored in Unix file attributes inside zip
    const unixMode = (entry.header.attr >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      throw new Error('Backup archive contains forbidden symbolic links.');
    }

    const entrySize = entry.header.size;
    if (entrySize > MAX_SINGLE_ENTRY_BYTES) {
      throw new Error('Backup archive contains an oversized entry.');
    }
    totalUncompressed += entrySize;
    if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error('Backup archive exceeds maximum uncompressed size limit.');
    }

    const normalized = entry.entryName.replace(/\\/g, '/').replace(/^\/+/, '');
    if (normalized.includes('..') || normalized.includes('\0')) {
      throw new Error('Invalid path detected in backup archive.');
    }

    if (normalized === 'adelco.db') {
      const outDb = path.resolve(resolvedDest, 'adelco.db');
      fs.writeFileSync(outDb, entry.getData());
      dbTargetPath = outDb;
      continue;
    }

    // Only permit safe image files inside the folders the catalog keeps photos in: a Product's,
    // a Service's and a quote's snapshot.
    const imageMatch = /^images\/(products|quotes|services)\/([a-zA-Z0-9._-]+)$/.exec(normalized);
    if (imageMatch) {
      const folder = imageMatch[1];
      const filename = imageMatch[2];
      const ext = path.extname(filename).toLowerCase();
      if (!ALLOWED_IMAGE_EXTS.has(ext)) {
        continue;
      }
      const targetDir = path.resolve(resolvedDest, 'images', folder);
      fs.mkdirSync(targetDir, { recursive: true });
      const targetFile = path.resolve(targetDir, filename);
      if (!targetFile.startsWith(targetDir + path.sep)) {
        throw new Error('Unsafe image path in backup archive.');
      }
      fs.writeFileSync(targetFile, entry.getData());
    }
  }

  if (!dbTargetPath || !fs.existsSync(dbTargetPath)) {
    throw new Error('Invalid backup archive: adelco.db not found.');
  }

  return dbTargetPath;
}

/**
 * An archive this catalog cannot restore, in the archive's own words. A refusal is the seller's
 * instruction — what is wrong with the file they chose — so it is answered with the sentence that
 * names it, and only after the live files are known to be untouched.
 */
class RestoreRefusal extends Error {}

/**
 * The one sentence a server fault answers with. A failed restore may have been nowhere near the
 * live database — and the message it failed with would name an absolute path, an errno and the
 * workstation's own folders — so the seller is told the one thing they need to know.
 */
const RESTORE_FAILED = 'Restore failed; the catalog was left exactly as it was.';

/**
 * Removes files and folders a restore is finished with, best-effort, and says nothing when it
 * cannot: every caller has already settled that the path is spent, and a path left behind is one
 * the next boot can sweep.
 */
function discard(paths: readonly string[]): void {
  for (const target of paths) {
    try {
      fs.rmSync(target, { recursive: true, force: true });
    } catch {
      // Best-effort by contract; the caller has already decided the path is spent.
    }
  }
}

/**
 * Removes the write-ahead files of the live database, best-effort. They describe the file that
 * held them: left beside a file that replaced it, SQLite would read them as its own and replay
 * another database's pages into it. The checkpoint taken before the copy emptied them, so
 * removing them is housekeeping rather than a step of the swap — and a failure here is no reason
 * to undo a restore.
 */
function clearWriteAheadFiles(): void {
  discard([`${DB_PATH}-wal`, `${DB_PATH}-shm`]);
}

/** The settings the surface reads back, as the app's settings screen shows them. */
interface SettingsPayload {
  quote_prefix: string;
  component_nesting_allowed: boolean;
}

function readSettings(): SettingsPayload {
  return {
    quote_prefix: getSetting('quote_prefix', ''),
    // The catalog rule that closes nesting (ADR-0006), on until someone closes it.
    component_nesting_allowed: isComponentNestingAllowed(getDb()),
  };
}

/**
 * Deletes the copy of the database a backup was zipped from. The archive is built in memory, so
 * the copy is spent the moment the download is sent; deleting it now is what keeps a process
 * that ends sooner — a test worker ends on every run — from leaving a whole copy of the
 * catalogue in the temporary directory. The delayed retry the route used to rely on for every
 * download stays as the fallback, for a platform still holding the file open.
 */
async function removeBackupCopy(dir: string): Promise<void> {
  try {
    await fs.promises.rm(dir, { recursive: true, force: true });
  } catch {
    setTimeout(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    }, 5000);
  }
}

/**
 * Judges a backup archive before anything live is touched, and answers with the path of the
 * database it carries. Every refusal names what is wrong with the archive in terms the seller can
 * act on, and none of them names a path on the server; each is thrown as a `RestoreRefusal`, so
 * the caller never has to ask itself which failures were the archive's and which were the disk's.
 */
function validateRestoredArchive(zipBuffer: Buffer, stagingDir: string): string {
  let restoredDbPath: string;
  try {
    restoredDbPath = safelyExtractBackupArchive(zipBuffer, stagingDir);
  } catch (err) {
    // A fault the filesystem raised while unpacking — a full disk in the staging folder — carries
    // an errno and is the workstation's, not the archive's: it must not read as "your backup is
    // invalid", nor put the path it failed on into the sentence the seller is shown.
    if (err && typeof err === 'object' && 'code' in err) throw err;
    throw new RestoreRefusal(err instanceof Error ? err.message : 'Invalid backup archive.');
  }

  // Validate SQLite integrity and required tables before replacing live DB
  const testDb = new Database(restoredDbPath, { readonly: true });
  const integrity = testDb.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
  if (integrity.integrity_check !== 'ok') {
    testDb.close();
    throw new RestoreRefusal('Invalid backup database: integrity check failed.');
  }
  const tables = testDb
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all() as Array<{ name: string }>;
  // Who could still sign in after the swap. A users table without the columns an administrator
  // row needs cannot name one, so it counts as none.
  let activeAdmins = 0;
  try {
    activeAdmins = (
      testDb
        .prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'admin' AND is_active = 1")
        .get() as { cnt: number }
    ).cnt;
  } catch {
    activeAdmins = 0;
  }
  testDb.close();

  const tableNames = new Set(tables.map((t) => t.name));
  // The tables no catalog is empty of: every Color, Product, Service, issued quote and account is
  // written in one of them, so an archive missing one holds no catalog to restore. It is refused,
  // and the refusal names the table. The tables a catalog may legitimately hold nothing in — the
  // material ones, the Charges — are carried when present and not named here: an archive taken
  // before a catalog held any of them is early rather than corrupt, and the schema that opens the
  // restored file puts back whatever table it does not find.
  const required = [
    'metal_colors',
    'metal_products',
    'services',
    'issued_quotes',
    'issued_quote_items',
    'quote_sequences',
    'app_settings',
    'users',
    'user_sessions',
  ];
  for (const reqTable of required) {
    if (!tableNames.has(reqTable)) {
      throw new RestoreRefusal(`Invalid backup database: missing table ${reqTable}.`);
    }
  }
  // A restore that leaves nobody able to sign in locks the workstation out, and the seed that runs
  // afterwards would plant an administrator whose password nobody was shown.
  if (activeAdmins === 0) {
    throw new RestoreRefusal('Invalid backup database: no active administrator account.');
  }

  return restoredDbPath;
}

export function createBackupRouter(): Router {
  const router = Router();

  // Each field is written only when the request carries it, so saving the prefix cannot
  // reopen nesting and closing nesting cannot erase the prefix.
  router.get('/settings', requireAuth, requirePermission('backup_settings'), (_req: Request, res: Response) => {
    res.json(readSettings());
  });

  router.put('/settings', requireAuth, requirePermission('backup_settings'), (req: Request, res: Response) => {
    const body = req.body ?? {};
    // The refusal is settled before anything is written, so a close the catalog forbids leaves
    // the whole request unapplied rather than half of it.
    if (body.component_nesting_allowed !== undefined) {
      const nesting = setComponentNestingAllowed(
        getDb(),
        parseComponentFlag(body.component_nesting_allowed)
      );
      // 409: the request is well formed, but the catalog holds Products the setting forbids.
      if (!nesting.ok) {
        res.status(409).json({ error: nesting.error, products: nesting.products });
        return;
      }
    }
    if (body.quote_prefix !== undefined) {
      const raw = typeof body.quote_prefix === 'string' ? body.quote_prefix : '';
      setSetting('quote_prefix', cleanQuotePrefix(raw));
    }
    res.json(readSettings());
  });

  // The archive holds the whole database — password hashes and sessions included — so it is
  // the administrator's, not a grantable module (see DEFAULT_USER_PERMISSIONS).
  router.get(
    '/backup/download',
    requireAuth,
    requireAdmin,
    async (_req: Request, res: Response) => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adelco-backup-'));
      const tempDbPath = path.join(tempDir, 'adelco.db');

      try {
        const db = getDb();
        await db.backup(tempDbPath);

        // The filename carries the day the seller saved it — the same day the quote screen
        // and the PDF would print (ADR-0012).
        const stamp = todayIsoDate();
        const zip = new AdmZip();
        zip.addLocalFile(tempDbPath, '', 'adelco.db');
        if (fs.existsSync(IMAGES_DIR)) {
          zip.addLocalFolder(IMAGES_DIR, 'images');
        }
        const zipBuffer = zip.toBuffer();
        sendBufferDownload(res, 'application/zip', `AdelCo-Backup-${stamp}.zip`, zipBuffer);
      } catch (err) {
        if (!res.headersSent) {
          res.status(500).json({ error: err instanceof Error ? err.message : 'Backup failed.' });
        }
      } finally {
        await removeBackupCopy(tempDir);
      }
    }
  );

  // Restoring replaces the users table, so a granted permission cannot be the gate: an archive
  // whose users table made its uploader an administrator would be a way to grant oneself the role.
  router.post(
    '/backup/restore',
    requireAuth,
    requireAdmin,
    uploadBackupZip.single('backup'),
    (req: Request, res: Response) => {
      if (!req.file) {
        res.status(400).json({ error: 'Please select a backup .zip file.' });
        return;
      }

      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adelco-restore-'));
      // The four names a restore works through. Staging and the copy it sets aside live beside
      // the live files — same filesystem — so every swap is one rename, and no step deletes the
      // half it is supposed to bring back: what it replaces is moved aside and put back if
      // anything fails.
      const stagedDbPath = `${DB_PATH}.restore-new`;
      const stagedImagesDir = `${IMAGES_DIR}.restore-new`;
      const oldDbPath = `${DB_PATH}.restore-old`;
      const oldImagesDir = `${IMAGES_DIR}.restore-old`;
      // What each half currently is, so a failed restore puts back exactly what it took and
      // touches nothing it did not. For the photos, `set-aside` is the window between the two
      // renames, when `IMAGES_DIR` is absent and the seller's folder sits in `.restore-old`.
      let livePhotos: 'live' | 'set-aside' | 'swapped' = 'live';
      let databaseSwapStarted = false;
      try {
        // Debris of an attempt that never finished. Left in place, the copy below would merge
        // into it and the rename onto `.restore-old` would find a destination already there.
        discard([stagedDbPath, stagedImagesDir, oldDbPath, oldImagesDir]);

        // The archive is judged while the live path is still untouched, so a refusal is answered
        // with nothing moved and nothing to put back.
        const restoredDbPath = validateRestoredArchive(req.file.buffer, tempDir);

        // The checkpoint folds the write-ahead log into the database file, so the copy taken
        // below is the whole catalog: put back later, it needs no sidecar beside it. Best-effort,
        // because a database this process cannot open is one of the states a restore exists to
        // get out of.
        try {
          getDb().pragma('wal_checkpoint(TRUNCATE)');
        } catch (err) {
          console.error('restore: the live database did not checkpoint', err);
        }
        closeDb();

        // Stage both halves first. Nothing live has moved yet, so a failure here is a restore
        // that simply did not happen.
        fs.copyFileSync(restoredDbPath, stagedDbPath);

        // The archive is the truth about the photos too: one carrying no `images/` stages an
        // *empty* folder rather than leaving the seller's photos beside the archive's rows. A
        // catalog half of one snapshot and half of another is what this route must never leave.
        const archivedImagesDir = path.join(tempDir, 'images');
        if (fs.existsSync(archivedImagesDir)) {
          fs.cpSync(archivedImagesDir, stagedImagesDir, { recursive: true });
        } else {
          fs.mkdirSync(stagedImagesDir, { recursive: true });
        }

        // Keep the live database without moving it: a copy, not a rename. `DB_PATH` has to exist
        // at every instant — removing it first would leave a moment with no database, and a
        // failure in that window would reopen an empty schema instead of the data the seller
        // still has. This copy is what the failure path puts back.
        fs.copyFileSync(DB_PATH, oldDbPath);

        // Swap the photos, moving the live folder aside rather than deleting it. The two renames
        // are not atomic with respect to each other: a process killed between them leaves the
        // archive's photos beside the seller's database — the window a boot-time settle closes
        // (ticket 005), not one this route can. Nothing here deletes what the restore brings
        // back, and a failure in either rename is undone by one more rename in the catch.
        fs.mkdirSync(IMAGES_DIR, { recursive: true });
        fs.renameSync(IMAGES_DIR, oldImagesDir);
        livePhotos = 'set-aside';
        fs.renameSync(stagedImagesDir, IMAGES_DIR);
        livePhotos = 'swapped';

        // Swap the database with one rename, so there is never a moment with no database on disk.
        // The flag is raised first, on purpose: a rename whose reply is lost — a network share
        // that carried it out but never answered — throws with the file already replaced, and the
        // copy set aside is the only way back from that.
        databaseSwapStarted = true;
        fs.renameSync(stagedDbPath, DB_PATH);

        // The write-ahead files still on disk describe the database that has just been replaced:
        // left beside the archived file, SQLite would read them as its own and replay another
        // database's pages into it.
        clearWriteAheadFiles();
      } catch (err) {
        // Put back exactly what the swap took, newest first, and touch nothing it did not: a
        // restore that failed before a half moved leaves that half alone.
        if (databaseSwapStarted) {
          try {
            // The copy set aside takes the live name back with one rename, so there is still no
            // moment with no database on disk.
            fs.renameSync(oldDbPath, DB_PATH);
            databaseSwapStarted = false;
          } catch (undoErr) {
            console.error('restore: could not put the database back', undoErr);
          }
          clearWriteAheadFiles();
        }
        if (livePhotos === 'swapped') {
          try {
            // The archive's photos come out of the way by the same kind of rename that put them
            // there — never a deletion — so the seller's have a name to take back.
            fs.renameSync(IMAGES_DIR, stagedImagesDir);
            livePhotos = 'set-aside';
          } catch (undoErr) {
            console.error('restore: could not move the archived photos aside', undoErr);
          }
        }
        if (livePhotos === 'set-aside') {
          try {
            fs.renameSync(oldImagesDir, IMAGES_DIR);
            livePhotos = 'live';
          } catch (undoErr) {
            console.error('restore: could not put the photos back', undoErr);
          }
        }

        // Never leave staging leftovers behind — but a half that could not be put back is not
        // debris: it is the seller's own catalog, and it stays where the log says it is until a
        // boot finds it and returns it (ticket 005). Deleting it would delete the last copy.
        const debris = [stagedDbPath, stagedImagesDir];
        if (!databaseSwapStarted) debris.push(oldDbPath);
        if (livePhotos === 'live') debris.push(oldImagesDir);
        discard(debris);

        reloadDb();
        ensureInitialAdminUser();
        // A refusal is the archive's, and says what to do about it. Everything else is the
        // workstation's own fault: it goes to the log with its path, and to the seller as one
        // fixed sentence that names no path at all — the dialog is no place to read a filesystem.
        const refused = err instanceof RestoreRefusal;
        if (!refused) console.error('restore failed', err);
        res.status(refused ? 400 : 500).json({ error: refused ? err.message : RESTORE_FAILED });
        return;
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }

      // The restore has landed, so nothing below undoes it: the database and the photos are the
      // archive's either way. What is left is clearing away the copies set aside — spent the
      // moment the archived halves took their names — and putting the app back on its feet.
      discard([oldDbPath, oldImagesDir]);

      // Every folder the catalog keeps photos in is put back — from the one list that names them
      // — so a photo uploaded after the backup lands in a folder that exists rather than in one
      // the archive never held.
      ensureDataDirs();

      reloadDb();
      ensureInitialAdminUser();
      res.json({ restored: true });
    }
  );

  return router;
}
