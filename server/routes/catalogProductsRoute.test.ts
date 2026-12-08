// Integration test for the Preview guard on POST/PUT /api/products (#5): saving a
// product with no material types is only accepted when the request explicitly carries
// saveAsPreview — a non-UI client cannot silently create or demote to a Preview. Boots
// the real auth + catalog routers on an ephemeral port against a throwaway data directory.

import express from 'express';
import fs from 'fs';
import type { Server } from 'http';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The data directory is read from the env at module load, so point it at a throwaway dir
// before importing anything that touches the database.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adelco-products-route-'));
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

describe('Components declared on a Product', () => {
  /** Creates a product through the multipart endpoint the editor uses, returning its id. */
  async function createProduct(
    cookie: string,
    fields: Record<string, string>
  ): Promise<{ status: number; body: any }> {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    return api('/products', { method: 'POST', form, cookie });
  }

  it('saves the Component flag and the declared ids, reads them back, and refuses a cycle', async () => {
    const adminCookie = await login('admin', 'admin');

    // Three Products marked as Components, and the kit that will contain two of them.
    const brackets = await createProduct(adminCookie, {
      name: 'Brackets',
      materials: JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 400 }]),
      is_component: 'true',
    });
    const straps = await createProduct(adminCookie, {
      name: 'Straps',
      materials: JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 250 }]),
      is_component: 'true',
    });
    const elbows = await createProduct(adminCookie, {
      name: 'Elbows',
      materials: JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 600 }]),
      is_component: 'true',
    });
    const fascia = await createProduct(adminCookie, {
      name: 'Fascia',
      materials: JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 1200 }]),
      is_component: 'true',
      components: JSON.stringify([brackets.body.id, straps.body.id]),
    });

    expect(fascia.status).toBe(201);
    expect(fascia.body.is_component).toBe(1);
    expect(fascia.body.component_ids).toEqual([brackets.body.id, straps.body.id]);
    expect(brackets.body.is_component).toBe(1);
    expect(brackets.body.component_ids).toEqual([]);

    // The read the Products table and the picker share carries both facts on every row.
    const listed = await api('/products', { cookie: adminCookie });
    expect(listed.status).toBe(200);
    const rows = listed.body as Array<{ id: number; is_component: number; component_ids: number[] }>;
    expect(rows.find((p) => p.id === brackets.body.id)?.is_component).toBe(1);
    expect(rows.find((p) => p.id === fascia.body.id)?.component_ids).toEqual([
      brackets.body.id,
      straps.body.id,
    ]);

    // Brackets already holds Elbows; letting Fascia's own component hold Fascia closes the
    // loop, so the save is refused and the message names the chain.
    const bracketsHoldsElbows = new FormData();
    bracketsHoldsElbows.append('name', 'Brackets');
    bracketsHoldsElbows.append('materials', JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 400 }]));
    bracketsHoldsElbows.append('is_component', 'true');
    bracketsHoldsElbows.append('components', JSON.stringify([elbows.body.id]));
    expect(
      (await api(`/products/${brackets.body.id}`, { method: 'PUT', form: bracketsHoldsElbows, cookie: adminCookie }))
        .status
    ).toBe(200);

    const cycle = new FormData();
    cycle.append('name', 'Elbows');
    cycle.append('materials', JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 600 }]));
    cycle.append('is_component', 'true');
    cycle.append('components', JSON.stringify([fascia.body.id]));
    const refused = await api(`/products/${elbows.body.id}`, { method: 'PUT', form: cycle, cookie: adminCookie });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toContain('Elbows → Fascia → Brackets → Elbows');

    // A declaration naming the Product itself is refused too.
    const self = new FormData();
    self.append('name', 'Fascia');
    self.append('materials', JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 1200 }]));
    self.append('components', JSON.stringify([fascia.body.id]));
    const refusedSelf = await api(`/products/${fascia.body.id}`, { method: 'PUT', form: self, cookie: adminCookie });
    expect(refusedSelf.status).toBe(400);
    expect(refusedSelf.body.error).toMatch(/itself/i);
  });

  it('reports how many Products a deleted or unflagged Component leaves behind', async () => {
    const adminCookie = await login('admin', 'admin');
    const straps = await createProduct(adminCookie, {
      name: 'Straps',
      materials: JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 250 }]),
      is_component: 'true',
    });
    const fascia = await createProduct(adminCookie, {
      name: 'Fascia',
      materials: JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 1200 }]),
      components: JSON.stringify([straps.body.id]),
    });
    const soffit = await createProduct(adminCookie, {
      name: 'Soffit',
      materials: JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 900 }]),
      components: JSON.stringify([straps.body.id]),
    });

    // Clearing the flag is the same act as deleting: both report the Products that used it.
    const unflagged = new FormData();
    unflagged.append('name', 'Straps');
    unflagged.append('materials', JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 250 }]));
    unflagged.append('is_component', 'false');
    const cleared = await api(`/products/${straps.body.id}`, {
      method: 'PUT',
      form: unflagged,
      cookie: adminCookie,
    });
    expect(cleared.status).toBe(200);
    expect(cleared.body.is_component).toBe(0);
    expect(cleared.body.removed_declarations).toBe(2);

    const after = await api('/products', { cookie: adminCookie });
    const rows = after.body as Array<{ id: number; component_ids: number[] }>;
    expect(rows.find((p) => p.id === fascia.body.id)?.component_ids).toEqual([]);
    expect(rows.find((p) => p.id === soffit.body.id)?.component_ids).toEqual([]);

    // Deleting reports the same figure, and the declarations go with it.
    const bracketed = await createProduct(adminCookie, {
      name: 'Brackets',
      materials: JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 400 }]),
      is_component: 'true',
    });
    const kit = new FormData();
    kit.append('name', 'Fascia');
    kit.append('materials', JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 1200 }]));
    kit.append('components', JSON.stringify([bracketed.body.id]));
    expect(
      (await api(`/products/${fascia.body.id}`, { method: 'PUT', form: kit, cookie: adminCookie })).status
    ).toBe(200);

    const deleted = await api(`/products/${bracketed.body.id}`, { method: 'DELETE', cookie: adminCookie });
    expect(deleted.status).toBe(200);
    expect(deleted.body.removed_declarations).toBe(1);

    const finalRows = (await api('/products', { cookie: adminCookie })).body as Array<{
      id: number;
      component_ids: number[];
    }>;
    expect(finalRows.find((p) => p.id === fascia.body.id)?.component_ids).toEqual([]);
  });

  it('lets one save clear the flag and declare the Product that used it, since the cascade frees it', async () => {
    const adminCookie = await login('admin', 'admin');
    const brackets = await createProduct(adminCookie, {
      name: 'Brackets',
      materials: JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 400 }]),
      is_component: 'true',
    });
    const fascia = await createProduct(adminCookie, {
      name: 'Fascia',
      materials: JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 1200 }]),
      is_component: 'true',
      components: JSON.stringify([brackets.body.id]),
    });

    // Clearing Brackets' flag withdraws Fascia's declaration of it, so Brackets may declare
    // Fascia in the same save: the chain the old graph held is gone by the time the rule runs.
    const cleared = new FormData();
    cleared.append('name', 'Brackets');
    cleared.append('materials', JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 400 }]));
    cleared.append('is_component', 'false');
    cleared.append('components', JSON.stringify([fascia.body.id]));
    const saved = await api(`/products/${brackets.body.id}`, {
      method: 'PUT',
      form: cleared,
      cookie: adminCookie,
    });

    expect(saved.status).toBe(200);
    expect(saved.body.is_component).toBe(0);
    expect(saved.body.component_ids).toEqual([fascia.body.id]);
    expect(saved.body.removed_declarations).toBe(1);
  });
});

