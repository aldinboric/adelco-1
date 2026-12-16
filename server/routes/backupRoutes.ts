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
      // Staging paths live next to the live files (same filesystem) so the final
      // swap is a rename — a crash mid-copy can no longer leave a half-written DB.
      const stagedDbPath = `${DB_PATH}.restore-new`;
      const stagedImagesDir = `${IMAGES_DIR}.restore-new`;
      try {
        const restoredDbPath = safelyExtractBackupArchive(req.file.buffer, tempDir);

        // Validate SQLite integrity and required tables before replacing live DB
        const testDb = new Database(restoredDbPath, { readonly: true });
        const integrity = testDb.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
        if (integrity.integrity_check !== 'ok') {
          testDb.close();
          throw new Error('Invalid backup database: integrity check failed.');
        }
        const tables = testDb
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
          .all() as Array<{ name: string }>;
        // Who could still sign in after the swap. A users table without the columns an
        // administrator row needs cannot name one, so it counts as none.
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
        // The tables no catalog is empty of: every Color, Product, Service, issued quote and
        // account is written in one of them, so an archive missing one holds no catalog to
        // restore. It is refused, and the refusal names the table. The tables a catalog may
        // legitimately hold nothing in — the material ones, the Charges — are carried when
        // present and not named here: an archive taken before a catalog held any of them is
        // early rather than corrupt, and the schema that opens the restored file puts back
        // whatever table it does not find.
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
            throw new Error(`Invalid backup database: missing table ${reqTable}.`);
          }
        }
        // A restore that leaves nobody able to sign in locks the workstation out, and the seed
        // that runs afterwards would plant an administrator whose password nobody was shown.
        if (activeAdmins === 0) {
          throw new Error('Invalid backup database: no active administrator account.');
        }

        closeDb();
        ensureDataDirs();

        // Stage the restored DB next to the live one, then swap: the live DB is
        // only replaced once the restored copy is fully written and validated.
        fs.copyFileSync(restoredDbPath, stagedDbPath);

        // The rename replaces the live file in one step, so there is never a moment with no
        // database on disk. Removing the live file first would leave one, and a failure in that
        // window would reopen an empty schema instead of the data the seller still has.
        fs.renameSync(stagedDbPath, DB_PATH);

        // The write-ahead files still on disk describe the database that was just replaced. They
        // are removed now, not before the swap: left beside the restored file, SQLite would read
        // them as its own and replay another database's pages into it.
        for (const suffix of ['-wal', '-shm']) {
          const target = `${DB_PATH}${suffix}`;
          if (fs.existsSync(target)) {
            fs.unlinkSync(target);
          }
        }

        const restoredImagesDir = path.join(tempDir, 'images');
        if (fs.existsSync(restoredImagesDir)) {
          fs.cpSync(restoredImagesDir, stagedImagesDir, { recursive: true });
          fs.rmSync(IMAGES_DIR, { recursive: true, force: true });
          fs.renameSync(stagedImagesDir, IMAGES_DIR);
        }
        // Every folder the catalog keeps photos in is put back — from the one list that names
        // them — so a photo uploaded after the backup lands in a folder that exists rather than
        // in one the archive never held.
        ensureDataDirs();

        reloadDb();
        ensureInitialAdminUser();
        res.json({ restored: true });
      } catch (err) {
        // Never leave staging leftovers behind. The swap is one rename, so a failure before it
        // leaves the live database exactly as it was; a failure after it leaves the restored one
        // in place, and reopening either is what puts the app back on its feet.
        for (const p of [stagedDbPath, stagedImagesDir]) {
          try {
            fs.rmSync(p, { recursive: true, force: true });
          } catch {
            // ignore cleanup errors
          }
        }
        reloadDb();
        ensureInitialAdminUser();
        res.status(400).json({ error: err instanceof Error ? err.message : 'Restore failed.' });
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    }
  );

  return router;
}
