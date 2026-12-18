// The shared boot for the route integration suites — test support, not a route.
//
// READ THIS BEFORE YOU LIFT ANY IMPORT IN THIS FILE TO THE TOP, OR BEFORE YOU REPLACE A
// SUITE'S `await import('./xRoutes.ts')` WITH A STATIC ONE.
//
// `server/db.ts` resolves its data directory once, at module load: `ADELCO_DATA_DIR` if that is
// set, otherwise `<cwd>/data`. So a module loaded before `startTestApp()` has set the variable
// binds the whole process to the repository's own `data` directory. Nothing throws, no test
// fails, every suite goes green — and it writes its Products, Colors and Issued Quotes into the
// working copy while the throwaway directory it created stays empty and is then deleted. That
// silent failure is the reason for everything unusual below: the harness sets the variable
// first and only then imports the database, the auth helpers and the routers, and it takes
// `routers` as a callback so a suite's own router import waits for that moment too. A static
// import — here or in a suite — is hoisted and evaluated before any statement that would set
// the variable, so it always wins the race and always loses the throwaway directory.

import express from 'express';
import type { Router } from 'express';
import fs from 'fs';
import type { Server } from 'http';
import os from 'os';
import path from 'path';
import { afterAll, expect } from 'vitest';

export interface ApiInit {
  method?: string;
  /** A body sent as JSON. */
  body?: unknown;
  /** A multipart body, passed through untouched; `body` is ignored when this is given. */
  form?: FormData;
  /** A session cookie from `login()`, sent as the Cookie header. */
  cookie?: string;
}

export interface ApiResponse {
  status: number;
  /** The parsed JSON, or null for a response that carried none. */
  body: any;
  /** The session cookie this response set, if it set one. */
  cookie?: string;
}

export interface TestApp {
  /** One request against the mounted app, JSON or multipart, with an optional session. */
  api(apiPath: string, init?: ApiInit): Promise<ApiResponse>;
  /** One request read as bytes rather than JSON, for the PDF and archive exports. */
  apiBuffer(
    apiPath: string,
    cookie: string
  ): Promise<{
    status: number;
    contentType: string | null;
    /** The download name the response states, or null when it states none. */
    contentDisposition: string | null;
    buf: Buffer;
  }>;
  /** Signs in, expecting the password to be accepted, and returns the session cookie. */
  login(username: string, password: string): Promise<string>;
  /**
   * Posts `zip` to `/backup/restore` as the archive a seller picked, behind `cookie`. Five suites
   * restore an archive, and the route knows one shape of request: the multipart field is named
   * here so no suite has to remember it.
   */
  restoreBackup(cookie: string, zip: Buffer): Promise<ApiResponse>;
  /** The throwaway server's origin, for the few tests that need to call fetch themselves. */
  baseUrl: string;
  /** The throwaway data directory this app was booted against. */
  dataDir: string;
  /**
   * The database handle, for the tests that seed or corrupt a row behind the API's back. It is
   * the same module instance the routes hold, which is why it comes from here rather than from
   * `import('../db.ts')` in the suite.
   */
  getDb: typeof import('../db.ts').getDb;
  /** Closes the server, closes the database and removes the directory. Runs on `afterAll`. */
  cleanup: () => Promise<void>;
}

export interface TestAppOptions {
  /**
   * The prefix of the throwaway directory this harness makes, e.g. 'adelco-products-route-'. It
   * stays per suite so a directory that does leak still names the suite that leaked it. Unused
   * when `dataDir` adopts a directory that already exists.
   */
  label: string;
  /**
   * Boots against this directory rather than a fresh one, for a suite that tests what a previous
   * process left behind — a restore a kill interrupted. The harness still removes it on cleanup,
   * so the suite that made it need not.
   */
  dataDir?: string;
  /**
   * Builds the routers this suite mounts on '/api', in the order it mounts them, after the
   * throwaway directory is in place. A callback rather than a list because a router's module
   * reaches db.ts the moment it is imported: keep the dynamic `import('./xRoutes.ts')` in here.
   */
  routers: () => Router[] | Promise<Router[]>;
}

