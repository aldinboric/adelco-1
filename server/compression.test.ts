// The wire the app ships on. Nothing else compresses these responses — there is no proxy in
// front of the app — so what this middleware leaves alone is what a customer's connection
// pays for. The tests pin both halves: the text that must be folded, and the bytes that are
// already compressed and must be handed over untouched.
//
// The requests go through node:http rather than fetch: a fetch client would hand back the
// decoded body and hide the very bytes these tests are about.

import express from 'express';
import fs from 'fs';
import http from 'http';
import type { Server } from 'http';
import path from 'path';
import { gunzipSync } from 'zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compressResponses } from './compression.ts';

const publicDir = path.resolve('.', 'public');
const WOFF2 = path.join(publicDir, 'assets/fonts/Inter-Regular.woff2');
const SVG = path.join(publicDir, 'assets/logo/Company_logo_1.0__Clean__no_black_shadow__bfc97f74.svg');

const BIG_TEXT = 'AdelCo metal products, priced per linear foot. '.repeat(120);
const TINY_TEXT = '{"ok":true}';
const PDF_BYTES = Buffer.from(`%PDF-1.7\n${'x'.repeat(20_000)}`, 'latin1');

let server: Server;
let port = 0;

beforeAll(async () => {
  const app = express();
  app.use(compressResponses());
  app.get('/api/catalog', (_req, res) => {
    // The catalog read is `no-store` on purpose; compression must not depend on cacheability.
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.json({ products: BIG_TEXT });
  });
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });
  app.get('/api/quote.pdf', (_req, res) => {
    res.setHeader('Content-Type', 'application/pdf');
    res.send(PDF_BYTES);
  });
  // The real static handler, over the real committed assets: a static response leaves through
  // a different door than res.json, and one of them has to prove it wears the same frame.
  app.use(express.static(publicDir));

  server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no address');
  port = address.port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** One request, with the response exactly as it arrived on the socket. */
function get(path: string, acceptEncoding?: string): Promise<{
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {};
    // Node's http client sends no Accept-Encoding of its own, so an unset header is an
    // unasked-for truth rather than an accident of the client.
    if (acceptEncoding !== undefined) headers['Accept-Encoding'] = acceptEncoding;
    const request = http.request({ port, path, headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () =>
        resolve({
          status: response.statusCode ?? 0,
          headers: response.headers,
          body: Buffer.concat(chunks),
        })
      );
    });
    request.on('error', reject);
    request.end();
  });
}

describe('a catalog read is folded on the wire', () => {
  it('answers a gzip client with a gzip frame that reads back as the same JSON', async () => {
    const plain = await get('/api/catalog', 'identity');
    const folded = await get('/api/catalog', 'gzip');

    expect(folded.headers['content-encoding']).toBe('gzip');
    expect(folded.headers.vary).toContain('Accept-Encoding');
    expect(folded.body.length).toBeLessThan(plain.body.length / 2);
    expect(gunzipSync(folded.body).toString('utf8')).toBe(plain.body.toString('utf8'));
    // A folded body is streamed as it is folded, so it travels chunked: the plain response
    // carries a length, the compressed one cannot know it in advance.
    expect(plain.headers['content-length']).toBe(String(plain.body.length));
    expect(folded.headers['content-length']).toBeUndefined();
    expect(folded.headers['transfer-encoding']).toBe('chunked');
  });

  it('answers a client that asked for no encoding with the plain bytes', async () => {
    const plain = await get('/api/catalog', 'identity');
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(plain.headers.vary).toContain('Accept-Encoding');
    expect(plain.body.toString('utf8')).toContain('AdelCo metal products');
  });

  it('leaves a body below the threshold alone', async () => {
    const health = await get('/api/health', 'gzip');
    expect(health.headers['content-encoding']).toBeUndefined();
    expect(health.body.toString('utf8')).toBe(TINY_TEXT);
  });
});

describe('bytes that are already compressed pass through', () => {
  it('sends a PDF untouched, whatever the client accepts', async () => {
    const pdf = await get('/api/quote.pdf', 'gzip');
    expect(pdf.headers['content-encoding']).toBeUndefined();
    expect(pdf.body.equals(PDF_BYTES)).toBe(true);
  });
});

describe('a static file leaves folded on the same terms', () => {
  it('folds the SVG the app ships as its mark', async () => {
    const plain = await get('/assets/logo/Company_logo_1.0__Clean__no_black_shadow__bfc97f74.svg', 'identity');
    const folded = await get('/assets/logo/Company_logo_1.0__Clean__no_black_shadow__bfc97f74.svg', 'gzip');

    expect(folded.headers['content-encoding']).toBe('gzip');
    expect(folded.body.length).toBeLessThan(plain.body.length / 2);
    expect(gunzipSync(folded.body).equals(fs.readFileSync(SVG))).toBe(true);
  });

  it('hands over the WOFF2 a browser actually downloads, byte for byte', async () => {
    const response = await get('/assets/fonts/Inter-Regular.woff2', 'gzip');
    expect(response.headers['content-encoding']).toBeUndefined();
    expect(response.body.equals(fs.readFileSync(WOFF2))).toBe(true);
  });
});
