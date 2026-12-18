// Integration test for the limits a backup archive is read under: the count of entries, the size
// of one entry, and what the whole archive inflates to.
//
// The numbers are `server/backupLimits.ts`'s to say and are read from it, never restated here — a
// cap proved against a copy of itself is the bug again. What the count has to be for the upload cap
// to stay inside it is `server/backupLimits.test.ts`, and what that cap costs an archive of quote
// photos is `backupRestore.test.ts`.

import AdmZip from 'adm-zip';
import { describe, expect, it } from 'vitest';
import {
  BACKUP_LIMITS,
  OVERSIZED_ENTRY_REFUSAL,
  TOO_MANY_ENTRIES_REFUSAL,
  UNCOMPRESSED_TOO_LARGE_REFUSAL,
} from '../backupLimits.ts';
import { startTestApp } from './testServer.ts';

const { login, restoreBackup } = await startTestApp({
  // Not prefixed `adelco-backup-`: the download suite counts temporary directories by that prefix,
  // and a second suite living under it would appear to that count as leaked debris.
  label: 'adelco-restore-limits-',
  routers: async () => {
    const { createBackupRouter } = await import('./backupRoutes.ts');
    return [createBackupRouter()];
  },
});

/**
 * An archive of `count` entries that carries nothing the catalog keeps: they name nothing the
 * restore writes, so what happens to it is decided by its shape and by the database it lacks.
 */
function archiveOfEntries(count: number): Buffer {
  const zip = new AdmZip();
  for (let index = 0; index < count; index += 1) {
    zip.addFile(`junk/${index}.txt`, Buffer.from('x'));
  }
  return zip.toBuffer();
}

describe('POST /api/backup/restore, and the archive it may read', () => {
  // The count is the limit that was reached in real use, so it is asked of the real route: an
  // archive at the cap is refused for the database it lacks, and one entry further is refused for
  // its count. The pair is what makes the number the module's rather than the test's — a cap set
  // below the one the export writes would fail here and nowhere else.
  it('reads an archive holding exactly the cap, and refuses it for what it lacks', async () => {
    const cookie = await login('admin', 'admin');

    const refused = await restoreBackup(cookie, archiveOfEntries(BACKUP_LIMITS.maxEntries));

    expect(refused.status).toBe(400);
    expect(refused.body.error).toContain('adelco.db not found');
    expect(refused.body.error).not.toContain('too many entries');
  });

  it('refuses one entry past the cap as too many entries', async () => {
    const cookie = await login('admin', 'admin');

    const refused = await restoreBackup(cookie, archiveOfEntries(BACKUP_LIMITS.maxEntries + 1));

    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe(TOO_MANY_ENTRIES_REFUSAL);
  });

  it('refuses an archive whose one entry is over the single-entry limit', async () => {
    const cookie = await login('admin', 'admin');

    // A photo of zeros: the entry inflates past what any one entry may, and the archive around it
    // is a few kilobytes on the wire.
    const zip = new AdmZip();
    zip.addFile('images/quotes/vast.png', Buffer.alloc(BACKUP_LIMITS.maxSingleEntryBytes + 1));

    const refused = await restoreBackup(cookie, zip.toBuffer());

    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe(OVERSIZED_ENTRY_REFUSAL);
  });

  it('refuses an archive that inflates past the total-uncompressed limit', async () => {
    const cookie = await login('admin', 'admin');

    // Four entries that are each inside the single-entry limit and together past the total: the
    // limit a bomb is really about, since the upload cap alone counts compressed bytes.
    const perEntry = Math.ceil(BACKUP_LIMITS.maxTotalUncompressedBytes / 4) + 1;
    const zip = new AdmZip();
    const chunk = Buffer.alloc(perEntry);
    for (let index = 0; index < 4; index += 1) {
      zip.addFile(`images/quotes/inflating-${index}.png`, chunk);
    }

    const refused = await restoreBackup(cookie, zip.toBuffer());

    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe(UNCOMPRESSED_TOO_LARGE_REFUSAL);
  });
});