/**
 * Boots the real auth router plus the suite's routers on an ephemeral port, against a throwaway
 * data directory. Call it once per suite, at file top level, before any test is declared.
 */
export async function startTestApp({ label, routers, dataDir: adopted }: TestAppOptions): Promise<TestApp> {
  const dataDir = adopted ?? fs.mkdtempSync(path.join(os.tmpdir(), label));
  process.env.ADELCO_DATA_DIR = dataDir;

  // Only now, with the directory in place, may anything that reads it be loaded.
  const { createAuthRouter } = await import('./authRoutes.ts');
  const { ensureInitialAdminUser } = await import('../auth.ts');
  const { closeDb, getDb } = await import('../db.ts');
  const { settleInterruptedRestore } = await import('../restoreSettle.ts');

  // The first step of the real boot (`server.ts`), and it comes before anything reads the
  // catalog: a restore a kill interrupted is settled from the debris beside the live files, so a
  // suite that adopts a dead process's directory is testing the boot that settles it.
  settleInterruptedRestore();

  // The suites sign in as 'admin' with 'admin'. The bootstrap password is deployment-supplied
  // rather than shipped, so the harness supplies it before the seed reads the environment.
  process.env.ADELCO_INITIAL_ADMIN_PASSWORD = 'admin';
  ensureInitialAdminUser();
  // The seeded admin is locked until it changes its password; clear the flag directly.
  getDb().prepare('UPDATE users SET must_change_password = 0 WHERE username = ?').run('admin');

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/api', createAuthRouter());
  for (const router of await routers()) app.use('/api', router);

  const server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no address');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  async function api(apiPath: string, init: ApiInit = {}): Promise<ApiResponse> {
    const headers: Record<string, string> = {};
    if (init.cookie) headers['Cookie'] = init.cookie;
    let body: BodyInit | undefined;
    if (init.form) {
      body = init.form;
    } else if (init.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(init.body);
    }
    const res = await fetch(`${baseUrl}/api${apiPath}`, {
      method: init.method ?? 'GET',
      headers,
      body,
    });
    const setCookie = res.headers.get('set-cookie');
    return {
      status: res.status,
      body: await res.json().catch(() => null),
      cookie: setCookie ? setCookie.split(';')[0] : undefined,
    };
  }

  async function apiBuffer(
    apiPath: string,
    cookie: string
  ): Promise<{
    status: number;
    contentType: string | null;
    contentDisposition: string | null;
    buf: Buffer;
  }> {
    const res = await fetch(`${baseUrl}/api${apiPath}`, { headers: { Cookie: cookie } });
    return {
      status: res.status,
      contentType: res.headers.get('content-type'),
      contentDisposition: res.headers.get('content-disposition'),
      buf: Buffer.from(await res.arrayBuffer()),
    };
  }

  async function login(username: string, password: string): Promise<string> {
    const res = await api('/auth/login', { method: 'POST', body: { username, password } });
    expect(res.status).toBe(200);
    expect(res.cookie).toBeTruthy();
    return res.cookie!;
  }

  async function restoreBackup(cookie: string, zip: Buffer): Promise<ApiResponse> {
    const form = new FormData();
    form.append(
      'backup',
      new Blob([new Uint8Array(zip)], { type: 'application/zip' }),
      'backup.zip'
    );
    return api('/backup/restore', { method: 'POST', form, cookie });
  }

  async function cleanup(): Promise<void> {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeDb();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }

  // The harness takes the server down itself, so no suite can leak the directory or the handle
  // by forgetting an `afterAll`. `cleanup` is returned as well for a suite that needs it early.
  afterAll(cleanup);

  return { api, apiBuffer, login, restoreBackup, baseUrl, dataDir, getDb, cleanup };
}
