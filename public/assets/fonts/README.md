# Fonts

The six cuts below are committed here, served to the browser by `src/index.css` and embedded
by the PDF renderer (`server/pdfDocument.ts`). One set of files serves both, so the screen and
the paper a customer takes home cannot drift apart: a family changes in one place or not at all.

| File | Family | Weight |
| --- | --- | --- |
| `Inter-Regular.ttf` | Inter | 400 |
| `Inter-Medium.ttf` | Inter | 500 |
| `Inter-SemiBold.ttf` | Inter | 600 |
| `Inter-Bold.ttf` | Inter | 700 |
| `PlusJakartaSans-Bold.ttf` | Plus Jakarta Sans | 700 |
| `JetBrainsMono-Medium.ttf` | JetBrains Mono | 500 |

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
dropped to keep the six cuts near 400 KB in total; TrueType (not WOFF2) because the PDF engine
needs an outline font, and the browser reads the same file.

A character outside those blocks is the only thing the text path still substitutes — see
`textForCoverage` in `server/pdfDocument.ts`.

Regenerate with `subset-font`, `targetFormat: 'truetype'`, `noHinting: true`,
`keepFeatures: []`, `dropTables: ['gasp']`, and the ranges above.
