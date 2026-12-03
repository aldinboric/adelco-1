// The text path is the only place a name could still be misspelled on a document a customer
// keeps: with the shipped cuts carrying the full Latin alphabet, the sanitizer's one
// remaining job is a glyph none of those cuts has.

import { describe, expect, it } from 'vitest';
import {
  documentFontFaces,
  documentFonts,
  documentHeader,
  documentInsets,
  documentPage,
  documentRules,
  documentSizes,
  documentTotalsBar,
  documentTracking,
  pageFooterLabel,
  tableBreakGuardY,
} from '../shared/documentStyle.ts';
import {
  createDocument,
  documentText,
  drawDocumentHeader,
  drawRowBand,
  drawTableHead,
  drawTotalsBar,
  finishDocument,
  fitColumns,
  rowFitsOnPage,
  textForCoverage,
  textInk,
  type DocumentColumnSpec,
  type DocumentTotalsBar,
} from './pdfDocument.ts';
import { strokePaths, textRuns } from './testPdfText.ts';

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
    const moved = drawTotalsBar(doc, bar('Grand Total'), tableBreakGuardY - documentTotalsBar.height + 1);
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
    const placed = drawTotalsBar(doc, twoLines, 300);
    expect(placed.top).toBe(300);
    expect(placed.bottom - placed.top).toBe(documentTotalsBar.seniorHeight);
  });

  it('closes its bottom corners in a right angle, its top rule spanning the frame', async () => {
    const doc = createDocument();
    drawTotalsBar(doc, bar('Grand Total'), 300);
    const stroked = strokePaths(await finishDocument(doc)).flat();

    const left = documentPage.margin;
    const right = documentPage.width - documentPage.margin;
    const bottom = 300 + documentTotalsBar.height;
    // The two side edges and the rule below them are one stroke, so the corners are mitred
    // rather than the rule's own half-width hanging below the end of each edge.
    expect(stroked).toContainEqual([
      [left, 300],
      [left, bottom],
      [right, bottom],
      [right, 300],
    ]);
    // The brand rule reaches the frame's outer extent, half a hairline past each side edge.
    const edge = documentRules.hairline / 2;
    expect(stroked).toContainEqual([
      [left - edge, 300],
      [right + edge, 300],
    ]);
  });
});

describe('the row band', () => {
  /** One column filling the table's width: the frame's own two edges are all it has. */
  const column: DocumentColumnSpec = {
    label: 'Customer',
    align: 'left',
    minW: 90,
    padX: documentInsets.cell * 2,
    headerFont: documentFonts.bodySemibold,
    headerSize: documentSizes.tableHeadLabel,
    cells: [{ text: 'Albina Borić', font: documentFonts.body, size: documentSizes.tableBody }],
  };

  it('closes its bottom corners in a right angle', async () => {
    const doc = createDocument();
    const columns = fitColumns(doc, 1, [column]);
    // A band at the table's bottom: its rule below and its two side edges are one stroke.
    drawRowBand(doc, 300, 28, columns);
    const stroked = strokePaths(await finishDocument(doc)).flat();

    const left = documentPage.margin;
    const right = documentPage.width - documentPage.margin;
    expect(stroked).toContainEqual([
      [left, 300],
      [left, 328],
      [right, 328],
      [right, 300],
    ]);
    // Nothing else draws the rule: a lone horizontal stroke would leave the corner stepped.
    expect(stroked.filter((path) => path.length === 2 && path[0][1] === 328)).toEqual([]);
  });
});

describe('the table head', () => {
  /** One column whose floor is its own label: nothing else decides how wide it gets. */
  const spec = (label: string): DocumentColumnSpec => ({
    label,
    align: 'right',
    minW: 10,
    padX: documentInsets.cell * 2,
    headerFont: documentFonts.bodySemibold,
    headerSize: documentSizes.tableHeadLabel,
    cells: [],
  });

  it('fits a column to its label as the head prints it, tracking included', async () => {
    const doc = createDocument();
    const label = 'Additional\nCosts';
    // The head prints the label upper-cased and tracked; the fit has to reserve exactly that.
    doc.font(documentFonts.bodySemibold).fontSize(documentSizes.tableHeadLabel);
    const printed = label.toUpperCase().split('\n')[0];
    const needed = doc.widthOfString(printed) + documentTracking.tableHeadLabel * printed.length;

    // The tightest page there is: the column is forced down to its own label's floor.
    const [column] = fitColumns(doc, 1, [spec(label)]);
    // The room the fit reserves, against the room the label needs — the same sum, measured
    // in a different order, so a sub-point tolerance rather than an exact equality.
    expect(column.w - documentInsets.cell * 2).toBeGreaterThanOrEqual(needed - 0.01);

    drawTableHead(doc, documentPage.margin, [column], documentInsets.cell);
    const words = textRuns(await finishDocument(doc))
      .flat()
      .map((run) => run.text);
    expect(words).toEqual(expect.arrayContaining(['ADDITIONAL', 'COSTS']));
    expect(words).not.toContain('ADDITION');
  });
});

