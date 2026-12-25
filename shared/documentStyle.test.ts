// The seam that keeps the documents honest a year from now: the tokens the PDF builders
// draw from must be the ones the browser declares. Drift fails here instead of surfacing on
// a customer's paper, which is the whole point of routing both through one module.

import fs from 'fs';
import { describe, expect, it } from 'vitest';
import {
  documentColours,
  documentFamilies,
  documentFontFaces,
  documentFonts,
  documentNestedLevels,
  fontDirectory,
  nestedLevelAccent,
  nestedLevelAccentLighten,
  nestedLevelInk,
  nestedLevelInkLighten,
  nestedLevelTint,
  nestedLevelTintLighten,
} from './documentStyle.ts';

const projectRoot = new URL('..', import.meta.url);
const stylesheet = fs.readFileSync(new URL('src/index.css', projectRoot), 'utf8');
const page = fs.readFileSync(new URL('index.html', projectRoot), 'utf8');

/** The value a custom property carries in the stylesheet's `@theme` block. */
function themeValue(name: string): string {
  const match = stylesheet.match(new RegExp(`--${name}:\\s*([^;]+);`));
  if (!match) throw new Error(`src/index.css declares no --${name}.`);
  return match[1].trim();
}

/** The family a declaration resolves to first, without its quotes. */
function firstFamily(value: string): string {
  return value.split(',')[0].trim().replace(/^["']|["']$/g, '');
}

interface FontFace {
  family: string;
  weight: string;
  src: string;
}

/** Every `@font-face` the app ships, as the browser reads it. */
function declaredFaces(): FontFace[] {
  return [...stylesheet.matchAll(/@font-face\s*{([\s\S]*?)}/g)].map(([, body]) => {
    const read = (property: string) => {
      const match = body.match(new RegExp(`${property}:\\s*([^;]+);`));
      if (!match) throw new Error(`A @font-face rule declares no ${property}.`);
      return match[1].trim().replace(/^["']|["']$/g, '');
    };
    return { family: read('font-family'), weight: read('font-weight'), src: read('src') };
  });
}

describe('the documents’ tokens', () => {
  it('sets text in the three families the app declares', () => {
    expect(firstFamily(themeValue('font-sans'))).toBe(documentFamilies.sans);
    expect(firstFamily(themeValue('font-display'))).toBe(documentFamilies.display);
    expect(firstFamily(themeValue('font-mono'))).toBe(documentFamilies.mono);
  });

  it('prints the brand colours the app declares', () => {
    expect(themeValue('color-brand-blue').toLowerCase()).toBe(documentColours.brandBlue.toLowerCase());
    expect(themeValue('color-brand-green').toLowerCase()).toBe(
      documentColours.brandGreen.toLowerCase()
    );
  });

  it('gives every font role a shipped cut of one of those families', () => {
    const families = Object.values(documentFamilies);
    for (const role of Object.keys(documentFonts)) {
      expect(documentFontFaces.some((face) => face.role === role)).toBe(true);
    }
    for (const face of documentFontFaces) {
      expect(families).toContain(face.family);
    }
  });

  it('serves those same six cuts from local files, and asks a font host for nothing', () => {
    const faces = declaredFaces();
    // Each rule offers the cut twice: the WOFF2 the browser prefers, then the TTF it falls
    // back to and the renderer embeds. Both come from the one file per cut.
    const expected = documentFontFaces.map((face) => ({
      family: face.family,
      weight: String(face.weight),
      sources: [
        `/assets/fonts/${face.file.replace(/\.ttf$/, '.woff2')}`,
        `/assets/fonts/${face.file}`,
      ],
    }));

    const served = faces.map((face) => ({
      family: face.family,
      weight: face.weight,
      sources: [...face.src.matchAll(/url\(["']?([^"')]+)["']?\)/g)].map(([, url]) => url),
    }));

    expect(served).toEqual(expect.arrayContaining(expected));
    expect(served).toHaveLength(expected.length);
    expect(stylesheet).not.toMatch(/https?:\/\//);
    expect(page).not.toMatch(/https?:\/\/fonts\./);
  });

  it('ships six cuts of the latin-extended subset, near 400 KB in total', () => {
    const files = documentFontFaces.map((face) => ({
      file: face.file,
      bytes: fs.statSync(new URL(`${fontDirectory}/${face.file}`, projectRoot)).size,
    }));

    expect(files).toHaveLength(6);
    const total = files.reduce((sum, file) => sum + file.bytes, 0);
    expect(total).toBeGreaterThan(200_000);
    expect(total).toBeLessThan(450_000);
  });

  it('ships the WOFF2 of every cut, at under half the TTF it was made from', () => {
    // The browser downloads the WOFF2, so its weight is what a first visit costs; the TTF is
    // kept only for the renderer. A WOFF2 missing or grown past half means the two stopped
    // being the same cut, or the conversion regressed.
    let ttfTotal = 0;
    let woff2Total = 0;
    for (const face of documentFontFaces) {
      const ttf = fs.statSync(new URL(`${fontDirectory}/${face.file}`, projectRoot)).size;
      const woff2Path = new URL(
        `${fontDirectory}/${face.file.replace(/\.ttf$/, '.woff2')}`,
        projectRoot
      );
      expect(fs.existsSync(woff2Path)).toBe(true);
      const woff2 = fs.statSync(woff2Path).size;
      expect(woff2).toBeLessThan(ttf / 2);
      ttfTotal += ttf;
      woff2Total += woff2;
    }
    expect(woff2Total).toBeLessThan(ttfTotal / 2);
  });
});

describe('the nested levels’ lightening steps', () => {
  it('leaves the Service Line and the Product at the block’s own tint and inks', () => {
    // The Product is the first level inside the block: it wears the block's own tint and
    // inks, so both steps must be an exact identity there — the same string, not a near one.
    expect(nestedLevelTintLighten(0)).toBe(0);
    expect(nestedLevelTintLighten(1)).toBe(0);
    expect(nestedLevelInkLighten(0)).toBe(0);
    expect(nestedLevelInkLighten(1)).toBe(0);
    expect(nestedLevelTint(1)).toBe(documentColours.componentTint);
    expect(nestedLevelInk(documentColours.textDark, 1)).toBe(documentColours.textDark);
    expect(nestedLevelInk(documentColours.brandGreen, 1)).toBe(documentColours.brandGreen);
  });

  it('prints a Component’s band 30% lighter and its inks one step below the Product row', () => {
    expect(nestedLevelTintLighten(2)).toBe(documentNestedLevels.tintLighten[2]);
    expect(nestedLevelInkLighten(2)).toBe(documentNestedLevels.inkLightenStep);
    // The block's tint 30% toward white, channel by channel, worked out by hand:
    // 245 + 10·0.3 = 248 (F8), 248 + 7·0.3 = 250.1 → 250 (FA), 253 + 2·0.3 = 253.6 → 254 (FE).
    expect(nestedLevelTint(2)).toBe('#F8FAFE');
    expect(nestedLevelInk(documentColours.textDark, 2)).toBe('#333A4A');
  });

  it('steps the left accent lighter at each level down, as the screen’s border opacities do', () => {
    // The screen sets the brand-blue border at 35% opacity on a Product's row and 20% on a
    // Component's; lightening toward white by the complementary fraction is the same blend.
    expect(nestedLevelAccentLighten(0)).toBe(0);
    expect(nestedLevelAccentLighten(1)).toBe(documentNestedLevels.accentLighten[1]);
    expect(nestedLevelAccentLighten(2)).toBe(documentNestedLevels.accentLighten[2]);
    // The brand blue #084091 lightened 65% toward white, channel by channel, by hand:
    // 8 + 247·0.65 = 168.55 → 169 (A9), 64 + 191·0.65 = 188.15 → 188 (BC),
    // 145 + 110·0.65 = 216.5 → 217 (D9).
    expect(nestedLevelAccent(1)).toBe('#A9BCD9');
    // And 80% toward white: 8 + 247·0.8 = 205.6 → 206 (CE), 64 + 191·0.8 = 216.8 → 217 (D9),
    // 145 + 110·0.8 = 233 (E9).
    expect(nestedLevelAccent(2)).toBe('#CED9E9');
    // The Component's segment is lighter than the Product row it belongs to.
    expect(nestedLevelAccent(2)).not.toBe(nestedLevelAccent(1));
  });

  it('clamps a level deeper than the block carries to the deepest one declared', () => {
    expect(nestedLevelTintLighten(9)).toBe(nestedLevelTintLighten(2));
    expect(nestedLevelInkLighten(9)).toBe(nestedLevelInkLighten(2));
    expect(nestedLevelAccentLighten(9)).toBe(nestedLevelAccentLighten(2));
    expect(nestedLevelTint(9)).toBe(nestedLevelTint(2));
    expect(nestedLevelAccent(9)).toBe(nestedLevelAccent(2));
    expect(nestedLevelInk(documentColours.textDark, 9)).toBe(
      nestedLevelInk(documentColours.textDark, 2)
    );
  });
});
