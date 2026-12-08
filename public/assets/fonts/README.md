# Fonts

The six cuts below are committed here, served to the browser by `src/index.css` and embedded
by the PDF renderer (`server/pdfDocument.ts`). One outline set serves both, so the screen and
the paper a customer takes home cannot drift apart: a family changes in one place or not at all.

| Cut | Family | Weight | Renderer reads | Browser reads |
| --- | --- | --- | --- | --- |
| `Inter-Regular` | Inter | 400 | `.ttf` | `.woff2`, else `.ttf` |
| `Inter-Medium` | Inter | 500 | `.ttf` | `.woff2`, else `.ttf` |
| `Inter-SemiBold` | Inter | 600 | `.ttf` | `.woff2`, else `.ttf` |
| `Inter-Bold` | Inter | 700 | `.ttf` | `.woff2`, else `.ttf` |
| `PlusJakartaSans-Bold` | Plus Jakarta Sans | 700 | `.ttf` | `.woff2`, else `.ttf` |
| `JetBrainsMono-Medium` | JetBrains Mono | 500 | `.ttf` | `.woff2`, else `.ttf` |

Each cut ships twice, in two containers of the same outlines: the TTF the PDF engine needs,
and a WOFF2 generated from that TTF, which is what the browser actually downloads — 330 KB of
TTF becomes 139 KB of WOFF2. `src/index.css` lists the WOFF2 first and keeps the TTF as its
fallback, so a font that somehow lost its WOFF2 still renders the same cut.

**Regenerating a WOFF2** after replacing or re-subsetting a TTF (`wawoff2`, run anywhere, not
a project dependency):

```sh
npx --yes --package wawoff2 node -e "
  const fs = require('fs');
  const { compress } = require('wawoff2');
  compress(fs.readFileSync('public/assets/fonts/Inter-Regular.ttf'))
    .then((out) => fs.writeFileSync('public/assets/fonts/Inter-Regular.woff2', out));
"
```

`shared/documentStyle.test.ts` fails if a WOFF2 is missing or is not at least half its TTF.

## Licence

All three families are licensed under the SIL Open Font License 1.1, which allows
redistribution as part of this project. The full licence text for each ship beside the files:
`Inter-OFL.txt`, `PlusJakartaSans-OFL.txt`, `JetBrainsMono-OFL.txt`.

## What was done to them

These are static builds from Google Fonts, sublicensed through the `@expo-google-fonts/inter`,
`@expo-google-fonts/plus-jakarta-sans` and `@expo-google-fonts/jetbrains-mono` packages
(v0.4.x), subset with `subset-font` (HarfBuzz) to the Latin and Latin Extended blocks:

- `U+0000-00FF`, `U+0100-024F`, `U+02B0-02FF`, `U+0300-036F`
- `U+1E00-1EFF`, `U+2000-206F`, `U+20A0-20BF`, `U+2113`, `U+2122`, `U+2190-2199`
- `U+2212`, `U+2C60-2C7F`, `U+A720-A7FF`

That keeps `ć`, `č`, `đ`, `š` and `ž` — which is the point: a customer's name prints as typed
instead of folded to its base letter. Hinting instructions, `gasp` and layout features were
dropped to keep the six TTF cuts near 400 KB in total. The TTF is what the PDF engine embeds;
each cut's WOFF2 (see above) is made from that same file, so the browser downloads the smaller
container without ever reading a different set of outlines.

A character outside those blocks is the only thing the text path still substitutes — see
`textForCoverage` in `server/pdfDocument.ts`.

Regenerate with `subset-font`, `targetFormat: 'truetype'`, `noHinting: true`,
`keepFeatures: []`, `dropTables: ['gasp']`, and the ranges above.
