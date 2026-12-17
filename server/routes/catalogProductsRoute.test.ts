// Integration test for the Preview guard on POST/PUT /api/products (#5): saving a
// product with no material types is only accepted when the request explicitly carries
// saveAsPreview — a non-UI client cannot silently create or demote to a Preview. Served by the
// real auth + catalog routers on an ephemeral port.

import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { startTestApp } from './testServer.ts';

const { api, apiBuffer, login, getDb, dataDir } = await startTestApp({
  label: 'adelco-products-route-',
  routers: async () => {
    const { createCatalogRouter } = await import('./catalogRoutes.ts');
    return [createCatalogRouter()];
  },
});

// The sentence a file that is not a photo is refused in, on every catalog card: written here as
// a literal, so a card that answers in words of its own is caught rather than agreeing with itself.
const IMAGE_TYPE_REFUSAL = 'Only valid PNG, JPEG, WebP or GIF images are allowed.';

/** The files the throwaway data directory holds in the folder a Product's photo lands in. */
function productImageFiles(): string[] {
  const dir = path.join(dataDir, 'images', 'products');
  return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
}

/** A PNG the picker accepts; the stored file is a thumbnail of it. */
async function pngBytes(width = 8, height = 8): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 8, g: 64, b: 145 } } })
    .png()
    .toBuffer();
}

/** The fields every Product save sends, and the ones a case adds to them. */
function productForm(name: string, extra: Record<string, string> = {}): FormData {
  const form = new FormData();
  form.append('name', name);
  form.append('materials', JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 1200 }]));
  for (const [key, value] of Object.entries(extra)) form.append(key, value);
  return form;
}

/** The same save, with a file attached to the photo field the panel submits. */
function withPhoto(form: FormData, bytes: Buffer, type = 'image/png'): FormData {
  form.append('image', new Blob([Uint8Array.from(bytes)], { type }), 'photo');
  return form;
}

/** The Products the catalog holds, read through the endpoint the table reads. */
async function listedProducts(cookie: string): Promise<any[]> {
  return (await api('/products', { cookie })).body;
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
      'The product unit must be Linear feet, Square feet, Pieces, Pounds, or none at all.'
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
    // Nothing becomes Fixed Price by a field being left out: a JSON client that names no Unit
    // records the foot every Product recorded before the choice carries.
    const silent = await api('/products', {
      method: 'POST',
      body: { name: 'Silent', materials: [{ name: 'Flat', price_per_lf_cents: 4000 }] },
      cookie: adminCookie,
    });
    expect(silent.status).toBe(201);
    expect(silent.body.unit).toBe('lf');

    // An edit is read the same way: naming no Unit records the foot rather than leaving the
    // recorded one alone. It is why a client that read a Fixed Price Product has to send the
    // null back — the panel always sends the field whole, so it never lands here.
    const edit = new FormData();
    edit.append('name', 'Silent');
    edit.append('materials', JSON.stringify([{ name: 'Flat', price_per_lf_cents: 4000 }]));
    const kept = await api(`/products/${silent.body.id}`, {
      method: 'PUT',
      form: edit,
      cookie: adminCookie,
    });
    expect(kept.status).toBe(200);
    expect(kept.body.unit).toBe('lf');
  });

  it('reads a Unit the payload sent as null as Fixed Price, not as a field left out', async () => {
    const adminCookie = await login('admin', 'admin');
    // Null is the value a read gives for a Fixed Price Product, not the absence of an answer:
    // a client that sends it is choosing Fixed Price, and the price stays charged once.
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
    expect(created.body.unit).toBeNull();
  });

  it('keeps a Fixed Price Product Fixed Price when a client sends back the body a read gave it', async () => {
    const adminCookie = await login('admin', 'admin');
    const created = await api('/products', {
      method: 'POST',
      body: {
        name: 'Site Visit',
        unit: 'none',
        materials: [{ name: 'Flat', price_per_lf_cents: 45000 }],
      },
      cookie: adminCookie,
    });
    expect(created.status).toBe(201);
    expect(created.body.unit).toBeNull();

    // The read a client builds its edit form from carries no Unit at all for this Product.
    const read = (await listedProducts(adminCookie)).find(
      (product) => product.id === created.body.id
    );
    expect(read?.unit).toBeNull();

    // Sending that same body back is the client choosing Fixed Price again, so nothing changes.
    const roundTripped = await api(`/products/${created.body.id}`, {
      method: 'PUT',
      body: { name: read?.name, unit: read?.unit, materials: read?.materials },
      cookie: adminCookie,
    });
    expect(roundTripped.status).toBe(200);
    expect(roundTripped.body.unit).toBeNull();
    // And the figure it charges is still the one charged once, not one per foot.
    expect(roundTripped.body.materials[0].price_per_lf_cents).toBe(45000);
  });
});

