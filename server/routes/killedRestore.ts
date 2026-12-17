// Test support for the suites that stand in a restore's crash window.
//
// A restore moves two halves into place with two renames, and a failed request cannot leave the
// catalog between them: the route's own catch puts back what it took. So the state a killed
// process leaves has to be made by a process that is actually killed, which is what
// `killedRestore.fixture.ts` does — it is spawned from here, dies mid-restore, and hands back the
// directory it died in for a boot to settle.
//
// This module reaches no further than the node builtins on purpose: a suite imports it at the top
// of the file, before `startTestApp()` has named a throwaway data directory, and anything that
// reached `server/db.ts` from here would bind the whole process to the repository's own `data`
// folder (see the note at the top of `testServer.ts`). That is also why `leftovers` spells the
// restore's names out instead of reading them from `server/restoreSettle.ts`: the names it repeats
// are the ones that module owns, and the repetition is the price of not loading the database.

import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

/** The window a killed restore is left standing in. */
export type KillWindow =
  /** Between the two photo renames: `images/` is absent and the seller's photos are set aside. */
  | 'photos'
  /** Between the photos and the database: the archive's photos are live beside the seller's rows. */
  | 'database'
  /** After both renames, before the marker is taken down: the live halves are the archive's. */
  | 'marker';

const FIXTURE = fileURLToPath(new URL('./killedRestore.fixture.ts', import.meta.url));

/**
 * Runs a restore in a process of its own and has it end itself at the named window, returning the
 * directory it died in. Throws unless the process really died there, so a suite can never assert on
 * a directory that was never in the state it claims.
 */
export function killRestore(at: KillWindow): string {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adelco-restore-killed-'));
  const child = spawnSync(process.execPath, ['--import', 'tsx', FIXTURE], {
    env: {
      ...process.env,
      ADELCO_DATA_DIR: dataDir,
      ADELCO_INITIAL_ADMIN_PASSWORD: 'admin',
      ADELCO_KILL_AT: at,
    },
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (child.signal !== 'SIGKILL') {
    throw new Error(
      `the restore process did not die at the ${at} window (signal ${child.signal}, exit ${child.status})\n` +
        `${child.stdout ?? ''}${child.stderr ?? ''}`
    );
  }
  return dataDir;
}

/**
 * Everything a restore works through that is still beside the live files: the four names it stages
 * and sets aside, and the marker it stands while the live halves move. An empty list is a catalog
 * that nothing half-finished is standing in.
 */
export function leftovers(dataDir: string): string[] {
  return fs
    .readdirSync(dataDir)
    .filter((name) => /\.restore-(new|old)$/.test(name) || name === 'restore-in-progress');
}

/** Every photo stored under a data directory, by the path a row carries it at. */
export function storedPhotos(dataDir: string): string[] {
  const imagesDir = path.join(dataDir, 'images');
  const photos: string[] = [];
  const walk = (dir: string, prefix: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), name);
      else photos.push(name);
    }
  };
  if (fs.existsSync(imagesDir)) walk(imagesDir, '');
  return photos.sort();
}
