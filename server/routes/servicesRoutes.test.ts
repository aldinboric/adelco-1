// Integration test for the Services router: the catalog's second card is served by a router of
// its own (ADR-0018), beside the products router, under the same session and permission gates.
// What a caller sees is what these tests read — a status, a row, a refusal's sentence — and
// never the SQL underneath.

import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import { printedText } from '../testPdfText.ts';
import { startTestApp } from './testServer.ts';

const { api, apiBuffer, login, getDb, dataDir } = await startTestApp({
  label: 'adelco-services-route-',
  routers: async () => {
    const { createServicesRouter } = await import('./servicesRoutes.ts');
    return [createServicesRouter()];
  },
});

// Every test starts on an empty Services table, so a case says only what it is about. The
// Charges leave with their Service, and so does the photo.
beforeEach(() => {
  getDb().prepare('DELETE FROM services').run();
  for (const name of serviceImageFiles()) {
    fs.rmSync(path.join(dataDir, 'images', 'services', name), { force: true });
  }
});

/** The files the throwaway data directory holds in the folder a Service's photo lands in. */
function serviceImageFiles(): string[] {
  const dir = path.join(dataDir, 'images', 'services');
  return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
}

/** A PNG the size the panel accepts, since the stored file is a thumbnail of it. */
async function pngBytes(width = 600, height = 400): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 8, g: 64, b: 145 } } })
    .png()
    .toBuffer();
}

/** Saves a Service through the multipart endpoint the panel uses. */
async function saveService(cookie: string, fields: Record<string, string>, path = '') {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  return api(`/services${path}`, { method: path ? 'PUT' : 'POST', form, cookie });
}

/** The same save, with a photo file attached to it. */
async function saveServiceWithImage(
  cookie: string,
  fields: Record<string, string>,
  bytes: Buffer,
  path = '',
  type = 'image/png'
) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  form.append('image', new Blob([Uint8Array.from(bytes)], { type }), 'photo.png');
  return api(`/services${path}`, { method: path ? 'PUT' : 'POST', form, cookie });
}

const gardenCleanup = {
  name: 'Garden Cleanup',
  type: 'inclusive',
  unit: 'ea',
  price_cents: '6000',
};

describe('an Each service, saved with one Price', () => {
  it('is stored and read back as the row the card draws', async () => {
    const cookie = await login('admin', 'admin');
    const created = await saveService(cookie, gardenCleanup);

    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      name: 'Garden Cleanup',
      type: 'inclusive',
      unit: 'ea',
      price_cents: 6000,
      is_available: 1,
      image_path: null,
      // An Each service carries no Charges at all: its amount is the row's own figure.
      charges: [],
    });

    const listed = await api('/services', { cookie });
    expect(listed.status).toBe(200);
    const rows = listed.body as Array<{ id: number; name: string; price_cents: number }>;
    expect(rows.find((row) => row.id === created.body.id)).toMatchObject({
      name: 'Garden Cleanup',
      price_cents: 6000,
    });
  });

  it('accepts $0.00 as an amount, and stores it as zero', async () => {
    const cookie = await login('admin', 'admin');
    const free = await saveService(cookie, {
      name: 'Free Estimate',
      type: 'inclusive',
      unit: 'ea',
      price_cents: '0',
    });

    expect(free.status).toBe(201);
    expect(free.body.price_cents).toBe(0);
  });

  it('refuses a negative amount', async () => {
    const cookie = await login('admin', 'admin');
    const refused = await saveService(cookie, {
      name: 'Discounted Cleanup',
      type: 'inclusive',
      unit: 'ea',
      price_cents: '-500',
    });

    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatch(/price/i);
  });

  it('refuses an empty name', async () => {
    const cookie = await login('admin', 'admin');
    const refused = await saveService(cookie, { ...gardenCleanup, name: '   ' });

    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe('Service name is required.');
  });

  it('refuses a measure the card cannot offer for its Type, and a Type it does not have', async () => {
    const cookie = await login('admin', 'admin');

    // A Labor service buys hours alone, so a square-foot amount is refused, not corrected.
    const laborAtArea = await saveService(cookie, {
      name: 'Pressure Washing',
      type: 'labor',
      unit: 'sf',
      price_cents: '28000',
    });
    expect(laborAtArea.status).toBe(400);
    expect(laborAtArea.body.error).toContain('Worker-hour');

    // An All-inclusive job is charged by what it measures: the hour is not one of them.
    const inclusiveAtHours = await saveService(cookie, {
      name: 'Fascia Install',
      type: 'inclusive',
      unit: 'wh',
      price_cents: '9000',
    });
    expect(inclusiveAtHours.status).toBe(400);
    expect(inclusiveAtHours.body.error).toContain('Each');

    // A Product's measures are not a Service's: pieces and pounds buy goods, not work.
    for (const unit of ['qty', 'lbs', 'hour']) {
      const refused = await saveService(cookie, { ...gardenCleanup, unit });
      expect(refused.status, unit).toBe(400);
    }

    const refusedType = await saveService(cookie, { ...gardenCleanup, type: 'turnkey' });
    expect(refusedType.status).toBe(400);
    expect(refusedType.body.error).toBe('The service type must be All-inclusive or Labor.');

    // Nothing was written by any of the refusals.
    const listed = await api('/services', { cookie });
    expect((listed.body as unknown[]).length).toBe(0);
  });

  it('refuses a Price on a service charged by a measure', async () => {
    const cookie = await login('admin', 'admin');
    const refused = await saveService(cookie, {
      name: 'Pressure Washing',
      type: 'inclusive',
      unit: 'sf',
      price_cents: '15000',
      saveAsPreview: 'true',
    });

    expect(refused.status).toBe(400);
    // The sentence names the measure, so the seller knows which field cannot hold an amount.
    expect(refused.body.error).toMatch(/square feet/i);
    expect(refused.body.error).toMatch(/no price/i);
  });
});

