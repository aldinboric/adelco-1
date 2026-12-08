// Integration test for what a catalog write answers with. The Products and Colors tables take
// the row a save returns and write it straight into the list, so a save never re-reads the
// catalog and never blanks the table: each endpoint must answer with the whole thing it wrote
// (except availability, which answers with the bare row — hence the flag-only patch on screen).

import express from 'express';
import fs from 'fs';
import type { Server } from 'http';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The data directory is read from the env at module load, so point it at a throwaway dir
// before importing anything that touches the database.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adelco-catalog-writes-'));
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
  init: { method?: string; body?: unknown; form?: FormData; cookie?: string } = {}
): Promise<{ status: number; body: any; cookie?: string }> {
  const headers: Record<string, string> = {};
  if (init.cookie) headers['Cookie'] = init.cookie;
  let body: BodyInit | undefined;
  if (init.form) {
    body = init.form;
  } else if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(init.body);
  }
  const res = await fetch(`${baseUrl}/api${path}`, { method: init.method ?? 'GET', headers, body });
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

async function createProduct(cookie: string, fields: Record<string, string>) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  return api('/products', { method: 'POST', form, cookie });
}

describe('a Color save answers with the row the table shows', () => {
  it('creates, edits, disables and reorders without needing a list read behind it', async () => {
    const cookie = await login('admin', 'admin');

    const created = await api('/colors', {
      method: 'POST',
      body: { name: 'AdelCo Cobalt Blue', hex_code: '#084091' },
      cookie,
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      name: 'AdelCo Cobalt Blue',
      hex_code: '#084091',
      is_available: 1,
      sort_order: 0,
    });
    expect(typeof created.body.id).toBe('number');

    const second = await api('/colors', {
      method: 'POST',
      body: { name: 'Forest Pine Green', hex_code: '#2A6F3B' },
      cookie,
    });
    // A new Color is appended last, which is where the table puts it too.
    expect(second.body.sort_order).toBe(1);

    const edited = await api(`/colors/${created.body.id}`, {
      method: 'PUT',
      body: { name: 'Cobalt Blue', hex_code: '#084092' },
      cookie,
    });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ id: created.body.id, name: 'Cobalt Blue', hex_code: '#084092' });

    const disabled = await api(`/colors/${created.body.id}/availability`, {
      method: 'PATCH',
      body: { is_available: false },
      cookie,
    });
    // The whole row, so the table can take it as-is.
    expect(disabled.body).toMatchObject({ id: created.body.id, is_available: 0, hex_code: '#084092' });

    const reordered = await api('/colors/reorder', {
      method: 'PATCH',
      body: { ids: [second.body.id, created.body.id] },
      cookie,
    });
    expect(reordered.status).toBe(200);
    expect(reordered.body.order).toEqual([second.body.id, created.body.id]);

    const removed = await api(`/colors/${created.body.id}`, { method: 'DELETE', cookie });
    expect(removed.status).toBe(200);
    expect(removed.body).toEqual({ deleted: true });
  });
});

describe('a Product save answers with the row the table shows', () => {
  it('creates and edits with its Sizes and Components attached', async () => {
    const cookie = await login('admin', 'admin');

    const brackets = await createProduct(cookie, {
      name: 'Brackets',
      materials: JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 400 }]),
      is_component: 'true',
    });
    expect(brackets.status).toBe(201);

    const created = await createProduct(cookie, {
      name: 'Ribbed Panel',
      materials: JSON.stringify([
        {
          name: 'Aluminum',
          price_per_lf_cents: 900,
          sizes: [{ price_per_lf_cents: 900, gauge: '29', width_in: 36, length_ft: 10 }],
        },
      ]),
      components: JSON.stringify([brackets.body.id]),
    });
    expect(created.status).toBe(201);
    // Everything the row draws comes back on the reply: the Sizes cell and the Component chips.
    expect(created.body.materials).toHaveLength(1);
    expect(created.body.materials[0].sizes).toHaveLength(1);
    expect(created.body.component_ids).toEqual([brackets.body.id]);

    const form = new FormData();
    form.append('name', 'Ribbed Panel 29ga');
    form.append('materials', JSON.stringify([{ name: 'Wood', price_per_lf_cents: 500, sizes: [] }]));
    form.append('is_component', 'false');
    form.append('components', JSON.stringify([]));
    const edited = await api(`/products/${created.body.id}`, { method: 'PUT', form, cookie });
    expect(edited.status).toBe(200);
    expect(edited.body.name).toBe('Ribbed Panel 29ga');
    expect(edited.body.materials).toHaveLength(1);
    expect(edited.body.materials[0].name).toBe('Wood');
    expect(edited.body.component_ids).toEqual([]);
  });

  it('answers an availability change with the bare row, so the table patches only the flag', async () => {
    const cookie = await login('admin', 'admin');
    const created = await createProduct(cookie, {
      name: 'Fascia',
      materials: JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 1200 }]),
    });

    const disabled = await api(`/products/${created.body.id}/availability`, {
      method: 'PATCH',
      body: { is_available: false },
      cookie,
    });
    expect(disabled.status).toBe(200);
    expect(disabled.body.is_available).toBe(0);
    // No materials here: the row on screen keeps the Sizes it already drew.
    expect(disabled.body.materials).toBeUndefined();
  });

  it('says what a delete withdrew, and removes the whole row', async () => {
    const cookie = await login('admin', 'admin');
    const component = await createProduct(cookie, {
      name: 'Straps',
      materials: JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 250 }]),
      is_component: 'true',
    });
    const kit = await createProduct(cookie, {
      name: 'Kit',
      materials: JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 2500 }]),
      components: JSON.stringify([component.body.id]),
    });
    expect(kit.body.component_ids).toEqual([component.body.id]);

    const removed = await api(`/products/${component.body.id}`, { method: 'DELETE', cookie });
    expect(removed.status).toBe(200);
    expect(removed.body).toEqual({ deleted: true, removed_declarations: 1 });

    const listed = await api('/products', { cookie });
    const rows = listed.body as Array<{ id: number; component_ids: number[] }>;
    expect(rows.find((p) => p.id === kit.body.id)?.component_ids).toEqual([]);
  });
});