describe("the photo a Product carries", () => {
  // Every case starts with no photo on disk, so a file one case leaves is nobody else's.
  beforeEach(() => {
    for (const name of productImageFiles()) {
      fs.rmSync(path.join(dataDir, 'images', 'products', name), { force: true });
    }
  });

  it('is refused in the words a Service refuses one, not as an unexpected error', async () => {
    const adminCookie = await login('admin', 'admin');
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    // A PDF wears a mimetype the photo field does not take, and the refusal says which it does.
    const refused = await api('/products', {
      method: 'POST',
      form: withPhoto(productForm('Paper Catalog'), Buffer.from('%PDF-1.7\n'), 'application/pdf'),
      cookie: adminCookie,
    });
    logged.mockRestore();

    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe(IMAGE_TYPE_REFUSAL);
    // The seller can act on a sentence about the file; a 500 tells them nothing.
    expect(logged).not.toHaveBeenCalled();
    expect((await listedProducts(adminCookie)).map((p) => p.name)).not.toContain('Paper Catalog');
    expect(productImageFiles()).toEqual([]);
  });

  it('is refused by the decoder when its header claims more than its bytes deliver', async () => {
    const adminCookie = await login('admin', 'admin');
    // The magic bytes of a PNG, and then nothing a decoder can read: the header is the client's
    // claim, and only the decoder knows whether the claim holds.
    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const unreadable = Buffer.concat([pngHeader, Buffer.alloc(256, 0x7a)]);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

    const refused = await api('/products', {
      method: 'POST',
      form: withPhoto(productForm('Unreadable Tile'), unreadable),
      cookie: adminCookie,
    });
    logged.mockRestore();

    // Refused by the kinds that would have been read — not by "check the uploaded image", which
    // names no fault the seller can act on.
    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe(IMAGE_TYPE_REFUSAL);
    expect(logged).not.toHaveBeenCalled();
    expect(productImageFiles()).toEqual([]);
    expect((await listedProducts(adminCookie)).map((p) => p.name)).not.toContain('Unreadable Tile');
  });

  it('is refused on an edit in the same sentence, and the Product keeps the photo it had', async () => {
    const adminCookie = await login('admin', 'admin');
    const created = await api('/products', {
      method: 'POST',
      form: withPhoto(productForm('Fascia Kit'), await pngBytes()),
      cookie: adminCookie,
    });
    expect(created.status).toBe(201);
    const keptPath = created.body.image_path as string;

    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const refused = await api(`/products/${created.body.id}`, {
      method: 'PUT',
      form: withPhoto(productForm('Fascia Kit'), Buffer.from('%PDF-1.7\n'), 'application/pdf'),
      cookie: adminCookie,
    });
    logged.mockRestore();

    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe(IMAGE_TYPE_REFUSAL);
    expect(logged).not.toHaveBeenCalled();
    // One row, one photo: the file the save already had is still the file the row names.
    expect(productImageFiles()).toEqual([path.basename(keptPath)]);
    const row = (await listedProducts(adminCookie)).find((p) => p.id === created.body.id);
    expect(row.image_path).toBe(keptPath);
  });

  it('leaves no file behind when the Color it offers is not in the catalog', async () => {
    const adminCookie = await login('admin', 'admin');
    // The refusal fires inside the save's transaction, after the photo is already on disk: the
    // file the save wrote belongs to a row that was never written, so it leaves with the save.
    const form = withPhoto(productForm('Orphan Tile'), await pngBytes());
    form.append('all_colors', 'false');
    form.append('colors', JSON.stringify([999_991]));

    const refused = await api('/products', { method: 'POST', form, cookie: adminCookie });

    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe('Color #999991 is not in the catalog.');
    expect(productImageFiles()).toEqual([]);
    expect((await listedProducts(adminCookie)).map((p) => p.name)).not.toContain('Orphan Tile');
  });

  it('is refused above the weight a photo may be, in the sentence that names the weight', async () => {
    const adminCookie = await login('admin', 'admin');
    const tooLarge = Buffer.concat([await pngBytes(), Buffer.alloc(11 * 1024 * 1024)]);

    const refused = await api('/products', {
      method: 'POST',
      form: withPhoto(productForm('Heavy Tile'), tooLarge),
      cookie: adminCookie,
    });

    // The same `400` and the same sentence as on a Service: the card does not answer an over-size
    // photo with a status of its own.
    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe('The image is too large: a photo must be 10 MB or smaller.');
    expect(productImageFiles()).toEqual([]);
    expect((await listedProducts(adminCookie)).map((p) => p.name)).not.toContain('Heavy Tile');
  });

  it('is refused as a second file, naming the one photo the field holds', async () => {
    const adminCookie = await login('admin', 'admin');
    const form = withPhoto(productForm('Two Photos'), await pngBytes());
    form.append('image', new Blob([Uint8Array.from(await pngBytes())], { type: 'image/png' }), 'second');

    const refused = await api('/products', { method: 'POST', form, cookie: adminCookie });

    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe('Attach one image file: a PNG, JPEG, WebP or GIF.');
    expect(productImageFiles()).toEqual([]);
  });

  it('is refused before any file is written when the Component it declares is not marked as one', async () => {
    const adminCookie = await login('admin', 'admin');
    // The third of the three refused saves, and the only one whose refusal needs no cleanup: the
    // declaration is read before the photo reaches the disk, so nothing is written to remove.
    const form = withPhoto(productForm('Kit With Ghost'), await pngBytes());
    form.append('components', JSON.stringify([999_993]));

    const refused = await api('/products', { method: 'POST', form, cookie: adminCookie });

    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe(
      'Product #999993 is not marked as a component, so it cannot be included in another product.'
    );
    expect(productImageFiles()).toEqual([]);
    expect((await listedProducts(adminCookie)).map((p) => p.name)).not.toContain('Kit With Ghost');
  });

  it('leaves no file behind when the Product is deleted', async () => {
    const adminCookie = await login('admin', 'admin');
    const created = await api('/products', {
      method: 'POST',
      form: withPhoto(productForm('Spotlight'), await pngBytes()),
      cookie: adminCookie,
    });
    expect(created.status).toBe(201);
    expect(productImageFiles()).toEqual([path.basename(created.body.image_path)]);

    const deleted = await api(`/products/${created.body.id}`, { method: 'DELETE', cookie: adminCookie });

    expect(deleted.status).toBe(200);
    expect(productImageFiles()).toEqual([]);
  });

  it('leaves no new file behind when an edit fails for a fault it has no sentence for', async () => {
    const adminCookie = await login('admin', 'admin');
    const created = await api('/products', {
      method: 'POST',
      form: withPhoto(productForm('Gutter Run'), await pngBytes()),
      cookie: adminCookie,
    });
    expect(created.status).toBe(201);
    const keptPath = created.body.image_path as string;

    // A fault the card answers generically rather than by name: the row cannot be written at all.
    // Raised from the database so the save fails where a real one does — after the photo is on
    // disk and inside the transaction that would have named it.
    const db = getDb();
    db.exec(
      "CREATE TRIGGER refuse_product_update BEFORE UPDATE ON metal_products BEGIN SELECT RAISE(ABORT, 'the row will not take the write'); END"
    );
    let failed: Awaited<ReturnType<typeof api>>;
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      failed = await api(`/products/${created.body.id}`, {
        method: 'PUT',
        form: withPhoto(productForm('Gutter Run'), await pngBytes()),
        cookie: adminCookie,
      });
    } finally {
      // Lifted however the request ends: a trigger left standing would abort every later Product
      // edit in this suite, and a spy left standing would silence the ones after it.
      logged.mockRestore();
      db.exec('DROP TRIGGER refuse_product_update');
    }

    expect(failed.status).toBe(400);
    expect(failed.body.error).toBe(
      'Failed to update product. Please check the uploaded image and try again.'
    );
    // The row never changed, and the photo this save wrote left with it: the one file on disk is
    // the one the row already named.
    expect(productImageFiles()).toEqual([path.basename(keptPath)]);
    const row = (await listedProducts(adminCookie)).find((p) => p.id === created.body.id);
    expect(row.image_path).toBe(keptPath);
  });

  it('leaves no new file behind when an edit is refused for a Color', async () => {
    const adminCookie = await login('admin', 'admin');
    const created = await api('/products', {
      method: 'POST',
      form: withPhoto(productForm('Downpipe'), await pngBytes()),
      cookie: adminCookie,
    });
    expect(created.status).toBe(201);
    const keptPath = created.body.image_path as string;

    const form = withPhoto(productForm('Downpipe'), await pngBytes());
    form.append('all_colors', 'false');
    form.append('colors', JSON.stringify([999_992]));
    const refused = await api(`/products/${created.body.id}`, {
      method: 'PUT',
      form,
      cookie: adminCookie,
    });

    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe('Color #999992 is not in the catalog.');
    // One row, one photo: the declaration refusal — the one an edit now answers in its single
    // catch — leaves the file this save wrote, and takes nothing else.
    expect(productImageFiles()).toEqual([path.basename(keptPath)]);
    const row = (await listedProducts(adminCookie)).find((p) => p.id === created.body.id);
    expect(row.image_path).toBe(keptPath);
  });

  it('is stored as a thumbnail, replaced by a second upload, and served back to the card', async () => {
    const adminCookie = await login('admin', 'admin');
    const created = await api('/products', {
      method: 'POST',
      form: withPhoto(productForm('Storefront Tile'), await pngBytes(600, 400)),
      cookie: adminCookie,
    });

    expect(created.status).toBe(201);
    expect(created.body.image_path).toMatch(/^products\/[\w.-]+\.png$/);
    // What lands on disk is the thumbnail the card draws, not the upload itself.
    const stored = path.join(dataDir, 'images', created.body.image_path);
    const meta = await sharp(stored).metadata();
    expect([meta.width, meta.height]).toEqual([128, 128]);
    const served = await apiBuffer(`/images/${created.body.image_path}`, adminCookie);
    expect(served.status).toBe(200);
    expect(served.contentType).toContain('image/png');

    const replaced = await api(`/products/${created.body.id}`, {
      method: 'PUT',
      form: withPhoto(productForm('Storefront Tile'), await pngBytes(8, 8)),
      cookie: adminCookie,
    });

    expect(replaced.status).toBe(200);
    expect(replaced.body.image_path).not.toBe(created.body.image_path);
    // One row, one photo: the file the first upload left is gone, not orphaned beside the new one.
    expect(productImageFiles()).toEqual([path.basename(replaced.body.image_path)]);
    const reServed = await apiBuffer(`/images/${replaced.body.image_path}`, adminCookie);
    expect(reServed.status).toBe(200);
  });
});