describe('a Service with nothing to bill with', () => {
  it('is refused unless the request confirms the Preview', async () => {
    const cookie = await login('admin', 'admin');
    const refused = await saveService(cookie, {
      name: 'Spring Cleanup',
      type: 'inclusive',
      unit: 'ea',
    });

    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatch(/Preview/);
    expect((await api('/services', { cookie })).body).toEqual([]);
  });

  it('is saved when the request confirms it, and reads as a Preview from what it holds', async () => {
    const cookie = await login('admin', 'admin');
    const saved = await saveService(cookie, {
      name: 'Spring Cleanup',
      type: 'inclusive',
      unit: 'ea',
      saveAsPreview: 'true',
    });

    expect(saved.status).toBe(201);
    expect(saved.body.price_cents).toBeNull();
    expect(saved.body.charges).toEqual([]);
  });

  it('holds a service charged by a measure as a Preview, since nothing bills yet', async () => {
    const cookie = await login('admin', 'admin');
    const saved = await saveService(cookie, {
      name: 'Gutter Cleaning',
      type: 'inclusive',
      unit: 'lf',
      saveAsPreview: 'true',
    });

    expect(saved.status).toBe(201);
    expect(saved.body).toMatchObject({ unit: 'lf', price_cents: null, charges: [] });
  });
});

describe('editing a Service', () => {
  it('renames it, re-types it, and answers 404 for one the catalog does not hold', async () => {
    const cookie = await login('admin', 'admin');
    const created = await saveService(cookie, gardenCleanup);

    const edited = await saveService(
      cookie,
      { name: 'Garden Tidy', type: 'labor', unit: 'wh', saveAsPreview: 'true' },
      `/${created.body.id}`
    );
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ name: 'Garden Tidy', type: 'labor', unit: 'wh' });

    const missing = await saveService(cookie, gardenCleanup, '/9999');
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe('Service not found.');
  });

  it('numbers a service by its row, which the card reads in the order it draws', async () => {
    const cookie = await login('admin', 'admin');
    const first = await saveService(cookie, { ...gardenCleanup, name: 'Cleanup' });
    const second = await saveService(cookie, { ...gardenCleanup, name: 'Mowing' });

    const listed = await api('/services', { cookie });
    expect((listed.body as Array<{ id: number }>).map((row) => row.id)).toEqual([
      first.body.id,
      second.body.id,
    ]);
  });
});

