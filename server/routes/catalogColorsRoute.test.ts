// Integration test for POST/PUT /api/colors — the colors catalog, where a Color is a name and
// a HEX code and nothing else. Boots the real auth + catalog routers on an ephemeral port
// against a throwaway data directory, so validation wording, permission gating and what
// actually reaches the table are all exercised over HTTP (ADR-0007).

import express from 'express';
import fs from 'fs';
import type { Server } from 'http';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The data directory is read from the env at module load, so point it at a throwaway dir
// before importing anything that touches the database.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adelco-colors-route-'));
process.env.ADELCO_DATA_DIR = dataDir;

const { createAuthRouter } = await import('./authRoutes.ts');
const { createCatalogRouter } = await import('./catalogRoutes.ts');
const { ensureInitialAdminUser } = await import('../auth.ts');
const { closeDb, getDb } = await import('../db.ts');

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  ensureInitialAdminUser();
  // The seeded admin is locked until it changes its password; clear the flag directly.
  getDb().prepare('UPDATE users SET must_change_password = 0 WHERE username = ?').run('admin');

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/api', createAuthRouter());
  app.use('/api', createCatalogRouter());

  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no address');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  closeDb();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function api(
  path: string,
  init: { method?: string; body?: unknown; cookie?: string } = {}
): Promise<{ status: number; body: any; cookie?: string }> {
  const headers: Record<string, string> = {};
  if (init.cookie) headers['Cookie'] = init.cookie;
  const res = await fetch(`${baseUrl}/api${path}`, {
    method: init.method ?? 'GET',
    headers:
      init.body === undefined
        ? headers
        : { ...headers, 'Content-Type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const setCookie = res.headers.get('set-cookie');
  return {
    status: res.status,
    body: await res.json().catch(() => null),
    cookie: setCookie ? setCookie.split(';')[0] : undefined,
  };
}

async function login(username: string, password: string): Promise<string> {
  const res = await api('/auth/login', { method: 'POST', body: { username, password } });
  expect(res.status).toBe(200);
  expect(res.cookie).toBeTruthy();
  return res.cookie!;
}

describe('POST and PUT /api/colors', () => {
  it('creates and edits a Color with no price supplied, storing zero', async () => {
    const adminCookie = await login('admin', 'admin');

    // What the Colors tab sends now: a name and a HEX code. No price field anywhere.
    const created = await api('/colors', {
      method: 'POST',
      cookie: adminCookie,
      body: { name: 'AdelCo Cobalt Blue', hex_code: '#084091' },
    });
    expect(created.status).toBe(201);
    expect(created.body.price_per_lf_cents).toBe(0);

    const edited = await api(`/colors/${created.body.id}`, {
      method: 'PUT',
      cookie: adminCookie,
      body: { name: 'Cobalt Blue Rev 2', hex_code: '#0A4A9E' },
    });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({
      name: 'Cobalt Blue Rev 2',
      hex_code: '#0A4A9E',
      price_per_lf_cents: 0,
    });

    // It is the table that says so, not only the response the route echoed back.
    const row = getDb()
      .prepare('SELECT name, hex_code, price_per_lf_cents FROM metal_colors WHERE id = ?')
      .get(created.body.id) as { name: string; hex_code: string; price_per_lf_cents: number };
    expect(row).toEqual({
      name: 'Cobalt Blue Rev 2',
      hex_code: '#0A4A9E',
      price_per_lf_cents: 0,
    });
  });

  it('leaves a price a client still sends at zero, on create and on edit', async () => {
    const adminCookie = await login('admin', 'admin');

    // An old client, or a colour row carried over from before Colors stopped carrying money:
    // the request cannot put a price back on a finish (ADR-0007).
    const created = await api('/colors', {
      method: 'POST',
      cookie: adminCookie,
      body: { name: 'Charcoal Slate', hex_code: '#36414C', price_per_lf_cents: 145 },
    });
    expect(created.status).toBe(201);
    expect(created.body.price_per_lf_cents).toBe(0);

    const edited = await api(`/colors/${created.body.id}`, {
      method: 'PUT',
      cookie: adminCookie,
      body: { name: 'Charcoal Slate', hex_code: '#36414C', price_per_lf_cents: 145 },
    });
    expect(edited.status).toBe(200);
    expect(edited.body.price_per_lf_cents).toBe(0);
  });

  it('still refuses a Color with no name or no HEX code', async () => {
    const adminCookie = await login('admin', 'admin');

    const noName = await api('/colors', {
      method: 'POST',
      cookie: adminCookie,
      body: { name: '  ', hex_code: '#084091' },
    });
    expect(noName.status).toBe(400);
    expect(noName.body.error).toMatch(/name is required/i);

    const noHex = await api('/colors', {
      method: 'POST',
      cookie: adminCookie,
      body: { name: 'Galvalume Silver', hex_code: 'silver' },
    });
    expect(noHex.status).toBe(400);
    expect(noHex.body.error).toMatch(/hex/i);
  });
});
