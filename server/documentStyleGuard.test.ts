// The cheap guard the whole restyle exists for: a document builder may not reintroduce a
// colour literal or a font-family name of its own. Everything a document draws comes from
// `shared/documentStyle.ts` by role, so the next builder — or the next contributor — cannot
// quietly invent a fifth style.
//
// The scope is every document-layer module (`server/pdf*.ts`) and every server or shared
// module that imports the token module — all three builders now, so nothing that draws a
// document sits outside it. The last check keeps them on the shared chrome: a builder that
// hand-rolls a table head, a row rule or a footer would stop importing the primitive that
// draws it.

import fs from 'fs';
import { describe, expect, it } from 'vitest';
import { documentColours, documentFamilies } from '../shared/documentStyle.ts';

const projectRoot = new URL('..', import.meta.url);
const roots = ['server', 'shared'];

const HEX_LITERAL = /#[0-9a-fA-F]{3,8}\b/g;

/** The shipped families, plus the built-in faces a document must never fall back to. */
const FORBIDDEN_FAMILIES = [
  ...Object.values(documentFamilies),
  'Helvetica',
  'Arial',
  'Times',
  'Courier',
  'Symbol',
  'ZapfDingbats',
];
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
/** The three document builders, as opposed to the drawing layer they share. */
const builders = all.filter(
  (source) => /^server\/pdf(?!Document)[^/]*\.ts$/.test(source.path)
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
    expect('doc.font("Courier")'.match(FAMILY_LITERAL)).not.toBeNull();
    expect('doc.font(documentFonts.body)'.match(FAMILY_LITERAL)).toBeNull();
  });

  it('draws every table, row rule and footer with the shared primitives', () => {
    // Every document is drawn from `pdfDocument.ts`: the head, the row rule and the footer
    // are primitives, not something a builder assembles. A builder lands in this list by
    // itself and has to call them too.
    expect(builders.map((file) => file.path).sort()).toEqual([
      'server/pdfColorsCatalog.ts',
      'server/pdfProductsCatalog.ts',
      'server/pdfQuote.ts',
      'server/pdfServiceQuote.ts',
      'server/pdfServicesCatalog.ts',
    ]);
    for (const builder of builders) {
      for (const primitive of ['drawTableHead', 'drawRowBand']) {
        expect(builder.text, `${builder.path} should call ${primitive}`).toMatch(
          new RegExp(`\\b${primitive}\\(`)
        );
      }
    }
    // The chrome stamped once a document is composed: a catalog finishes its own document, and
    // the two quote documents open and close the one sheet `pdfQuote.ts` declares for both.
    for (const catalog of ['server/pdfColorsCatalog.ts', 'server/pdfProductsCatalog.ts', 'server/pdfServicesCatalog.ts']) {
      const builder = builders.find((file) => file.path === catalog)!;
      expect(builder.text, `${catalog} should close through finishDocument`).toMatch(
        /\bfinishDocument\(/
      );
    }
    for (const quote of ['server/pdfQuote.ts', 'server/pdfServiceQuote.ts']) {
      const builder = builders.find((file) => file.path === quote)!;
      for (const sheet of ['openQuoteSheet', 'closeQuoteSheet']) {
        expect(builder.text, `${quote} should call ${sheet}`).toMatch(new RegExp(`\\b${sheet}\\(`));
      }
    }
  });

  it('closes the quote on the one bar', () => {
    // The quote is the only document left that carries a total.
    const source = all.find((file) => file.path === 'server/pdfQuote.ts');
    expect(source, 'server/pdfQuote.ts').toBeDefined();
    expect(source!.text, 'server/pdfQuote.ts should call drawTotalsBar').toMatch(/\bdrawTotalsBar\(/);
  });
});