describe('the Services table', () => {
  it('hides a service as Unavailable without deleting it', async () => {
    const cookie = await login('admin', 'admin');
    const created = await saveService(cookie, gardenCleanup);

    const hidden = await api(`/services/${created.body.id}/availability`, {
      method: 'PATCH',
      cookie,
      body: { is_available: false },
    });
    expect(hidden.status).toBe(200);
    expect(hidden.body.is_available).toBe(0);

    const listed = await api('/services', { cookie });
    expect((listed.body as Array<{ is_available: number }>)[0].is_available).toBe(0);

    const shown = await api(`/services/${created.body.id}/availability`, {
      method: 'PATCH',
      cookie,
      body: { is_available: true },
    });
    expect(shown.body.is_available).toBe(1);
  });

  it('keeps the order the seller dragged, across a reload', async () => {
    const cookie = await login('admin', 'admin');
    const a = await saveService(cookie, { ...gardenCleanup, name: 'Cleanup' });
    const b = await saveService(cookie, { ...gardenCleanup, name: 'Mowing' });
    const c = await saveService(cookie, { ...gardenCleanup, name: 'Pruning' });

    const dragged = [c.body.id, a.body.id, b.body.id];
    const saved = await api('/services/reorder', {
      method: 'PATCH',
      cookie,
      body: { ids: dragged },
    });
    expect(saved.status).toBe(200);

    const reloaded = await api('/services', { cookie });
    expect((reloaded.body as Array<{ name: string }>).map((row) => row.name)).toEqual([
      'Pruning',
      'Cleanup',
      'Mowing',
    ]);
  });

  it('refuses an order that does not name every service exactly once', async () => {
    const cookie = await login('admin', 'admin');
    const a = await saveService(cookie, { ...gardenCleanup, name: 'Cleanup' });
    await saveService(cookie, { ...gardenCleanup, name: 'Mowing' });

    const refused = await api('/services/reorder', {
      method: 'PATCH',
      cookie,
      body: { ids: [a.body.id] },
    });
    expect(refused.status).toBe(400);
  });

  it('deletes a service, and nothing else', async () => {
    const cookie = await login('admin', 'admin');
    const doomed = await saveService(cookie, { ...gardenCleanup, name: 'Doomed' });
    const kept = await saveService(cookie, { ...gardenCleanup, name: 'Kept' });

    const deleted = await api(`/services/${doomed.body.id}`, { method: 'DELETE', cookie });
    expect(deleted.status).toBe(200);
    expect(deleted.body).toEqual({ deleted: true });
    expect((await api('/services', { cookie })).body).toEqual([
      expect.objectContaining({ id: kept.body.id, name: 'Kept' }),
    ]);

    const again = await api(`/services/${doomed.body.id}`, { method: 'DELETE', cookie });
    expect(again.status).toBe(404);
  });
});

