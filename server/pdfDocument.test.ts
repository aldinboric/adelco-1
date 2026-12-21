// The text path is the only place a name could still be misspelled on a document a customer
// keeps: with the shipped cuts carrying the full Latin alphabet, the sanitizer's one
// remaining job is a glyph none of those cuts has.

import { describe, expect, it } from 'vitest';
import {
  contentWidth,
  documentColours,
  documentContentTop,
  documentContinuationTop,
  documentFontFaces,
  documentFonts,
  documentHeader,
  documentInsets,
  documentNote,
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
  drawCellText,
  drawDocumentHeader,
  drawRowBand,
  drawTableHead,
  drawTotalsBar,
  finishDocument,
  fitColumns,
  widenColumnByThird,
  blockRoom,
  footerNoteLayout,
  measureCellHeight,
  rowFitsOnPage,
  textForCoverage,
  textInk,
  type DocumentColumn,
  type DocumentColumnSpec,
  type DocumentNote,
  type DocumentTotalsBar,
} from './pdfDocument.ts';
import { strokePaths, textRuns, type TextRun } from './testPdfText.ts';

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
    // A bar that would cross the bottom margin: it moves to the top of a new page, whole —
    // under the header that page carries like every other.
    const moved = drawTotalsBar(doc, bar('Grand Total'), tableBreakGuardY - documentTotalsBar.height + 1);
    expect(moved.top).toBe(documentContentTop);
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
    const label = 'Total\nPrice';
    // The head prints the label as the column declares it, tracked; the fit has to reserve
    // exactly that.
    doc.font(documentFonts.bodySemibold).fontSize(documentSizes.tableHeadLabel);
    const printed = label.split('\n')[0];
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
    expect(words).toEqual(expect.arrayContaining(['Total', 'Price']));
    expect(words).not.toContain('Tota');
  });
});

