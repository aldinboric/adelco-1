// The process a restore suite kills.
//
// A restore puts the two halves of the catalog in place with two renames, and the window between
// them is the one place a test cannot stand: the route's own failure path puts back whatever it
// took, so no `throw` — however early — can leave the catalog half of one snapshot. A process of
// its own can. This script runs a real restore against a real app, over the filesystem, and ends
// itself with SIGKILL at the instant the suite names — between the two photo renames, between the
// photos and the database, or on the far side of both with the marker still standing — so what is
// left on disk is exactly what a killed process leaves: no unwinding, no put-back, no log.
//
// It is a script, not a suite: `server/routes/killedRestore.ts` spawns it as a child process, and
// nothing collects it as a test. The signal it sends itself is the point of the script, and it
// can only ever reach the child, never the process that runs the tests. The panel helpers below —
// a PNG, a Product saved with a photo — are the atomicity suite's, written out again because a
// script cannot be handed the helpers of a suite.

import express from 'express';
import fs from 'fs';
import type { Server } from 'http';
import sharp from 'sharp';
import { ensureInitialAdminUser } from '../auth.ts';
import { DB_PATH, IMAGES_DIR, getDb } from '../db.ts';
import { RESTORE_FILES } from '../restoreSettle.ts';
import { createAuthRouter } from './authRoutes.ts';
import { createBackupRouter } from './backupRoutes.ts';
import { createCatalogRouter } from './catalogRoutes.ts';

/** Where the kill lands: before a rename takes its name, or before the marker is cleared. */
const killAt = process.env.ADELCO_KILL_AT ?? 'database';
/** The call this process dies before, matched on its destination: a rename's, or the marker's. */
const killBefore =
  killAt === 'photos'
    ? { call: 'rename' as const, onto: IMAGES_DIR }
    : killAt === 'marker'
      ? { call: 'remove' as const, onto: RESTORE_FILES.marker }
      : { call: 'rename' as const, onto: DB_PATH };

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use('/api', createAuthRouter());
app.use('/api', createCatalogRouter());
app.use('/api', createBackupRouter());

const server = await new Promise<Server>((resolve) => {
  const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
});
const address = server.address();
if (!address || typeof address === 'string') throw new Error('no address');
const base = `http://127.0.0.1:${address.port}/api`;

interface Reply {
  status: number;
  body: any;
  cookie?: string;
}

async function api(
  apiPath: string,
  init: { method?: string; body?: unknown; form?: FormData; cookie?: string } = {}
): Promise<Reply> {
  const headers: Record<string, string> = {};
  if (init.cookie) headers['Cookie'] = init.cookie;
  let body: BodyInit | undefined;
  if (init.form) {
    body = init.form;
  } else if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(init.body);
  }
  const res = await fetch(`${base}${apiPath}`, { method: init.method ?? 'GET', headers, body });
  const setCookie = res.headers.get('set-cookie');
  const text = await res.text();
  return {
    status: res.status,
    body: text ? JSON.parse(text) : null,
    cookie: setCookie ? setCookie.split(';')[0] : undefined,
  };
}

/** A PNG the panel accepts, since what is stored beside the row is a thumbnail of it. */
async function pngBytes(): Promise<Buffer> {
  return sharp({
    create: { width: 600, height: 400, channels: 3, background: { r: 8, g: 64, b: 145 } },
  })
    .png()
    .toBuffer();
}

/** A Product with one Material Type and one Size, saved with a photo, as the panel saves one. */
async function saveProduct(cookie: string, name: string): Promise<void> {
  const form = new FormData();
  form.append('name', name);
  form.append(
    'materials',
    JSON.stringify([
      { name: 'Aluminum', sizes: [{ price_per_lf_cents: 500, gauge: '26', width_in: 5, length_ft: 5 }] },
    ])
  );
  form.append('image', new Blob([new Uint8Array(await pngBytes())], { type: 'image/png' }), 'photo.png');
  const saved = await api('/products', { method: 'POST', form, cookie });
  if (saved.status !== 201) throw new Error(`could not save ${name}: ${JSON.stringify(saved.body)}`);
}

// The catalog the seller holds: an administrator to sign in as, a Product with a photo, and an
// archive of that state taken the way the settings screen takes one.
ensureInitialAdminUser();
getDb().prepare('UPDATE users SET must_change_password = 0 WHERE username = ?').run('admin');
const signedIn = await api('/auth/login', {
  method: 'POST',
  body: { username: 'admin', password: 'admin' },
});
const cookie = signedIn.cookie;
if (!cookie) throw new Error('could not sign in');

await saveProduct(cookie, 'Fascia');
const download = await fetch(`${base}/backup/download`, { headers: { Cookie: cookie } });
if (download.status !== 200) throw new Error(`could not take the archive: ${download.status}`);
const archive = Buffer.from(await download.arrayBuffer());

// Written after the archive was taken, so a restore that lands takes them away and a restore that
// is undone leaves them where they are: the marks that say which snapshot the boot answered from.
await saveProduct(cookie, 'Downpipes');
const marked = await api('/colors', {
  method: 'POST',
  cookie,
  body: { name: 'Written After Backup', hex_code: '#0a0b0c' },
});
if (marked.status !== 201) throw new Error(`could not mark the catalog: ${JSON.stringify(marked.body)}`);

// Every rename the restore makes passes through here, and the one this process is asked to die
// before never runs: the boot under test is what finds the catalog in that state. The marker's own
// removal is watched the same way, for the window on the far side of the whole swap.
const renameSync = fs.renameSync;
fs.renameSync = ((from: fs.PathLike, to: fs.PathLike): void => {
  if (killBefore.call === 'rename' && String(to) === killBefore.onto) die();
  renameSync(from, to);
}) as typeof fs.renameSync;

const rmSync = fs.rmSync;
fs.rmSync = ((target: fs.PathLike, ...rest: unknown[]): void => {
  if (killBefore.call === 'remove' && String(target) === killBefore.onto) die();
  (rmSync as (...args: unknown[]) => void)(target, ...rest);
}) as typeof fs.rmSync;

function die(): never {
  process.kill(process.pid, 'SIGKILL');
  // SIGKILL cannot be caught, so this is unreachable; a throw keeps the type honest.
  throw new Error('SIGKILL did not end the process');
}

const form = new FormData();
form.append('backup', new Blob([new Uint8Array(archive)], { type: 'application/zip' }), 'backup.zip');
await api('/backup/restore', { method: 'POST', form, cookie });

// Reaching here means the restore answered instead of dying, which is the one thing this script
// exists to prevent: a suite that asserted on this directory would be asserting on nothing.
console.error(`the restore answered instead of dying before the ${killAt} rename`);
process.exit(1);