describe('who may reach the Services card', () => {
  /** Creates a regular user holding exactly the permissions named, and signs in. */
  async function userGranted(
    username: string,
    permissions: Record<string, boolean>
  ): Promise<string> {
    const adminCookie = await login('admin', 'admin');
    const created = await api('/admin/users', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        username,
        display_name: 'Catalog Staff',
        password: 'staff-password-123',
        role: 'user',
        permissions,
      },
    });
    expect(created.status).toBe(201);
    return login(username, 'staff-password-123');
  }

  it('gives a regular user both Services modules by default', async () => {
    const adminCookie = await login('admin', 'admin');
    const created = await api('/admin/users', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        username: 'default-staff',
        display_name: 'Default Staff',
        password: 'default-password-123',
        role: 'user',
      },
    });
    expect(created.status).toBe(201);
    expect(created.body.permissions).toMatchObject({
      services_view: true,
      services_manage: true,
    });
  });

  it('turns Manage into View, so no account edits work it cannot see', async () => {
    const adminCookie = await login('admin', 'admin');
    const created = await api('/admin/users', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        username: 'services-editor',
        display_name: 'Services Editor',
        password: 'editor-password-123',
        role: 'user',
        permissions: { services_manage: true, services_view: false },
      },
    });
    expect(created.status).toBe(201);
    expect(created.body.permissions.services_view).toBe(true);

    // And such a user may save work.
    const cookie = await login('services-editor', 'editor-password-123');
    expect((await saveService(cookie, gardenCleanup)).status).toBe(201);
  });

  it('shows nothing to a user who may neither see the card nor quote, and lets them nothing else either', async () => {
    const cookie = await userGranted('no-services-staff', {
      services_view: false,
      services_manage: false,
      customer_quote: false,
      products_view: true,
    });

    expect((await api('/services', { cookie })).status).toBe(403);
    expect((await saveService(cookie, gardenCleanup)).status).toBe(403);
  });

  it('lets a seller who may quote read the list, as the products list does', async () => {
    // The quote's Service picker reads this list, so `customer_quote` opens it — the same pair
    // of permissions `GET /products` answers to. Reading the work is not managing it.
    const cookie = await userGranted('quoter-services', {
      customer_quote: true,
      services_view: false,
      services_manage: false,
    });

    const listed = await api('/services', { cookie });
    expect(listed.status).toBe(200);
    expect(Array.isArray(listed.body)).toBe(true);
    expect((await saveService(cookie, gardenCleanup)).status).toBe(403);
  });

  it('lets a user holding services_view read the card but not change it', async () => {
    const cookie = await userGranted('services-reader', {
      services_view: true,
      services_manage: false,
    });

    expect((await api('/services', { cookie })).status).toBe(200);
    expect((await saveService(cookie, gardenCleanup)).status).toBe(403);
  });

  it('refuses the card to a caller with no session at all', async () => {
    expect((await api('/services')).status).toBe(401);
    expect((await apiBuffer('/services/export/pdf', '')).status).toBe(401);
  });

  it('gates the catalog sheet on exports as well as services_view, as the products sheet is', async () => {
    // A reader of the card who may not take documents away: the sheet is not theirs to print.
    const readerOnly = await userGranted('services-no-exports', {
      services_view: true,
      services_manage: true,
      exports: false,
    });
    expect((await api('/services', { cookie: readerOnly })).status).toBe(200);
    expect((await apiBuffer('/services/export/pdf', readerOnly)).status).toBe(403);

    // A holder of exports without the card it prints is refused the sheet too.
    const exportsOnly = await userGranted('exports-no-services', {
      services_view: false,
      services_manage: false,
      exports: true,
    });
    expect((await apiBuffer('/services/export/pdf', exportsOnly)).status).toBe(403);

    // Both held, and the sheet is theirs.
    const both = await userGranted('services-and-exports', {
      services_view: true,
      services_manage: false,
      exports: true,
    });
    expect((await apiBuffer('/services/export/pdf', both)).status).toBe(200);
  });
});

// The schedule the spec states: a thousand square feet of pressure washing, then fifteen hundred.
const pressureWashingCharges = [
  { ceiling_qty: 1000, price_cents: 15000 },
  { ceiling_qty: 1500, price_cents: 28000 },
];

