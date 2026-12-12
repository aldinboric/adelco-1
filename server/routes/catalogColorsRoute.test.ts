// Integration test for POST/PUT /api/colors — the colors catalog, where a Color is a name and
// a HEX code and nothing else. Served by the real auth + catalog routers on an ephemeral port,
// so validation wording, permission gating and what actually reaches the table are all
// exercised over HTTP (ADR-0007).

import { describe, expect, it } from 'vitest';
import { startTestApp } from './testServer.ts';

const { api, login, getDb } = await startTestApp({
  label: 'adelco-colors-route-',
  routers: async () => {
    const { createCatalogRouter } = await import('./catalogRoutes.ts');
    return [createCatalogRouter()];
  },
});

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

describe('how many Products offer a Color', () => {
  /** A Product as the editor saves one: name, one Material Type, and its Color offer. */
  function createProduct(cookie: string, fields: Record<string, unknown>) {
    return api('/products', {
      method: 'POST',
      cookie,
      body: {
        name: 'Fascia',
        materials: JSON.stringify([{ name: 'Aluminum', price_per_lf_cents: 900 }]),
        ...fields,
      },
    });
  }

  it('counts every Product that offers the Color, and counts each of them once', async () => {
    const adminCookie = await login('admin', 'admin');

    const cobalt = await api('/colors', {
      method: 'POST',
      cookie: adminCookie,
      body: { name: 'Cobalt Blue', hex_code: '#084091' },
    });
    const forest = await api('/colors', {
      method: 'POST',
      cookie: adminCookie,
      body: { name: 'Forest Pine Green', hex_code: '#2A6F3B' },
    });

    // One Product offers the whole catalog: it counts for both Colors, and for a Color added
    // later — but the ids it was saved with say nothing while the switch is on, so the Cobalt
    // it also names is not counted twice.
    const all = await createProduct(adminCookie, {
      name: 'Fascia',
      all_colors: true,
      colors: JSON.stringify([cobalt.body.id]),
    });
    expect(all.status).toBe(201);

    // One offers a chosen few: it counts only for the Color it names.
    const chosen = await createProduct(adminCookie, {
      name: 'Downpipes',
      all_colors: false,
      colors: JSON.stringify([cobalt.body.id]),
    });
    expect(chosen.status).toBe(201);

    const listed = (await api('/colors', { cookie: adminCookie })).body as Array<{
      name: string;
      product_count: number;
    }>;
    const countOf = (name: string) => listed.find((color) => color.name === name)?.product_count;
    expect(countOf('Cobalt Blue')).toBe(2);
    expect(countOf('Forest Pine Green')).toBe(1);

    // The count belongs to the catalog rather than to the row: withdrawing a Product takes its
    // use of the Color with it.
    await api(`/products/${chosen.body.id}`, { method: 'DELETE', cookie: adminCookie });
    const recounted = (await api('/colors', { cookie: adminCookie })).body as Array<{
      name: string;
      product_count: number;
    }>;
    expect(recounted.find((color) => color.name === 'Cobalt Blue')?.product_count).toBe(1);
  });

  it('moves the count as Products take the Color up, on the list and on the save alike', async () => {
    const adminCookie = await login('admin', 'admin');

    const created = await api('/colors', {
      method: 'POST',
      cookie: adminCookie,
      body: { name: 'Matte Obsidian Black', hex_code: '#1B1F23' },
    });
    expect(created.status).toBe(201);
    // A Color added now is already offered by every Product that offers the whole catalog, so
    // the save answers with the figure the table prints rather than with none.
    const countOf = async () => {
      const listed = (await api('/colors', { cookie: adminCookie })).body as Array<{
        id: number;
        product_count: number;
      }>;
      return listed.find((color) => color.id === created.body.id)?.product_count;
    };
    expect(created.body.product_count).toBe(await countOf());

    // A Product offering the whole catalog takes it up, and one naming it by hand does too.
    await createProduct(adminCookie, { name: 'Ribbed Panel', all_colors: true });
    expect(await countOf()).toBe(created.body.product_count + 1);

    await createProduct(adminCookie, {
      name: 'Downpipes',
      all_colors: false,
      colors: JSON.stringify([created.body.id]),
    });
    expect(await countOf()).toBe(created.body.product_count + 2);

    const edited = await api(`/colors/${created.body.id}`, {
      method: 'PUT',
      cookie: adminCookie,
      body: { name: 'Obsidian Black', hex_code: '#1B1F24' },
    });
    expect(edited.body.product_count).toBe(created.body.product_count + 2);
  });
});