describe('widening a column by a third', () => {
  /** Columns laid out from the left margin, in the widths given. */
  const columns = (widths: number[]): DocumentColumn[] => {
    let x = documentPage.margin;
    return widths.map((w, i) => {
      const column: DocumentColumn = { label: String(i), x, w, align: 'center' };
      x += w;
      return column;
    });
  };

  it('grows the column by exactly a third when the others can fund it', () => {
    // 60 + 120 + 90 + 150 + 112 = 532, the page's whole content width; the fourth column is
    // grown. The others hold 52 above what they must keep — enough for the third of 50.
    const cols = columns([60, 120, 90, 150, 112]);
    const kept = [50, 100, 80, 999, 100]; // kept[3] is ignored: the receiver never gives.
    widenColumnByThird(cols, 3, kept);

    // The full third, no more and no less.
    expect(cols[3].w).toBeCloseTo(200, 6);
    // Each giver gives in proportion to its room above what it must keep, and never below it.
    const factor = 50 / 52;
    expect(cols[0].w).toBeCloseTo(60 - 10 * factor, 6);
    expect(cols[1].w).toBeCloseTo(120 - 20 * factor, 6);
    expect(cols[2].w).toBeCloseTo(90 - 10 * factor, 6);
    expect(cols[4].w).toBeCloseTo(112 - 12 * factor, 6);
    for (const [i, column] of cols.entries()) {
      if (i !== 3) expect(column.w).toBeGreaterThanOrEqual(kept[i] - 0.01);
    }
    // The total width is preserved and the columns re-placed from the left margin, so the
    // table still ends exactly on the right margin.
    expect(cols.reduce((sum, column) => sum + column.w, 0)).toBeCloseTo(532, 6);
    expect(cols[0].x).toBeCloseTo(documentPage.margin, 6);
    for (let i = 1; i < cols.length; i++) {
      expect(cols[i].x).toBeCloseTo(cols[i - 1].x + cols[i - 1].w, 6);
    }
    expect(cols[4].x + cols[4].w).toBeCloseTo(documentPage.width - documentPage.margin, 6);
  });

  it('keeps what the others gave when their room cannot fund the whole third', () => {
    // The others hold only 8 above what they must keep — short of the third of 50 — so the
    // column takes all 8 and every giver comes to rest exactly on what it must keep.
    const cols = columns([60, 120, 90, 150, 112]);
    const kept = [58, 118, 88, 0, 110];
    widenColumnByThird(cols, 3, kept);

    expect(cols[3].w).toBeCloseTo(158, 6);
    expect(cols[0].w).toBeCloseTo(58, 6);
    expect(cols[1].w).toBeCloseTo(118, 6);
    expect(cols[2].w).toBeCloseTo(88, 6);
    expect(cols[4].w).toBeCloseTo(110, 6);
    expect(cols.reduce((sum, column) => sum + column.w, 0)).toBeCloseTo(532, 6);
  });

  it('changes nothing when no other column holds anything above what it must keep', () => {
    const cols = columns([60, 120, 90, 150, 112]);
    const before = cols.map((column) => ({ x: column.x, w: column.w }));
    widenColumnByThird(cols, 3, [60, 120, 90, 0, 112]);
    expect(cols.map((column) => ({ x: column.x, w: column.w }))).toEqual(before);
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

describe('the page footer', () => {
  const note: DocumentNote = {
    text: 'Find out more by visiting us at ',
    link: { text: 'adelcohomeservices.ca', url: 'https://adelcohomeservices.ca' },
  };

  /**
   * The runs a note is drawn as. A note wraps greedily and stretches a full line to the margins,
   * so it is set word by word: its words arrive as one run each, which is what these tests read.
   */
  const noteRuns = (runs: TextRun[]) => runs.filter((run) => run.size === documentSizes.footerNote);

  it('closes the document with the note on its last page, its address linked and green', async () => {
    const doc = createDocument();
    doc.addPage();
    const pdf = await finishDocument(doc, { footerNote: note });

    const pages = textRuns(pdf);
    expect(pages).toHaveLength(2);

    // The first page carries the footer and no note; the last one carries both.
    expect(noteRuns(pages[0])).toHaveLength(0);
    const page = pages[1];
    const printed = noteRuns(page);
    // The sentence, word for word, with the address as its last word.
    expect(printed.map((run) => run.text)).toEqual([
      ...note.text.trim().split(' '),
      note.link.text,
    ]);
    // The sentence begins on the margin and the address closes it, in the brand green.
    const lead = printed[0];
    const address = printed[printed.length - 1];
    expect(lead.x).toBeCloseTo(documentPage.margin, 2);
    expect(address.ink).toBe(documentColours.brandGreen.toUpperCase());
    // Every word sits above the rule. `run.y` is the baseline, from the page's bottom edge.
    for (const run of printed) {
      expect(run.size).toBe(documentSizes.footerNote);
      expect(documentPage.height - run.y).toBeLessThan(documentPage.footer.ruleY);
    }
    // The page number is still the last word, below the rule.
    expect(page.some((run) => /^Page \d+ of 2$/.test(run.text))).toBe(true);

    // One link annotation, on the last page, over the address alone.
    const uris = pdf
      .toString('latin1')
      .match(new RegExp(`/URI \\(${note.link.url}\\)`, 'g'));
    expect(uris).toHaveLength(1);
  });

  it('sets a note’s closing paragraph under it, one paragraph gap below its last line', async () => {
    // A note signs off with a paragraph of its own — the quote's thank-you — rather than running
    // on from its last line: the block grows by the gap and by that line, and the words are set
    // from the left margin in the note's own ink, with no link annotation of their own.
    const signed: DocumentNote = { ...note, closing: 'Thank you for your business!' };
    const plain = footerNoteLayout(createDocument(), note);
    const doc = createDocument();
    const layout = footerNoteLayout(doc, signed);

    expect(layout.lines).toEqual(plain.lines);
    expect(layout.closingLines).toEqual(['Thank you for your business!']);
    expect(layout.height).toBeCloseTo(plain.height + documentNote.paragraphGap + layout.lineStep, 2);
    // The block still closes on the rule from below, its closing line the last of it.
    expect(layout.top + layout.height).toBeCloseTo(
      documentPage.footer.ruleY - documentPage.footer.noteGap,
      2
    );

    const printed = noteRuns(textRuns(await finishDocument(doc, { footerNote: signed }))[0]);
    const closing = signed.closing!.split(' ');
    const printedClosing = printed.slice(printed.length - closing.length);
    expect(printedClosing.map((run) => run.text)).toEqual(closing);
    expect(printedClosing[0].x).toBeCloseTo(documentPage.margin, 2);
    for (const run of printedClosing) {
      expect(run.y).toBeCloseTo(printedClosing[0].y, 2);
      expect(run.ink).toBe(documentColours.textMuted.toUpperCase());
    }
    // One line advance and one paragraph gap under the line above it, measured baseline to
    // baseline on the page itself.
    expect(printedClosing[0].y).toBeCloseTo(
      printed[printed.length - closing.length - 1].y - (layout.lineStep + documentNote.paragraphGap),
      2
    );
    // The address is still the only link on the page.
    const raw = (await finishDocument(createDocument(), { footerNote: signed })).toString('latin1');
    expect(raw.match(new RegExp(`/URI \\(${note.link.url}\\)`, 'g'))).toHaveLength(1);
  });

  it('leaves the footer bare on a document that carries no note', async () => {
    const doc = createDocument();
    const words = textRuns(await finishDocument(doc)).flat().map((run) => run.text);
    expect(words).toEqual([pageFooterLabel(1, 1)]);
    expect((await finishDocument(createDocument())).toString('latin1')).not.toContain('/URI');
  });

  it('wraps a sentence wider than the page and reserves the block it takes', async () => {
    const long: DocumentNote = {
      text: 'Did you know that Adelco Inc. offers a 25-year warranty on most of its installations and work? Find out more by visiting us at ',
      link: note.link,
    };
    const doc = createDocument();
    const layout = footerNoteLayout(doc, long);

    // Two lines at least, none of them past the margin, the address closing the last one.
    expect(layout.lines.length).toBeGreaterThan(1);
    expect(layout.lines[layout.lines.length - 1].endsWith(long.link.text)).toBe(true);
    doc.font(documentFonts.body).fontSize(documentSizes.footerNote);
    for (const line of layout.lines) {
      expect(doc.widthOfString(line)).toBeLessThanOrEqual(contentWidth());
    }

    // The block closes on the rule from below, and the content has to stop above it.
    const bottom = layout.top + layout.lines.length * layout.lineStep;
    expect(bottom).toBeCloseTo(documentPage.footer.ruleY - documentPage.footer.noteGap, 2);
    expect(layout.contentBottom).toBeCloseTo(
      layout.top - documentPage.footer.noteContentGap,
      2
    );
    expect(layout.contentBottom).toBeLessThan(tableBreakGuardY);
    // A row that ends on the reserved bottom still fits; one point lower does not.
    expect(rowFitsOnPage(layout.contentBottom - 1, 1, layout.contentBottom)).toBe(true);
    expect(rowFitsOnPage(layout.contentBottom, 1, layout.contentBottom)).toBe(false);

    // Every line reaches the page, word for word — the address as the green tail it is drawn as.
    const printed = noteRuns(textRuns(await finishDocument(doc, { footerNote: long }))[0]);
    expect(printed.map((run) => run.text).join(' ')).toBe(`${long.text}${long.link.text}`.trim());
    expect(printed[printed.length - 1].ink).toBe(documentColours.brandGreen.toUpperCase());
  });
});

describe('the header every page carries', () => {
  const header = { title: 'Colors Catalog', identifier: 'Generated: 2026-01-01' };
  /** Everything the band prints: the lockup's four parts, the title and the identifier. */
  const parts = [
    'AdelCo Inc.',
    'WorkSafeBC: 201 255 418',
    'Office: (604) 676 2155',
    'WhatsApp: (604) 369 9634',
    'COLORS CATALOG',
    'Generated: 2026-01-01',
  ];

  it('opens a page’s content on the one line every page starts at', async () => {
    const doc = createDocument();
    expect(await drawDocumentHeader(doc, header)).toBe(documentContentTop);
    // The band closes on the rule above that line, so nothing of it sits over the content.
    expect(documentHeader.top + documentHeader.ruleOffset).toBeLessThan(documentContentTop);
  });

  it('stamps the one declared header on the first page and on every page after it', async () => {
    const doc = createDocument();
    doc.addPage();
    doc.addPage();
    const pages = textRuns(await finishDocument(doc, { header }));
    expect(pages).toHaveLength(3);

    // Each part on the line it is set on, page by page: a page a document breaks onto opens
    // exactly as the page before it did, rather than starting under a bare table head.
    const baselines = pages.map((runs) =>
      parts.map((part) => {
        const run = runs.find((candidate) => candidate.text === part);
        expect(run, part).toBeDefined();
        return run!.y;
      })
    );
    for (const page of baselines) expect(page).toEqual(baselines[0]);
  });
});

describe('a cell', () => {
  it('keeps the last line of a text it has to cut inside its band', async () => {
    const doc = createDocument();
    const rowTop = 200;
    const bandHeight = 70;
    const text = 'Install below the existing soffit, overlapping the old flashing by two inches. '.repeat(
      20
    );
    doc.font(documentFonts.body).fontSize(documentSizes.tableBody);
    // More text than the band holds: the cell cuts it, as a table does at the foot of a page.
    expect(measureCellHeight(doc, text, { width: 220 })).toBeGreaterThan(bandHeight);

    drawCellText(doc, text, documentPage.margin, rowTop, bandHeight, {
      width: 220,
      height: bandHeight - 8,
      ellipsis: true,
    });
    // The cell's own lines: the page number beneath the rule is not part of the band.
    const runs = textRuns(await finishDocument(doc))[0].filter(
      (run) => run.size === documentSizes.tableBody
    );
    expect(runs.length).toBeGreaterThan(1);
    for (const run of runs) {
      // `run.y` is the baseline, from the page's bottom edge: no line of the cell — its
      // descenders included — reaches past the band's own last point.
      expect(documentPage.height - run.y + run.size * 0.2).toBeLessThanOrEqual(rowTop + bandHeight);
    }
  });
});

describe('the room a row keeps for the block under it', () => {
  const padY = 4.5;
  const twoLines = [15, 15];
  // A page's content closes here, and a continuation page's table opens here.
  const bottom = tableBreakGuardY;

  it('keeps a block that fits a page whole, with the room kept under it', () => {
    // Only 35 points are left under the row: one line fits, the comment's second does not. The
    // block is not cut for that — the row keeps the whole block and the bar, and moves instead.
    const room = blockRoom(40, twoLines, bottom - 35, bottom, padY, documentTotalsBar.height);
    expect(room).toBe(39 + documentTotalsBar.height);
  });

  it('measures a block taller than a page segment by segment', () => {
    const manyLines = Array.from({ length: 60 }, () => 15);
    // A fresh page holds 40 of those lines, so the row keeps the first segment, not the block.
    const room = blockRoom(40, manyLines, documentContinuationTop, bottom, padY, documentTotalsBar.height);
    expect(room).toBeLessThan(padY * 2 + 60 * 15);
    expect(room).toBeGreaterThan(0);
  });

  it('reserves the room kept under a row that carries no block', () => {
    expect(blockRoom(40, [], bottom - 35, bottom, padY, documentTotalsBar.height)).toBe(
      documentTotalsBar.height
    );
  });
});