describe('a service priced by a Charge Schedule', () => {
  const pressureWashing = { name: 'Pressure Washing', type: 'inclusive', unit: 'sf' };

  it('is saved with its Charges, and read back in the order the schedule runs', async () => {
    const cookie = await login('admin', 'admin');
    const created = await saveService(cookie, {
      ...pressureWashing,
      charges: JSON.stringify(pressureWashingCharges),
    });

    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: 'Pressure Washing', unit: 'sf', price_cents: null });
    expect(
      (created.body.charges as Array<{ ceiling_qty: number; price_cents: number }>).map(
        (charge) => [charge.ceiling_qty, charge.price_cents]
      )
    ).toEqual([
      [1000, 15000],
      [1500, 28000],
    ]);

    // What the card draws after a reload is what was saved.
    const listed = await api('/services', { cookie });
    const reloaded = (listed.body as Array<{ id: number; charges: unknown[] }>).find(
      (row) => row.id === created.body.id
    );
    expect(reloaded?.charges).toHaveLength(2);
  });

  it('is one Charge short of a Preview: the first range is the service minimum', async () => {
    const cookie = await login('admin', 'admin');
    const created = await saveService(cookie, {
      ...pressureWashing,
      charges: JSON.stringify([{ ceiling_qty: 1000, price_cents: 15000 }]),
    });

    expect(created.status).toBe(201);
    expect(created.body.charges).toHaveLength(1);
  });

  it('keys a Labor schedule in hours, its amounts per worker', async () => {
    const cookie = await login('admin', 'admin');
    const created = await saveService(cookie, {
      name: 'Two-Hour Callout',
      type: 'labor',
      unit: 'wh',
      charges: JSON.stringify([{ ceiling_qty: 2, price_cents: 20000 }]),
    });

    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ unit: 'wh' });
    expect((created.body.charges as Array<{ ceiling_qty: number }>)[0].ceiling_qty).toBe(2);
  });

  it('replaces the schedule an edit states, rather than adding to it', async () => {
    const cookie = await login('admin', 'admin');
    const created = await saveService(cookie, {
      ...pressureWashing,
      charges: JSON.stringify(pressureWashingCharges),
    });

    const edited = await saveService(
      cookie,
      {
        ...pressureWashing,
        name: 'Pressure Washing (Revised)',
        charges: JSON.stringify([{ ceiling_qty: 1200, price_cents: 16000 }]),
      },
      `/${created.body.id}`
    );

    expect(edited.status).toBe(200);
    expect(
      (edited.body.charges as Array<{ ceiling_qty: number; price_cents: number }>).map(
        (charge) => [charge.ceiling_qty, charge.price_cents]
      )
    ).toEqual([[1200, 16000]]);
  });

  it('leaves no Charge behind a service turned into Each', async () => {
    const cookie = await login('admin', 'admin');
    const created = await saveService(cookie, {
      ...pressureWashing,
      charges: JSON.stringify(pressureWashingCharges),
    });

    const turned = await saveService(
      cookie,
      { ...gardenCleanup, name: 'Pressure Washing' },
      `/${created.body.id}`
    );

    expect(turned.status).toBe(200);
    expect(turned.body).toMatchObject({ unit: 'ea', price_cents: 6000, charges: [] });
  });

  it('refuses an empty schedule on a save that does not confirm a Preview', async () => {
    const cookie = await login('admin', 'admin');
    const refused = await saveService(cookie, { ...pressureWashing, charges: JSON.stringify([]) });

    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatch(/Preview/);
    expect((await api('/services', { cookie })).body).toEqual([]);
  });

  it('refuses a repeated ceiling, a ceiling that does not rise, and one at or below zero', async () => {
    const cookie = await login('admin', 'admin');

    const repeated = await saveService(cookie, {
      ...pressureWashing,
      charges: JSON.stringify([
        { ceiling_qty: 1000, price_cents: 15000 },
        { ceiling_qty: 1000, price_cents: 28000 },
      ]),
    });
    expect(repeated.status).toBe(400);
    expect(repeated.body.error).toMatch(/share a ceiling/i);

    const backwards = await saveService(cookie, {
      ...pressureWashing,
      charges: JSON.stringify([
        { ceiling_qty: 1500, price_cents: 15000 },
        { ceiling_qty: 1400, price_cents: 28000 },
      ]),
    });
    expect(backwards.status).toBe(400);
    expect(backwards.body.error).toMatch(/rise above/i);

    for (const ceiling of [0, -50]) {
      const refused = await saveService(cookie, {
        ...pressureWashing,
        charges: JSON.stringify([{ ceiling_qty: ceiling, price_cents: 15000 }]),
      });
      expect(refused.status, String(ceiling)).toBe(400);
      expect(refused.body.error).toMatch(/above zero/i);
    }

    // None of the refusals wrote anything.
    expect((await api('/services', { cookie })).body).toEqual([]);
  });

  it('refuses a Charge on an Each service, whose amount is its one Price', async () => {
    const cookie = await login('admin', 'admin');
    const refused = await saveService(cookie, {
      ...gardenCleanup,
      charges: JSON.stringify([{ ceiling_qty: 1, price_cents: 6000 }]),
    });

    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatch(/no charges/i);
    expect((await api('/services', { cookie })).body).toEqual([]);
  });
});

