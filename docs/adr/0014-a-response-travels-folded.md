# A response travels folded

The app serves itself: no CDN, no reverse proxy, nothing in front of `server.ts`. So nothing was folding what it sent — the 263 KB entry script, the 56 KB stylesheet and the 50 KB catalog read went down the wire exactly as they sat on disk. Every response a browser could have taken smaller now goes out gzip-encoded when the client asks for it, and untouched when it does not.

The folding is one middleware in `server/compression.ts`, mounted before every route and before the static handler, so it covers both the SPA and `/api`. It reads the response's type rather than a list of URLs: PNG and JPEG thumbnails, PDF documents, the backup ZIP and the WOFF2 fonts are handed over as they are, because they are already stored compressed and re-encoding them spends CPU to make the bytes grow. Bodies under a kilobyte are left alone too — a one-line `{"ok":true}` gains a frame it does not need.

The fonts got the same treatment from the other side. Each cut was shipped as TTF alone, because the renderer needs an outline font; the browser then read the file it was not optimised for. Each cut now also ships as a WOFF2 generated from that TTF — 330 KB of TTF becomes 139 KB of WOFF2, and `src/index.css` offers the WOFF2 first with the TTF as its fallback, so the screen keeps reading the very cut the paper embeds. The TTF stays committed for the renderer and for the fallback; `shared/documentStyle.test.ts` fails if a WOFF2 goes missing or grows past half its TTF.

## Considered Options

- **Serve precompressed `.gz`/`.br` siblings from disk** — rejected for now: it needs a build step that `dist/` cannot be trusted to have run, and the app's compressible responses are all small and already buffered, so folding them in process costs one pass per body.
- **Compress only `/api` and leave the SPA to a proxy** — rejected: the deployments this app ships to are the ones with no proxy, and the SPA is the larger half of a first visit.
- **Brotli instead of gzip** — not rejected on merit, only deferred: `compression` speaks gzip, which already takes the entry script from 263 KB to 79 KB. Brotli would find a further ~17 KB and costs a hand-rolled middleware on the write path.
- **Convert the fonts to WOFF2 and drop the TTF** — rejected: PDFKit embeds outline fonts, and the browser would then be the only reader of a file the renderer can no longer use, which is the drift the shared token module exists to prevent.

## Consequences

- A first visit over a slow link carries roughly a quarter of what it used to: 263 KB of script becomes 79 KB, 56 KB of stylesheet becomes 9 KB, and fonts become 139 KB instead of 330 KB.
- Compressed responses travel chunked and lose their `Content-Length`; `Vary: Accept-Encoding` is set so a cache never hands a gzip body to a client that did not ask for one.
- The folding is CPU work on the same thread the PDF renderers draw on: a few milliseconds for the largest body, once per response, and never for a type that is already compressed.
- The fonts directory now holds two containers per cut. They are generated from one file, and the test that compares them is what keeps that true.
