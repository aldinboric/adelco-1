# Documents take their visual tokens from the app's stylesheet; a token lives in one module, and builders carry no literals

Every exported PDF is drawn by `shared/documentStyle.ts` and by nothing else. That module declares the three families, the size for each role, the colours, the rule widths, the cell insets, the table head height, the page footer, and the page-break guard with the tallest row a page can hold under a repeated head. A builder asks for `documentSizes.money` or `documentColours.brandBlue`; it writes no hex string and no font family of its own, and every type size, rule width, inset, head height and piece of page chrome it draws with comes from a role. The numbers it does keep are layout: where its metadata card and signature block sit, how tall a row stands before its note adds to it. The families and the brand colours are the ones the browser declares in `src/index.css`, and that equality is a test, not a convention.

The families are the app's own. Six cuts (Inter 400/500/600/700, Plus Jakarta Sans 700, JetBrains Mono 500) ship in `public/assets/fonts/` as Latin-Extended TrueType, served to the browser by `@font-face` and embedded by the renderer from the same files. Screen and paper therefore draw from one set, and a name carrying `ć`, `đ` or `š` prints as typed instead of being folded to a base letter — which the PDF engine's built-in Helvetica could never do.

## Decision

- `shared/documentStyle.ts` is the only place a document's appearance is declared, addressed by role (`tableHeadLabel`, `money`, `eyebrow`, `hairline`, `cell`, `headHeight`, `footer`). Sizes follow one rule: the smallest value already in use by any document, so no reader receives a document larger than the one they receive today. Numeric roles take that size less five percent, because JetBrains Mono sets about a tenth wider than Inter at the same size. A raster resolution is not a type size: a thumbnail prints in the one shared tile, so the sharper of the two rasters is the one both documents carry.
- `server/pdfDocument.ts` is the one drawing layer: the six cuts, the text path, column fitting, the lockup, the table head and row bands, the one totals bar the quote closes on, the eyebrow, the swatch and the thumbnail, and the chrome stamped after the document is composed: the header band on the first page and on every continuation page, and the page footer beneath them all. Every builder calls those primitives; a builder keeps only its own content logic and layout — which columns exist, where its metadata card and signature block sit.
- `server/documentStyleGuard.test.ts` fails when a document-layer module carries a colour literal or a font-family name of its own, or when a builder stops calling the shared head, row rule, totals bar or footer. The scope is `server/pdf*.ts` and every server module that imports the token module, so a new document cannot slip in beside them.
- Corner radius is zero everywhere. Statuses are words in colour — one ink per state, declared once — never pills. Tables are white rows held by hairlines horizontal and vertical, with no zebra striping, at one head height and — the quote's denser inset aside — one cell inset.

## Considered Options

- **Keep per-document constants** — rejected: that is the state this replaces. The catalogs set their tables at 9.5pt and the quote at 8.8–8.3; row heights were 26, 28, 40 and 56 for the same job. Two of four documents ended on a green total bar, none carried a page number.
- **Read tokens from the stylesheet at build time** — rejected: it makes the renderer depend on the frontend's build, and a headless browser or CSS parser at runtime is a large dependency for four documents. Instead the module declares the same values and a test proves they still match `@theme`.
- **WOFF2 for the browser, separate TrueType for the renderer** — rejected: two sets of files is exactly how screen and paper fall out of step. The renderer needs outline fonts, so TrueType serves both.
- **Keep transliterating diacritics** — rejected: it misspells a customer's name on a document they keep. With the shipped cuts carrying the Latin alphabet, the sanitizer's only remaining job is a glyph none of them has.
- **A headless browser renderer** — rejected: the application is local-first and offline, and a second renderer is a second thing to keep correct.

## Consequences

- A restyle is one edit in one module, and a document that invents its own colour fails the suite.
- The palette, the figures, the columns and the ordering are untouched: this is a refinement of AdelCo's paper, not a rebrand.
- `docs/agents` and this ADR are committed beside the code they describe, so a decision and the change that follows it travel together; the spec and its tickets under `.scratch/` are the part kept out of version control.
- The token module is plain data with no renderer import, so it can be read by a test that also reads `src/index.css`.
