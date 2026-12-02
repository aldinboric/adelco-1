// The text path is the only place a name could still be misspelled on a document a customer
// keeps: with the shipped cuts carrying the full Latin alphabet, the sanitizer's one
// remaining job is a glyph none of those cuts has.

import { describe, expect, it } from 'vitest';
import {
  documentFontFaces,
  documentPage,
  documentTotalsBar,
  pageFooterLabel,
  tableBreakGuardY,
} from '../shared/documentStyle.ts';
import {
  createDocument,
  documentText,
  drawTotalsBar,
  rowFitsOnPage,
  textForCoverage,
  type DocumentTotalsBar,
} from './pdfDocument.ts';

/** The bar the quote and the register both close on, with the one line they both print. */
const bar = (label: string): DocumentTotalsBar => ({
  summary: '1 item(s)',
  lines: [{ label, amountCents: 100_00 }],
});

describe('document text', () => {
  it('keeps Croatian diacritics in every shipped cut', () => {
    const name = 'Borić — Đakovo, Šibenik, Čakovec, Županja';
    for (const role of documentFontFaces.map((face) => face.role)) {
      expect(documentText(role, name)).toBe(name);
    }
  });

  it('folds only a character none of the shipped cuts carries', () => {
    const coverage = new Set([...'BoricDakovoSibenik'].map((ch) => ch.codePointAt(0) ?? -1));

    // `ć` is absent from this coverage but its base letter is there.
    expect(textForCoverage('Borić', coverage)).toBe('Boric');
    // A character with no base letter at all has nowhere to go.
    expect(textForCoverage('漢', coverage)).toBe('?');
    // What is carried is printed exactly.
    expect(textForCoverage('Dakovo', coverage)).toBe('Dakovo');
  });

  it('keeps a line break a line break — a multi-line cell breaks, it does not print a mark', () => {
    const coverage = new Set([...'Aluminum: $5.10Metal'].map((ch) => ch.codePointAt(0) ?? -1));
    expect(textForCoverage('Aluminum: $5.10\nMetal', coverage)).toBe('Aluminum: $5.10\nMetal');
  });
});

describe('the page', () => {
  it('breaks a table row at the bottom margin', () => {
    expect(tableBreakGuardY).toBe(documentPage.height - documentPage.margin);
    expect(rowFitsOnPage(tableBreakGuardY - 28, 28)).toBe(true);
    expect(rowFitsOnPage(tableBreakGuardY - 27, 28)).toBe(false);
  });

  it('numbers its pages', () => {
    expect(pageFooterLabel(1, 1)).toBe('Page 1 of 1');
    expect(pageFooterLabel(2, 5)).toBe('Page 2 of 5');
  });
});

describe('the totals bar', () => {
  it('starts a new page rather than being split when it does not fit', () => {
    const doc = createDocument();
    // A bar that would cross the bottom margin: it moves to the top of a new page, whole.
    const moved = drawTotalsBar(
      doc,
      bar('Grand Total'),
      tableBreakGuardY - documentTotalsBar.height + 1,
      documentPage.margin + 200
    );
    expect(moved.top).toBe(documentPage.margin);
    expect(moved.bottom - moved.top).toBe(documentTotalsBar.height);
  });

  it('stays where it was put when it fits, with the Senior Discount line', () => {
    const doc = createDocument();
    const twoLines = {
      summary: '1 item(s)',
      lines: [
        { label: 'Grand Total', amountCents: 600_00 },
        { label: '(-20%)', amountCents: 480_00 },
      ],
    };
    const placed = drawTotalsBar(doc, twoLines, 300, documentPage.margin + 200);
    expect(placed.top).toBe(300);
    expect(placed.bottom - placed.top).toBe(documentTotalsBar.seniorHeight);
  });
});