describe('Preview guard on POST/PUT /api/products (#5)', () => {
  it('rejects empty materials with 400 unless saveAsPreview is explicit — on create and on edit', async () => {
    const adminCookie = await login('admin', 'admin');

    // Create with no material types and no flag: refused, so a non-UI client cannot
    // silently create a Preview.
    const form = new FormData();
    form.append('name', 'Bare Product');
    form.append('materials', JSON.stringify([]));
    const rejected = await api('/products', { method: 'POST', form, cookie: adminCookie });
    expect(rejected.status).toBe(400);
    expect(rejected.body.error).toMatch(/preview/i);

    // Create with the explicit flag (multipart form): accepted, and saved as a Preview.
    const previewForm = new FormData();
    previewForm.append('name', 'Bare Product');
    previewForm.append('materials', JSON.stringify([]));
    previewForm.append('saveAsPreview', 'true');
    const created = await api('/products', { method: 'POST', form: previewForm, cookie: adminCookie });
    expect(created.status).toBe(201);
    expect(created.body.materials).toEqual([]);
    const productId = created.body.id as number;

    // A JSON client sends the same flag as a boolean.
    const jsonCreated = await api('/products', {
      method: 'POST',
      cookie: adminCookie,
      body: { name: 'Bare JSON Product', materials: [], saveAsPreview: true },
    });
    expect(jsonCreated.status).toBe(201);
    expect(jsonCreated.body.materials).toEqual([]);

    // Edit: give the product a material type...
    const withMat = new FormData();
    withMat.append('name', 'Bare Product');
    withMat.append('materials', JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 500 }]));
    const edited = await api(`/products/${productId}`, { method: 'PUT', form: withMat, cookie: adminCookie });
    expect(edited.status).toBe(200);
    expect(edited.body.materials).toHaveLength(1);

    // ...then remove every material type without the flag: refused (no silent demotion)...
    const stripForm = new FormData();
    stripForm.append('name', 'Bare Product');
    stripForm.append('materials', JSON.stringify([]));
    const stripped = await api(`/products/${productId}`, { method: 'PUT', form: stripForm, cookie: adminCookie });
    expect(stripped.status).toBe(400);
    expect(stripped.body.error).toMatch(/preview/i);

    // ...and with the flag: accepted, demoted to a Preview.
    const stripPreview = new FormData();
    stripPreview.append('name', 'Bare Product');
    stripPreview.append('materials', JSON.stringify([]));
    stripPreview.append('saveAsPreview', 'true');
    const demoted = await api(`/products/${productId}`, { method: 'PUT', form: stripPreview, cookie: adminCookie });
    expect(demoted.status).toBe(200);
    expect(demoted.body.materials).toEqual([]);
  });
});

