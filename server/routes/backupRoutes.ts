import AdmZip from 'adm-zip';
import Database from 'better-sqlite3';
import { type Request, type Response, Router } from 'express';
import fs from 'fs';
import multer from 'multer';
import os from 'os';
import path from 'path';
import { todayIsoDate } from '../../shared/format.ts';
import {
  endAllSessions,
  ensureInitialAdminUser,
  isVerifiablePasswordHash,
  requireAdmin,
  requireAuth,
  requirePermission,
} from '../auth.ts';
import {
  BACKUP_LIMITS,
  OVERSIZED_ENTRY_REFUSAL,
  TOO_MANY_ENTRIES_REFUSAL,
  UNCOMPRESSED_TOO_LARGE_REFUSAL,
} from '../backupLimits.ts';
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
import { discard, RESTORE_FILES, settleInterruptedRestore } from '../restoreSettle.ts';
import { sendBufferDownload } from '../validation.ts';

const ALLOWED_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

// What an archive may weigh is `../backupLimits.ts`'s to say, all four numbers together: the caps
// are only safe as a set — the entry cap is set above what the upload cap can carry — so the route
// reads them and keeps no copy of its own.
const uploadBackupZip = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: BACKUP_LIMITS.maxUploadBytes,
    files: 1,
  },
});

function safelyExtractBackupArchive(zipBuffer: Buffer, destDir: string): string {
  const zip = new AdmZip(zipBuffer);
  const entries = zip.getEntries();

  if (entries.length > BACKUP_LIMITS.maxEntries) {
    throw new Error(TOO_MANY_ENTRIES_REFUSAL);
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
    if (entrySize > BACKUP_LIMITS.maxSingleEntryBytes) {
      throw new Error(OVERSIZED_ENTRY_REFUSAL);
    }
    totalUncompressed += entrySize;
    if (totalUncompressed > BACKUP_LIMITS.maxTotalUncompressedBytes) {
      throw new Error(UNCOMPRESSED_TOO_LARGE_REFUSAL);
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
  // Who could still sign in after the swap. An administrator row counts only when its stored hash
  // is one a password could be checked against at all: `'lost-hash'` is not, and neither is a
  // digest that decodes to no bytes, so the account holding either could never sign in. A users
  // table without the columns such a row needs cannot name one, so it counts as none.
  let activeAdmins = 0;
  try {
    const admins = testDb
      .prepare("SELECT password_hash FROM users WHERE role = 'admin' AND is_active = 1")
      .all() as Array<{ password_hash: string | null }>;
    activeAdmins = admins.filter((admin) => isVerifiablePasswordHash(admin.password_hash)).length;
  } catch {
    activeAdmins = 0;
  }
  testDb.close();

  const tableNames = new Set(tables.map((t) => t.name));
  // The tables a catalog has carried since the first release: every Color, Product, issued quote
  // and account is written in one of them, and the quote counters and the settings live in the
  // other two. An archive that names all but one of these is not this catalog, and the refusal
  // names the table it lacks.
  //
  // It is not a list of every table the schema holds. A card added since — the material tables,
  // the Services and their Charges — arrived after the archives taken before it existed
  // (ADR-0018, ADR-0020), and `initSchema` writes whichever table the restored file does not find.
  // So an archive naming no `services` predates the card rather than losing it: those tables
  // travel when the archive carries them, and are supplied when it does not.
  const required = [
    'metal_colors',
    'metal_products',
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
  // afterwards would plant an administrator whose password nobody was shown. So the archive has to
  // hand back at least one account a password could be checked against at all — which is not the
  // same as one that merely has the role and the flag.
  if (activeAdmins === 0) {
    throw new RestoreRefusal(
      'Invalid backup database: no active administrator account can sign in.'
    );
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
      // The four names a restore works through, plus the marker it stands while the live halves
      // move — one list, shared with the settle that puts the catalog back after a kill or a
      // failure (`server/restoreSettle.ts`), so the two can never disagree about a name. Staging
      // and the copy set aside live beside the live files — same filesystem — so every swap is one
      // rename, and no step deletes the half it is supposed to bring back: what it replaces is
      // moved aside and put back if anything fails.
      const {
        stagedDatabase: stagedDbPath,
        stagedPhotos: stagedImagesDir,
        setAsideDatabase: oldDbPath,
        setAsidePhotos: oldImagesDir,
        marker,
      } = RESTORE_FILES;
      try {
        // What an earlier attempt left beside the live files — an attempt this boot could not
        // finish settling — is settled before this one stages anything: the staged names have to
        // be free for the copy below, and a half set aside is the seller's own catalog, which a
        // new restore has no right to delete on its way past.
        settleInterruptedRestore();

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

        // From here the live halves move, and a process that dies in the middle of the move leaves
        // the catalog half of one snapshot and half of another: no failure path runs, so nothing in
        // this process can put it back. The marker is written before the first move and removed
        // after the last, so a settle that finds it knows the halves beside it may be either
        // snapshot's — and that the seller's own are still there to put back. The catch below
        // settles by it too, so one file is the whole record of which halves have moved.
        fs.writeFileSync(marker, '');

        // Swap the photos, moving the live folder aside rather than deleting it. The two renames
        // are not atomic with respect to each other: a process killed between them leaves the
        // archive's photos beside the seller's database — the window the marker above hands to the
        // settle, not one this route can close. Nothing here deletes what the restore brings back.
        fs.mkdirSync(IMAGES_DIR, { recursive: true });
        fs.renameSync(IMAGES_DIR, oldImagesDir);
        fs.renameSync(stagedImagesDir, IMAGES_DIR);

        // Swap the database with one rename, so there is never a moment with no database on disk.
        fs.renameSync(stagedDbPath, DB_PATH);

        // The write-ahead files still on disk describe the database that has just been replaced:
        // left beside the archived file, SQLite would read them as its own and replay another
        // database's pages into it.
        clearWriteAheadFiles();
      } catch (err) {
        // Put the catalog back by the same rule, and with the same code, as a boot that finds a
        // restore a kill left half swapped (`server/restoreSettle.ts`): a half set aside is the
        // seller's own and goes back, and what the archive staged is spent. It reads the files
        // rather than a flag of this process's, on purpose — a rename whose reply is lost is a
        // rename that happened, and a flag raised on the line after it would never be raised. A
        // half the disk will not let go of stays where it is, under the marker, for the next boot.
        settleInterruptedRestore();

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
      // archive's either way. The marker goes first — what is left is clearing away the copies set
      // aside, and a boot that finds those with no marker beside them knows the catalog is the
      // archive's and has housekeeping alone to do.
      discard([marker]);
      discard([oldDbPath, oldImagesDir]);

      // Every folder the catalog keeps photos in is put back — from the one list that names them
      // — so a photo uploaded after the backup lands in a folder that exists rather than in one
      // the archive never held.
      ensureDataDirs();

      reloadDb();
      ensureInitialAdminUser();
      // The archive carries the sessions it was taken with, so a cookie revoked since would be
      // valid again the moment the file landed. Nobody stays signed in — and this is a synchronous
      // call in the same tick as the reload above, so no request can slip between the swap and the
      // clear. The failure path above keeps the seller's own sessions, because it keeps the
      // seller's own database.
      endAllSessions();

      res.json({ restored: true });
    }
  );

  return router;
}