describe('a Service photo', () => {
  it('is uploaded with the row, stored as a thumbnail, and read back on the row', async () => {
    const cookie = await login('admin', 'admin');
    const saved = await saveServiceWithImage(cookie, gardenCleanup, await pngBytes());

    expect(saved.status).toBe(201);
    // The row names the file by the folder it sits in, which is the URL the card draws it from.
    expect(saved.body.image_path).toMatch(/^services\/[\w.-]+\.png$/);

    // What lands on disk is a thumbnail of the upload, not the upload itself: the picker
    // accepts a 600×400 photograph and the row shows it 128 square.
    const stored = path.join(dataDir, 'images', saved.body.image_path);
    expect(fs.existsSync(stored)).toBe(true);
    const meta = await sharp(stored).metadata();
    expect([meta.width, meta.height]).toEqual([128, 128]);

    const listed = await api('/services', { cookie });
    expect(listed.body[0].image_path).toBe(saved.body.image_path);
  });

  it('is replaced by a second upload, which leaves the first no file behind', async () => {
    const cookie = await login('admin', 'admin');
    const first = await saveServiceWithImage(cookie, gardenCleanup, await pngBytes());
    const second = await saveServiceWithImage(
      cookie,
      { ...gardenCleanup, name: 'Garden Cleanup (Revised)' },
      await pngBytes(),
      `/${first.body.id}`
    );

    expect(second.status).toBe(200);
    expect(second.body.image_path).not.toBe(first.body.image_path);
    // One row, one photo: the file the first upload left is gone, not orphaned beside the new one.
    expect(serviceImageFiles()).toEqual([path.basename(second.body.image_path)]);
    expect(fs.existsSync(path.join(dataDir, 'images', first.body.image_path))).toBe(false);
  });

  it('is removed by a save that says so, and its file leaves with it', async () => {
    const cookie = await login('admin', 'admin');
    const saved = await saveServiceWithImage(cookie, gardenCleanup, await pngBytes());

    const removed = await saveService(
      cookie,
      { ...gardenCleanup, remove_image: 'true' },
      `/${saved.body.id}`
    );

    expect(removed.status).toBe(200);
    expect(removed.body.image_path).toBeNull();
    expect(serviceImageFiles()).toEqual([]);
  });

  it('is kept by a save that says nothing about it', async () => {
    const cookie = await login('admin', 'admin');
    const saved = await saveServiceWithImage(cookie, gardenCleanup, await pngBytes());

    const renamed = await saveService(
      cookie,
      { ...gardenCleanup, name: 'Autumn Cleanup' },
      `/${saved.body.id}`
    );

    expect(renamed.status).toBe(200);
    expect(renamed.body.image_path).toBe(saved.body.image_path);
    expect(serviceImageFiles()).toEqual([path.basename(saved.body.image_path)]);
  });

  it('leaves no file behind when the Service itself is deleted', async () => {
    const cookie = await login('admin', 'admin');
    const saved = await saveServiceWithImage(cookie, gardenCleanup, await pngBytes());

    const deleted = await api(`/services/${saved.body.id}`, { method: 'DELETE', cookie });

    expect(deleted.status).toBe(200);
    expect(serviceImageFiles()).toEqual([]);
  });

  it('refuses a file that is not an image, naming the kinds it may be', async () => {
    const cookie = await login('admin', 'admin');
    // A declared mimetype is the client's word: the bytes are what decide.
    const refused = await saveServiceWithImage(
      cookie,
      gardenCleanup,
      Buffer.from('This is a shopping list, not a photograph.'),
      '',
      'image/png'
    );

    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatch(/PNG, JPEG, WebP or GIF/);
    expect(serviceImageFiles()).toEqual([]);
    expect((await api('/services', { cookie })).body).toEqual([]);
  });

  it('refuses a photo larger than a photo may be, and says how large that is', async () => {
    const cookie = await login('admin', 'admin');
    const tooLarge = Buffer.concat([await pngBytes(8, 8), Buffer.alloc(11 * 1024 * 1024)]);

    const refused = await saveServiceWithImage(cookie, gardenCleanup, tooLarge);

    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatch(/10 MB/);
    expect(serviceImageFiles()).toEqual([]);
    expect((await api('/services', { cookie })).body).toEqual([]);
  });

  it('refuses bytes that wear an image header but are not an image', async () => {
    const cookie = await login('admin', 'admin');
    // The magic bytes of a PNG, and then nothing a decoder can read: the header is the client's
    // claim, and only the decoder knows whether the claim holds.
    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const unreadable = Buffer.concat([pngHeader, Buffer.alloc(256, 0x7a)]);

    const refused = await saveServiceWithImage(cookie, gardenCleanup, unreadable);

    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatch(/PNG, JPEG, WebP or GIF/);
    expect(serviceImageFiles()).toEqual([]);
    expect((await api('/services', { cookie })).body).toEqual([]);
  });

  it('answers with the same sentences a Product is refused in, since one field holds both', async () => {
    const cookie = await login('admin', 'admin');
    /** The save a case attaches a file to, as the panel submits it. */
    function serviceForm(): FormData {
      const form = new FormData();
      for (const [key, value] of Object.entries(gardenCleanup)) form.append(key, value);
      return form;
    }

    // A kind the field does not take, refused by name rather than by "unexpected error".
    const pdf = serviceForm();
    pdf.append(
      'image',
      new Blob([Uint8Array.from(Buffer.from('%PDF-1.7\n'))], { type: 'application/pdf' }),
      'photo.pdf'
    );
    const refusedType = await api('/services', { method: 'POST', form: pdf, cookie });
    expect(refusedType.status).toBe(400);
    expect(refusedType.body.error).toBe('Only valid PNG, JPEG, WebP or GIF images are allowed.');

    // A PNG header over bytes no decoder can read: refused by the kinds that would have been read,
    // in the sentence the pre-drift text — "Only PNG, JPEG…" — does not satisfy.
    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const unreadable = serviceForm();
    unreadable.append(
      'image',
      new Blob([Uint8Array.from(Buffer.concat([pngHeader, Buffer.alloc(256, 0x7a)]))], {
        type: 'image/png',
      }),
      'photo.png'
    );
    const refusedUnreadable = await api('/services', { method: 'POST', form: unreadable, cookie });
    expect(refusedUnreadable.status).toBe(400);
    expect(refusedUnreadable.body.error).toBe('Only valid PNG, JPEG, WebP or GIF images are allowed.');

    // Heavier than a photo may be, in the one sentence that states the weight.
    const heavy = serviceForm();
    heavy.append(
      'image',
      new Blob([Uint8Array.from(Buffer.concat([await pngBytes(8, 8), Buffer.alloc(11 * 1024 * 1024)]))], {
        type: 'image/png',
      }),
      'heavy.png'
    );
    const refusedHeavy = await api('/services', { method: 'POST', form: heavy, cookie });
    expect(refusedHeavy.status).toBe(400);
    expect(refusedHeavy.body.error).toBe('The image is too large: a photo must be 10 MB or smaller.');

    // A second file on the one-photo field.
    const twoPhotos = serviceForm();
    for (const name of ['photo', 'second']) {
      twoPhotos.append(
        'image',
        new Blob([Uint8Array.from(await pngBytes())], { type: 'image/png' }),
        name
      );
    }
    const refusedSecond = await api('/services', { method: 'POST', form: twoPhotos, cookie });
    expect(refusedSecond.status).toBe(400);
    expect(refusedSecond.body.error).toBe('Attach one image file: a PNG, JPEG, WebP or GIF.');

    expect(serviceImageFiles()).toEqual([]);
    expect((await api('/services', { cookie })).body).toEqual([]);
  });
});