describe('Colors offered on a Product', () => {
  async function createColor(cookie: string, name: string, hex: string): Promise<number> {
    const res = await api('/colors', {
      method: 'POST',
      body: { name, hex_code: hex },
      cookie,
    });
    expect(res.status).toBe(201);
    return res.body.id as number;
  }

  it('saves the Colors a Product offers and reads them back with the switch', async () => {
    const adminCookie = await login('admin', 'admin');
    const white = await createColor(adminCookie, 'White', '#ffffff');
    const bronze = await createColor(adminCookie, 'Bronze', '#8c7853');

    const form = new FormData();
    form.append('name', 'Soffit');
    form.append('materials', JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 600 }]));
    form.append('all_colors', 'false');
    form.append('colors', JSON.stringify([bronze, white]));
    const created = await api('/products', { method: 'POST', form, cookie: adminCookie });

    expect(created.status).toBe(201);
    expect(created.body.all_colors).toBe(0);
    expect(created.body.color_ids).toEqual([bronze, white]);

    // The read the Products table and the quote both use carries the offer on every row.
    const listed = await api('/products', { cookie: adminCookie });
    const row = (listed.body as Array<{ id: number; all_colors: number; color_ids: number[] }>).find(
      (p) => p.id === created.body.id
    );
    expect(row?.all_colors).toBe(0);
    expect(row?.color_ids).toEqual([bronze, white]);
  });

  it('turns the switch on without losing the Colors already curated', async () => {
    const adminCookie = await login('admin', 'admin');
    const charcoal = await createColor(adminCookie, 'Charcoal', '#333333');

    const form = new FormData();
    form.append('name', 'Fascia');
    form.append('materials', JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 900 }]));
    form.append('all_colors', 'false');
    form.append('colors', JSON.stringify([charcoal]));
    const created = await api('/products', { method: 'POST', form, cookie: adminCookie });
    expect(created.status).toBe(201);

    const switched = new FormData();
    switched.append('name', 'Fascia');
    switched.append('materials', JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 900 }]));
    switched.append('all_colors', 'true');
    switched.append('colors', JSON.stringify([charcoal]));
    const updated = await api(`/products/${created.body.id}`, {
      method: 'PUT',
      form: switched,
      cookie: adminCookie,
    });

    expect(updated.status).toBe(200);
    expect(updated.body.all_colors).toBe(1);
    expect(updated.body.color_ids).toEqual([charcoal]);
  });

  it('refuses a Color the catalog does not hold', async () => {
    const adminCookie = await login('admin', 'admin');
    const form = new FormData();
    form.append('name', 'Trim');
    form.append('materials', JSON.stringify([{ name: 'Metal', price_per_lf_cents: 800 }]));
    form.append('all_colors', 'false');
    form.append('colors', JSON.stringify([999_999]));
    const refused = await api('/products', { method: 'POST', form, cookie: adminCookie });

    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe('Color #999999 is not in the catalog.');
  });
});

