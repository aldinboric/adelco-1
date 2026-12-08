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