describe('the Services catalog sheet', () => {
  const pressureWashing = {
    name: 'Pressure Washing',
    type: 'inclusive',
    unit: 'sf',
    charges: JSON.stringify(pressureWashingCharges),
  };

  it('downloads AdelCo-Services.pdf, carrying the rows the card holds', async () => {
    const cookie = await login('admin', 'admin');
    await saveService(cookie, gardenCleanup);
    await saveService(cookie, pressureWashing);

    const res = await apiBuffer('/services/export/pdf', cookie);

    expect(res.status).toBe(200);
    expect(res.contentType).toContain('application/pdf');
    expect(res.contentDisposition).toContain('AdelCo-Services.pdf');

    const text = printedText(res.buf).join('\n');
    expect(text).toContain('SERVICES CATALOG');
    // The Each service's one figure, and the schedule read as the ranges it holds.
    expect(text).toContain('Garden Cleanup');
    expect(text).toContain('$60.00/ea');
    expect(text).toContain('Pressure Washing');
    expect(text).toContain('Up to 1000 sf · $150.00');
    expect(text).toContain('1000 – 1500 sf · $280.00');
  });

  it('prints the photo a Service carries, and a bare tile for one that carries none', async () => {
    const cookie = await login('admin', 'admin');
    await saveServiceWithImage(cookie, { ...gardenCleanup, name: 'With A Photo' }, await pngBytes());
    await saveService(cookie, { ...gardenCleanup, name: 'Without A Photo' });

    const pdf = (await apiBuffer('/services/export/pdf', cookie)).buf;
    // The thumbnail is rasterized at the token's one resolution, so the sheet carries the
    // Product-grade tile this row's photo was written as.
    expect(pdf.toString('latin1')).toMatch(/\/Width 72[\s\S]{0,80}?\/Height 72/);
  });

  it('downloads an empty catalog as a sheet with its header and no rows', async () => {
    const cookie = await login('admin', 'admin');

    const res = await apiBuffer('/services/export/pdf', cookie);

    expect(res.status).toBe(200);
    const text = printedText(res.buf).join('\n');
    expect(text).toContain('SERVICES CATALOG');
    expect(text).not.toContain('No price yet');
  });
});