describe('the company lockup', () => {
  /** The four parts as they print, each in the cut and size that sets it. */
  const parts = [
    { printed: 'AdelCo Inc.', font: documentFonts.displayBold, size: documentSizes.companyName },
    {
      printed: 'WorkSafeBC: 201 255 418',
      font: documentFonts.bodySemibold,
      size: documentSizes.eyebrow,
    },
    { printed: 'Office: (604) 676 2155', font: documentFonts.body, size: documentSizes.contact },
    { printed: 'WhatsApp: (604) 369 9634', font: documentFonts.body, size: documentSizes.contact },
  ];

  it('stands as tall as the mark beside it, with one space between its four parts', async () => {
    const doc = createDocument();
    await drawDocumentHeader(doc, { title: 'Colors Catalog', identifier: 'Generated: 2026-01-01' });
    const runs = textRuns(await finishDocument(doc))[0].filter((run) =>
      parts.some((part) => part.printed === run.text)
    );
    expect(runs.map((run) => run.text)).toEqual(parts.map((part) => part.printed));

    // Each run's baseline, and the ink the cut puts above and below it, give the band the
    // part actually covers — what the eye sees, not the line box PDFKit would report.
    const bands = runs.map((run, i) => {
      const ink = textInk(parts[i].font, run.text, parts[i].size);
      const top = documentPage.height - run.y - ink.above;
      return { top, bottom: top + ink.above + ink.below };
    });

    const blockTop = documentHeader.top + documentHeader.logoOffset;
    expect(bands[0].top).toBeCloseTo(blockTop, 2);
    expect(bands[bands.length - 1].bottom).toBeCloseTo(blockTop + documentHeader.logoHeight, 2);

    const gaps = bands.slice(1).map((band, i) => band.top - bands[i].bottom);
    expect(gaps).toHaveLength(3);
    for (const gap of gaps) expect(gap).toBeCloseTo(gaps[0], 2);
    expect(gaps[0]).toBeGreaterThan(0);
  });
});

describe("the header's right block", () => {
  /** The title, the identifier and the name whose upper edge they have to share. */
  const title = {
    printed: 'COLORS CATALOG',
    font: documentFonts.bodySemibold,
    size: documentSizes.eyebrow,
  };
  const identifier = {
    printed: 'Generated: 2026-01-01',
    font: documentFonts.mono,
    size: documentSizes.identifier,
  };
  const name = {
    printed: 'AdelCo Inc.',
    font: documentFonts.displayBold,
    size: documentSizes.companyName,
  };

  /** The band a run covers once its line box is discounted for the ink it does not fill. */
  const bandOf = (
    run: { text: string; y: number },
    part: { font: Parameters<typeof textInk>[0]; size: number }
  ) => {
    const ink = textInk(part.font, run.text, part.size);
    const top = documentPage.height - run.y - ink.above;
    return { top, bottom: top + ink.above + ink.below };
  };

  it('begins on the mark and the company name’s one upper edge', async () => {
    const doc = createDocument();
    await drawDocumentHeader(doc, { title: 'Colors Catalog', identifier: identifier.printed });
    const runs = textRuns(await finishDocument(doc))[0];

    const found = (part: { printed: string }) => {
      const run = runs.find((candidate) => candidate.text === part.printed);
      expect(run, part.printed).toBeDefined();
      return run as { text: string; y: number };
    };

    const markTop = documentHeader.top + documentHeader.logoOffset;
    const nameBand = bandOf(found(name), name);
    const titleBand = bandOf(found(title), title);

    expect(nameBand.top).toBeCloseTo(markTop, 2);
    expect(titleBand.top).toBeCloseTo(nameBand.top, 2);
    // The identifier is set the declared gap under the title's ink, not under its line box.
    expect(bandOf(found(identifier), identifier).top).toBeCloseTo(
      titleBand.bottom + documentHeader.identifierGap,
      2
    );
  });
});