describe('the Unit a Product is sold in (ADR-0011)', () => {
  /** Creates a Product with one Material Type, sending the fields given as they are. */
  async function createProduct(
    cookie: string,
    fields: Record<string, string>
  ): Promise<{ status: number; body: any }> {
    const form = new FormData();
    form.append('name', fields.name ?? 'Fascia');
    form.append(
      'materials',
      fields.materials ?? JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 500 }])
    );
    for (const [key, value] of Object.entries(fields)) {
      if (key !== 'name' && key !== 'materials') form.append(key, value);
    }
    return api('/products', { method: 'POST', form, cookie });
  }

  it('saves the Unit chosen, returns it, and lets it be changed later', async () => {
    const adminCookie = await login('admin', 'admin');
    const created = await createProduct(adminCookie, { name: 'Brackets', unit: 'qty' });
    expect(created.status).toBe(201);
    expect(created.body.unit).toBe('qty');

    // The read the quote builds its rows from carries the Unit on every Product.
    const listed = await api('/products', { cookie: adminCookie });
    const row = (listed.body as Array<{ id: number; unit: string }>).find(
      (p) => p.id === created.body.id
    );
    expect(row?.unit).toBe('qty');

    // A Product that starts selling by weight stays the same Product (GLOSSARY).
    const edit = new FormData();
    edit.append('name', 'Brackets');
    edit.append('materials', JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 500 }]));
    edit.append('unit', 'lf');
    const updated = await api(`/products/${created.body.id}`, {
      method: 'PUT',
      form: edit,
      cookie: adminCookie,
    });
    expect(updated.status).toBe(200);
    expect(updated.body.unit).toBe('lf');
  });

  it('takes pounds on an edited Product, so one that starts selling by weight keeps its id', async () => {
    const adminCookie = await login('admin', 'admin');
    const created = await createProduct(adminCookie, { name: 'Steel Plate' });
    expect(created.status).toBe(201);
    expect(created.body.unit).toBe('lf');

    const edit = new FormData();
    edit.append('name', 'Steel Plate');
    edit.append('materials', JSON.stringify([{ name: 'Steel', price_per_lf_cents: 250 }]));
    edit.append('unit', 'lbs');
    const updated = await api(`/products/${created.body.id}`, {
      method: 'PUT',
      form: edit,
      cookie: adminCookie,
    });
    expect(updated.status).toBe(200);
    expect(updated.body.unit).toBe('lbs');

    // What the form reopens on is the stored choice, not a default.
    const listed = await api('/products', { cookie: adminCookie });
    const row = (listed.body as Array<{ id: number; unit: string }>).find(
      (p) => p.id === created.body.id
    );
    expect(row?.unit).toBe('lbs');
  });

  it('sells a Product that names no Unit by the foot, as every Product already does', async () => {
    const adminCookie = await login('admin', 'admin');
    const created = await createProduct(adminCookie, { name: 'Downpipes' });
    expect(created.status).toBe(201);
    expect(created.body.unit).toBe('lf');

    // A blank form value says nothing either, and means the same thing.
    const blank = await createProduct(adminCookie, { name: 'Soffit', unit: '' });
    expect(blank.status).toBe(201);
    expect(blank.body.unit).toBe('lf');
  });

  it('refuses a Unit the app does not sell in, without saving the Product', async () => {
    const adminCookie = await login('admin', 'admin');
    const refused = await createProduct(adminCookie, { name: 'Trim', unit: 'inches' });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe(
      'The product unit must be Linear feet, Pieces, Pounds, or none at all.'
    );

    const listed = await api('/products', { cookie: adminCookie });
    expect(
      (listed.body as Array<{ name: string }>).some((product) => product.name === 'Trim')
    ).toBe(false);
  });

  it('records the choice that is no Unit at all: the Product is Fixed Price', async () => {
    const adminCookie = await login('admin', 'admin');
    const created = await createProduct(adminCookie, { name: 'Site Visit', unit: 'none' });
    expect(created.status).toBe(201);
    // The catalog records that there is no Unit, so the form reads a choice, not a blank.
    expect(created.body.unit).toBeNull();

    const listed = await api('/products', { cookie: adminCookie });
    const row = (listed.body as Array<{ id: number; unit: string | null }>).find(
      (p) => p.id === created.body.id
    );
    expect(row?.unit).toBeNull();

    // Saving the Product again without touching its Unit leaves it Fixed Price.
    const edit = new FormData();
    edit.append('name', 'Site Visit');
    edit.append('materials', JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 500 }]));
    edit.append('unit', 'none');
    const kept = await api(`/products/${created.body.id}`, {
      method: 'PUT',
      form: edit,
      cookie: adminCookie,
    });
    expect(kept.status).toBe(200);
    expect(kept.body.unit).toBeNull();

    // And a Product that starts selling by the foot stays the same Product (GLOSSARY).
    edit.set('unit', 'lf');
    const measured = await api(`/products/${created.body.id}`, {
      method: 'PUT',
      form: edit,
      cookie: adminCookie,
    });
    expect(measured.status).toBe(200);
    expect(measured.body.unit).toBe('lf');
  });

  it('keeps a Product sold by the foot when a payload names no Unit at all', async () => {
    const adminCookie = await login('admin', 'admin');
    // Nothing becomes Fixed Price by a field being left out — a JSON client that says nothing,
    // or says null, still records the foot every Product recorded before the choice carries.
    const created = await api('/products', {
      method: 'POST',
      body: {
        name: 'Delivery',
        unit: null,
        materials: [{ name: 'Flat', price_per_lf_cents: 4000 }],
      },
      cookie: adminCookie,
    });
    expect(created.status).toBe(201);
    expect(created.body.unit).toBe('lf');

    const silent = await api('/products', {
      method: 'POST',
      body: { name: 'Silent', materials: [{ name: 'Flat', price_per_lf_cents: 4000 }] },
      cookie: adminCookie,
    });
    expect(silent.status).toBe(201);
    expect(silent.body.unit).toBe('lf');
  });
});
