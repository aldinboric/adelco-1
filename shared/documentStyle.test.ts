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
  fontDirectory,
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
    const expected = documentFontFaces.map((face) => ({
      family: face.family,
      weight: String(face.weight),
      src: `/assets/fonts/${face.file}`,
    }));

    const served = faces.map((face) => ({
      family: face.family,
      weight: face.weight,
      src: face.src.match(/url\(["']?([^"')]+)["']?\)/)?.[1] ?? face.src,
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
});
