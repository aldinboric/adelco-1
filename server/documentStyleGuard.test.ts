// The cheap guard the whole restyle exists for: a document builder may not reintroduce a
// colour literal or a font-family name of its own. Everything a document draws comes from
// `shared/documentStyle.ts` by role, so the next builder — or the next contributor — cannot
// quietly invent a fifth style.
//
// The scope is every document-layer module (`server/pdf*.ts`) and, so it widens by itself as
// the remaining documents migrate, every server or shared module that imports the token
// module. The three builders still drawing in a built-in face are outside it until their own
// tickets move them onto the tokens.

import fs from 'fs';
import { describe, expect, it } from 'vitest';
import { documentColours, documentFamilies } from '../shared/documentStyle.ts';

const projectRoot = new URL('..', import.meta.url);
const roots = ['server', 'shared'];

const HEX_LITERAL = /#[0-9a-fA-F]{3,8}\b/g;

/** The shipped families, plus the built-in faces a document must never fall back to. */
const FORBIDDEN_FAMILIES = [...Object.values(documentFamilies), 'Helvetica', 'Arial', 'Times'];
const FAMILY_LITERAL = new RegExp(`["'\`](?:${FORBIDDEN_FAMILIES.join('|')})["'\`]`, 'g');

interface Source {
  path: string;
  text: string;
}

function tsFiles(directory: string): Source[] {
  return fs
    .readdirSync(new URL(directory, projectRoot), { withFileTypes: true })
    .flatMap((entry): Source[] => {
      const path = `${directory}${entry.name}`;
      if (entry.isDirectory()) return tsFiles(`${path}/`);
      if (!entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) return [];
      return [{ path, text: fs.readFileSync(new URL(path, projectRoot), 'utf8') }];
    });
}

const all = roots.flatMap((root) => tsFiles(`${root}/`));
const documents = all.filter(
  (source) =>
    /(^|\/)pdf[^/]*\.ts$/.test(source.path) || source.text.includes('documentStyle.ts')
);

function literals(files: Source[], pattern: RegExp): string[] {
  return files.flatMap((file) =>
    (file.text.match(pattern) ?? []).map((literal) => `${file.path}: ${literal}`)
  );
}

describe('the document layer', () => {
  it('carries no colour literal', () => {
    expect(literals(documents, HEX_LITERAL)).toEqual([]);
  });

  it('carries no font-family name', () => {
    expect(literals(documents, FAMILY_LITERAL)).toEqual([]);
  });

  it('scans the document modules rather than an empty list', () => {
    expect(all.length).toBeGreaterThan(5);
    expect(documents.map((file) => file.path).sort()).toEqual(
      expect.arrayContaining(['server/pdfDocument.ts', 'server/pdfColorsCatalog.ts'])
    );
    // The tokens are what the guard protects; if they stop looking like literals, the
    // checks above would pass vacuously.
    expect(documentColours.brandBlue).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(Object.values(documentFamilies)).toHaveLength(3);
  });

  it('recognises a literal when a builder carries one', () => {
    expect('doc.fillColor("#FF0000")'.match(HEX_LITERAL)).not.toBeNull();
    expect('doc.font("Inter")'.match(FAMILY_LITERAL)).not.toBeNull();
    expect('doc.font("Helvetica")'.match(FAMILY_LITERAL)).not.toBeNull();
    expect('doc.font(documentFonts.body)'.match(FAMILY_LITERAL)).toBeNull();
  });
});
