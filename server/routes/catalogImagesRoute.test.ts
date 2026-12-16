// Integration test for the one route that serves a stored photo. A photo is readable by the
// session that may see the card it belongs to, and by nobody else — a Service's photo belongs to
// the Services card, whatever else the caller may open. What a caller sees is what these tests
// read: a status, a content type, the bytes that come back.

import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import { startTestApp } from './testServer.ts';

const { api, apiBuffer, login, getDb, dataDir } = await startTestApp({
  label: 'adelco-catalog-images-route-',
  routers: async () => {
    const { createCatalogRouter } = await import('./catalogRoutes.ts');
    const { createServicesRouter } = await import('./servicesRoutes.ts');
    return [createCatalogRouter(), createServicesRouter()];
  },
});

const imagesDir = path.join(dataDir, 'images');

beforeEach(() => {
  getDb().prepare('DELETE FROM services').run();
  for (const folder of ['services', 'products']) {
    const dir = path.join(imagesDir, folder);
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) fs.rmSync(path.join(dir, name), { force: true });
  }
});

/** A PNG the panel could have chosen. */
async function pngBytes(): Promise<Buffer> {
  return sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 8, g: 64, b: 145 } } })
    .png()
    .toBuffer();
}

/** Saves a Service through the panel's endpoint and answers with the photo path it stores. */
async function savedServicePhoto(cookie: string): Promise<string> {
  const form = new FormData();
  form.append('name', 'Pressure Washing');
  form.append('type', 'inclusive');
  form.append('unit', 'ea');
  form.append('price_cents', '15000');
  form.append('image', new Blob([Uint8Array.from(await pngBytes())], { type: 'image/png' }), 'photo.png');
  const saved = await api('/services', { method: 'POST', form, cookie });
  expect(saved.status).toBe(201);
  return saved.body.image_path as string;
}

/** A Product's photo, planted where the products card keeps one. */
async function plantedProductPhoto(): Promise<string> {
  fs.mkdirSync(path.join(imagesDir, 'products'), { recursive: true });
  fs.writeFileSync(path.join(imagesDir, 'products', 'prod-planted.png'), await pngBytes());
  return 'products/prod-planted.png';
}

/** A user the admin creates with exactly the permissions named, signed in. */
async function userGranted(username: string, permissions: Record<string, boolean>): Promise<string> {
  const adminCookie = await login('admin', 'admin');
  const created = await api('/admin/users', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      username,
      display_name: 'Image Staff',
      password: 'staff-password-123',
      role: 'user',
      permissions,
    },
  });
  expect(created.status).toBe(201);
  return login(username, 'staff-password-123');
}

describe('the route that serves a stored photo', () => {
  it('serves a service photo with the row that names it', async () => {
    const cookie = await login('admin', 'admin');
    const imagePath = await savedServicePhoto(cookie);

    const served = await apiBuffer(`/images/${imagePath}`, cookie);

    expect(served.status).toBe(200);
    expect(served.contentType).toContain('image/png');
    // The bytes that come back are the thumbnail on the disk, not a re-render of anything.
    expect(served.buf.equals(fs.readFileSync(path.join(imagesDir, imagePath)))).toBe(true);
  });

  it('serves it to a reader who holds services_view alone', async () => {
    const adminCookie = await login('admin', 'admin');
    const imagePath = await savedServicePhoto(adminCookie);

    const reader = await userGranted('services-viewer', { services_view: true });
    expect((await apiBuffer(`/images/${imagePath}`, reader)).status).toBe(200);
  });

  it('refuses a caller with no session at all', async () => {
    const cookie = await login('admin', 'admin');
    const imagePath = await savedServicePhoto(cookie);

    expect((await api(`/images/${imagePath}`)).status).toBe(401);
  });

  it('refuses a user who may read the catalog but not services', async () => {
    const adminCookie = await login('admin', 'admin');
    const imagePath = await savedServicePhoto(adminCookie);

    const staff = await userGranted('products-only', {
      services_view: false,
      services_manage: false,
      products_view: true,
      customer_quote: true,
    });

    expect((await api(`/images/${imagePath}`, { cookie: staff })).status).toBe(403);
  });

  it('keeps the products folder to its own permissions, not services_view', async () => {
    const productPhoto = await plantedProductPhoto();
    // A regular user holds the product screens by default, so this one is refused them outright
    // — Manage too, because Manage would turn its View back on.
    const servicesReader = await userGranted('services-only', {
      services_view: true,
      services_manage: false,
      products_view: false,
      products_manage: false,
      customer_quote: false,
      issued_quotes_view: false,
      issued_quotes_manage: false,
      colors_view: false,
      colors_manage: false,
    });

    expect((await api(`/images/${productPhoto}`, { cookie: servicesReader })).status).toBe(403);
    // And the session that may see products still reads it.
    const adminCookie = await login('admin', 'admin');
    expect((await apiBuffer(`/images/${productPhoto}`, adminCookie)).status).toBe(200);
  });

  it('serves nothing from a folder it does not hold', async () => {
    const cookie = await login('admin', 'admin');
    expect((await api('/images/elsewhere/some-photo.png', { cookie })).status).toBe(404);
    // No folder is read off an object's own shape: a name that is only a property of every
    // object is still a folder this route does not hold.
    expect((await api('/images/constructor/some-photo.png', { cookie })).status).toBe(404);
  });
});
