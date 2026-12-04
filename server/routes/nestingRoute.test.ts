// Integration test for the setting that closes component nesting (ADR-0006): the toggle is
// saved through the settings surface, closing is refused while any Product is both a
// container and a Component, and with it closed a Product save is refused in both directions.
// Boots the real auth, backup and catalog routers on an ephemeral port against a throwaway
// data directory, so the setting the settings surface writes is the one the catalog reads.

import express from 'express';
import fs from 'fs';
import type { Server } from 'http';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The data directory is read from the env at module load, so point it at a throwaway dir
// before importing anything that touches the database.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adelco-nesting-route-'));
process.env.ADELCO_DATA_DIR = dataDir;

const { createAuthRouter } = await import('./authRoutes.ts');
const { createBackupRouter } = await import('./backupRoutes.ts');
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
  app.use('/api', createBackupRouter());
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

/** Saves a Product through the multipart endpoint the editor uses, returning its body. */
async function saveProduct(
  cookie: string,
  fields: Record<string, string>,
  id?: number
): Promise<{ status: number; body: any }> {
  const form = new FormData();
  form.append('materials', JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 500 }]));
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  return api(id === undefined ? '/products' : `/products/${id}`, {
    method: id === undefined ? 'POST' : 'PUT',
    form,
    cookie,
  });
}

describe('the setting that closes component nesting', () => {
  it('ships on, refuses to close while Products are both, and governs the product save in both directions', async () => {
    const adminCookie = await login('admin', 'admin');

    // The toggle is on before anyone has touched it.
    const initial = await api('/settings', { cookie: adminCookie });
    expect(initial.status).toBe(200);
    expect(initial.body.component_nesting_allowed).toBe(true);

    const brackets = await saveProduct(adminCookie, { name: 'Brackets', is_component: 'true' });
    const straps = await saveProduct(adminCookie, { name: 'Straps', is_component: 'true' });
    // Two Products that are both a container and a Component: legal while nesting is open.
    const fascia = await saveProduct(adminCookie, {
      name: 'Fascia',
      is_component: 'true',
      components: JSON.stringify([brackets.body.id]),
    });
    const downpipes = await saveProduct(adminCookie, {
      name: 'Downpipes',
      is_component: 'true',
      components: JSON.stringify([straps.body.id]),
    });
    expect(fascia.status).toBe(201);
    expect(downpipes.status).toBe(201);

    // Closing is refused, and the refusal names every Product that stands in the way.
    const refusedClose = await api('/settings', {
      method: 'PUT',
      body: { component_nesting_allowed: false },
      cookie: adminCookie,
    });
    expect(refusedClose.status).toBe(409);
    expect(refusedClose.body.error).toContain('"Fascia"');
    expect(refusedClose.body.error).toContain('"Downpipes"');
    expect(refusedClose.body.products).toEqual(['Fascia', 'Downpipes']);
    // The setting is not saved in the state the catalog contradicts.
    expect((await api('/settings', { cookie: adminCookie })).body.component_nesting_allowed).toBe(
      true
    );

    // With the containers unmarked, no Product is both, and closing is accepted.
    for (const product of [fascia, downpipes]) {
      const cleared = await saveProduct(
        adminCookie,
        {
          name: product.body.name,
          is_component: 'false',
          components: JSON.stringify(product.body.component_ids),
        },
        product.body.id
      );
      expect(cleared.status).toBe(200);
    }
    const closed = await api('/settings', {
      method: 'PUT',
      body: { component_nesting_allowed: false },
      cookie: adminCookie,
    });
    expect(closed.status).toBe(200);
    expect(closed.body.component_nesting_allowed).toBe(false);
    // The prefix is untouched by a save that does not carry it.
    expect(closed.body.quote_prefix).toBe('');
    // Read back from the settings table on a later request, not from memory.
    expect((await api('/settings', { cookie: adminCookie })).body.component_nesting_allowed).toBe(
      false
    );

    // Direction one: a Product that declares Components cannot be marked as a Component.
    const marked = await saveProduct(
      adminCookie,
      {
        name: 'Fascia',
        is_component: 'true',
        components: JSON.stringify([brackets.body.id]),
      },
      fascia.body.id
    );
    expect(marked.status).toBe(400);
    expect(marked.body.error).toContain('"Fascia"');
    expect(marked.body.error).toMatch(/cannot be marked as a component/i);

    // Direction two: a Product marked as a Component cannot be given Components.
    const declared = await saveProduct(
      adminCookie,
      { name: 'Brackets', is_component: 'true', components: JSON.stringify([straps.body.id]) },
      brackets.body.id
    );
    expect(declared.status).toBe(400);
    expect(declared.body.error).toContain('"Brackets"');
    expect(declared.body.error).toMatch(/cannot declare components/i);

    // Neither refusal wrote anything: the catalog still holds what it held.
    const listed = await api('/products', { cookie: adminCookie });
    const rows = listed.body as Array<{
      id: number;
      is_component: number;
      component_ids: number[];
    }>;
    expect(rows.find((p) => p.id === fascia.body.id)?.is_component).toBe(0);
    expect(rows.find((p) => p.id === fascia.body.id)?.component_ids).toEqual([brackets.body.id]);
    expect(rows.find((p) => p.id === brackets.body.id)?.component_ids).toEqual([]);

    // Reopening restores what was allowed before, with every declaration still in place.
    const reopened = await api('/settings', {
      method: 'PUT',
      body: { component_nesting_allowed: true },
      cookie: adminCookie,
    });
    expect(reopened.status).toBe(200);
    expect(reopened.body.component_nesting_allowed).toBe(true);

    const nested = await saveProduct(
      adminCookie,
      {
        name: 'Fascia',
        is_component: 'true',
        components: JSON.stringify([brackets.body.id]),
      },
      fascia.body.id
    );
    expect(nested.status).toBe(200);
    expect(nested.body.is_component).toBe(1);
    expect(nested.body.component_ids).toEqual([brackets.body.id]);
    expect(nested.body.removed_declarations).toBe(0);
  });
});
