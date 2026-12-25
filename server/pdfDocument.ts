/**
 * The one way a document is drawn: the six shipped cuts, the text path that no longer
 * folds a customer's name, and the primitives every builder shares — lockup, table head,
 * row rules, column fitting, and the chrome stamped once the document is composed: the
 * header on every page, the page number beneath them all.
 *
 * Nothing here carries a colour, a family, a size or a rule width: those come from
 * `shared/documentStyle.ts` by role. A builder that wants a money column asks for
 * `documentFonts.mono` at `documentSizes.money`; it never picks a number.
 */

import fs from 'fs';
import PDFDocument from 'pdfkit';
import sharp from 'sharp';
import { resolveSafeImagePath } from './db.ts';
import { formatCAD, splitCAD } from '../shared/format.ts';
import { hexToRgb, normalizeHexDisplay } from '../shared/hex.ts';
import {
  componentBlockHeight,
  contentWidth,
  documentColours,
  documentContentTop,
  documentContinuationTop,
  documentComponentBlock,
  documentFontFaces,
  documentFonts,
  documentHeader,
  documentInsets,
  documentMoney,
  documentNote,
  documentPage,
  documentRules,
  documentSizes,
  documentTable,
  documentTotalsBar,
  documentTracking,
  fontDirectory,
  pageFooterLabel,
  tableBreakGuardY,
  type DocumentFontRole,
} from '../shared/documentStyle.ts';

// ---------------------------------------------------------------------------
// The shipped cuts
// ---------------------------------------------------------------------------

/** Files resolve from the project root, not the working directory. */
const projectRoot = new URL('..', import.meta.url);

const fontBuffers = new Map<DocumentFontRole, Buffer>();
const coverageByRole = new Map<DocumentFontRole, ReadonlySet<number>>();

function faceFor(role: DocumentFontRole) {
  const face = documentFontFaces.find((f) => f.role === role);
  if (!face) throw new Error(`No font file is declared for role "${role}".`);
  return face;
}

function fontBufferFor(role: DocumentFontRole): Buffer {
  const cached = fontBuffers.get(role);
  if (cached) return cached;
  const face = faceFor(role);
  const buffer = fs.readFileSync(new URL(`${fontDirectory}/${face.file}`, projectRoot));
  fontBuffers.set(role, buffer);
  return buffer;
}

/** The code points a shipped cut carries, read from its own `cmap`. */
function readCodePoints(buf: Buffer): Set<number> {
  const numTables = buf.readUInt16BE(4);
  let cmapOffset = -1;
  for (let i = 0; i < numTables; i++) {
    const record = 12 + i * 16;
    if (buf.toString('latin1', record, record + 4) === 'cmap') {
      cmapOffset = buf.readUInt32BE(record + 8);
      break;
    }
  }
  if (cmapOffset < 0) throw new Error('Shipped font has no cmap table.');

  const points = new Set<number>();
  const numSubtables = buf.readUInt16BE(cmapOffset + 2);
  for (let i = 0; i < numSubtables; i++) {
    const record = cmapOffset + 4 + i * 8;
    const offset = cmapOffset + buf.readUInt32BE(record + 4);
    const format = buf.readUInt16BE(offset);
    if (format === 4) {
      const segCountX2 = buf.readUInt16BE(offset + 6);
      const endCodes = offset + 14;
      const startCodes = endCodes + segCountX2 + 2;
      for (let s = 0; s < segCountX2 / 2; s++) {
        const end = buf.readUInt16BE(endCodes + s * 2);
        const start = buf.readUInt16BE(startCodes + s * 2);
        // 0xffff closes the table; it carries no glyph.
        for (let cp = start; cp <= end && cp !== 0xffff; cp++) points.add(cp);
      }
    } else if (format === 12) {
      const numGroups = buf.readUInt32BE(offset + 12);
      for (let g = 0; g < numGroups; g++) {
        const group = offset + 16 + g * 12;
        const start = buf.readUInt32BE(group);
        const end = buf.readUInt32BE(group + 4);
        for (let cp = start; cp <= end; cp++) points.add(cp);
      }
    }
  }
  return points;
}

function coverageFor(role: DocumentFontRole): ReadonlySet<number> {
  const cached = coverageByRole.get(role);
  if (cached) return cached;
  const points = readCodePoints(fontBufferFor(role));
  coverageByRole.set(role, points);
  return points;
}

let unionCoverageCache: ReadonlySet<number> | null = null;

/** Every code point carried by any of the six cuts. */
function unionCoverage(): ReadonlySet<number> {
  if (!unionCoverageCache) {
    const points = new Set<number>();
    for (const face of documentFontFaces) {
      for (const cp of coverageFor(face.role)) points.add(cp);
    }
    unionCoverageCache = points;
  }
  return unionCoverageCache;
}

/**
 * A character none of the shipped cuts carries is the only thing the text path may still
 * substitute: it is reduced to its base letter when that letter is carried, and to `?`
 * otherwise. Everything else — `ć`, `đ`, `š` included — prints as typed. A line break is
 * not a character a face draws but an instruction the renderer obeys, so it always passes:
 * a multi-line cell breaks its lines, it does not print a mark for the break.
 */
export function textForCoverage(text: string, coverage: ReadonlySet<number>): string {
  let out = '';
  for (const ch of text) {
    if (ch === '\n' || ch === '\r') {
      out += ch;
      continue;
    }
    const cp = ch.codePointAt(0) ?? 0;
    if (coverage.has(cp)) {
      out += ch;
      continue;
    }
    const base = ch.normalize('NFD').replace(/[\u0300-\u036F]/g, '');
    out += base.length > 0 && [...base].every((c) => coverage.has(c.codePointAt(0) ?? -1))
      ? base
      : '?';
  }
  return out;
}

/** The text as the given role's face can actually draw it. */
export function documentText(fontRole: DocumentFontRole, text: string): string {
  return textForCoverage(text, coverageFor(fontRole));
}

// ---------------------------------------------------------------------------
// Document factory: buffered pages, registered cuts, coverage-aware text
// ---------------------------------------------------------------------------

const roleByFontName = new Map<string, DocumentFontRole>(
  documentFontFaces.map((face) => [documentFonts[face.role], face.role])
);

/** A document whose pages are buffered, so the footer can be stamped once the count is known. */
export function createDocument(): PDFKit.PDFDocument {
  const doc = new PDFDocument({
    size: 'LETTER',
    margin: documentPage.margin,
    bufferPages: true,
  });

  for (const face of documentFontFaces) {
    doc.registerFont(documentFonts[face.role], fontBufferFor(face.role));
  }

  const originalText = doc.text.bind(doc);
  const originalWidthOfString = doc.widthOfString.bind(doc);
  const originalHeightOfString = doc.heightOfString.bind(doc);
  const originalFont = doc.font.bind(doc);

  // Measuring and drawing must agree, so both go through the coverage of the face in use.
  let currentCoverage: ReadonlySet<number> | null = null;

  const sanitize = (text: string): string =>
    textForCoverage(String(text), currentCoverage ?? unionCoverage());

  const patched = doc as unknown as Record<string, unknown>;
  patched.font = (font: unknown, ...rest: unknown[]) => {
    const role = typeof font === 'string' ? roleByFontName.get(font) : undefined;
    currentCoverage = role ? coverageFor(role) : null;
    return (originalFont as (...args: unknown[]) => unknown)(font, ...rest);
  };
  patched.text = (text: string, ...rest: unknown[]) =>
    (originalText as (...args: unknown[]) => unknown)(sanitize(text), ...rest);
  patched.widthOfString = (text: string, options?: PDFKit.Mixins.TextOptions) =>
    originalWidthOfString(sanitize(text), options);
  patched.heightOfString = (text: string, options?: PDFKit.Mixins.TextOptions) =>
    originalHeightOfString(sanitize(text), options);

  return doc;
}

/**
 * One sentence a document sets above the footer rule, or that closes the quote's table: the
 * muted ink, with `link` printed in the brand green and clickable, and an optional paragraph
 * of its own beneath it. The footer note closes the document, so it prints on the last page
 * only; the quote's payment note opens its closing block. Absent from a document that carries
 * none.
 */
export interface DocumentNote {
  /** The sentence printed before the link, up to and including the space before it. */
  text: string;
  /** The words printed in the brand green and linked. */
  link: { text: string; url: string };
  /** What follows the link on its line — a closing period, a thank-you. */
  tail?: string;
  /**
   * A paragraph of its own under the note, set after the note's paragraph gap rather than run
   * on from its last line: what a note signs off with — the quote's thank-you.
   */
  closing?: string;
}

/**
 * What every page of a document carries, and what only its last one does: the header band,
 * stamped on the first page and on every continuation page alike, and — on the last page
 * only — the note above the footer rule. A document that declares neither still gets its
 * page numbers.
 */
interface DocumentChrome {
  header?: DocumentHeader;
  footerNote?: DocumentNote;
}

/**
 * Stamps the chrome on every page — the header band on the first page and on each
 * continuation page, the hairline and `Page X of Y` under the content, with the note above
 * the footer rule on the document's last page when there is one — then hands back the
 * finished bytes.
 */
export async function finishDocument(
  doc: PDFKit.PDFDocument,
  chrome: DocumentChrome = {}
): Promise<Buffer> {
  if (chrome.header) await stampPageHeaders(doc, chrome.header);
  stampPageFooters(doc, chrome.footerNote);
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

/**
 * The header is the first thing a reader meets on a page, and every page carries the same
 * one: the lockup, the title and the identifier, and the brand rule that closes the band —
 * stamped on the first page and on each continuation page, so a page a table breaks onto
 * opens exactly as the page it came from did. It is stamped once the document is composed,
 * which is why no builder draws it and why it cannot be left off a page the builder did not
 * foresee. The bottom margin is released while it is drawn so nothing it prints can push a
 * new page into existence.
 */
async function stampPageHeaders(doc: PDFKit.PDFDocument, header: DocumentHeader): Promise<void> {
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);

    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;

    await drawDocumentHeader(doc, header);

    doc.page.margins.bottom = bottom;
  }
}

/**
 * The footer is the last thing drawn: a hairline and the page number inside the bottom
 * margin, on the first page and on every continuation page, and the note above the rule that
 * closes the document — on its last page only. The bottom margin is released while it is
 * drawn so nothing it prints can push a new page into existence.
 */
function stampPageFooters(doc: PDFKit.PDFDocument, note?: DocumentNote): void {
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);

    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;

    if (note && i === range.count - 1) {
      drawNote(doc, note, footerNoteLayout(doc, note));
    }

    doc.save();
    doc
      .moveTo(documentPage.margin, documentPage.footer.ruleY)
      .lineTo(documentPage.width - documentPage.margin, documentPage.footer.ruleY)
      .lineWidth(documentRules.hairline)
      .strokeColor(documentColours.hairline)
      .stroke();
    doc.restore();

    doc
      .font(documentFonts.body)
      .fontSize(documentSizes.pageFooter)
      .fillColor(documentColours.textMuted)
      .text(pageFooterLabel(i + 1, range.count), documentPage.margin, documentPage.footer.labelY, {
        align: 'right',
        width: contentWidth(),
        lineBreak: false,
      });

    doc.page.margins.bottom = bottom;
  }
}

/** A note's own measurements, before it is placed: what it says and how wide it sets. */
interface NoteMetrics {
  /**
   * The sentence's lines — the note's first paragraph — in the order they print, wrapped to
   * the content width.
   */
  lines: string[];
  /** The closing paragraph's lines, in the order they print; empty when the note has none. */
  closingLines: string[];
  /** One line's advance, box to box. */
  lineStep: number;
  /** How wide the link prints, so the annotation over it covers exactly those glyphs. */
  linkWidth: number;
  /** The block's height: both paragraphs' lines, box to box, and the gap between them. */
  height: number;
}

/** The note as it lands on the page: its measurements and where the block sits. */
export interface NoteLayout extends NoteMetrics {
  /** The top of the first line's box, from the page's top edge. */
  top: number;
  /** The bottom of the last line's box: where the next thing under the note starts. */
  bottom: number;
}

/** The footer note's layout, with the room above it that the document's content has to leave. */
export interface FooterNoteLayout extends NoteLayout {
  contentBottom: number;
}

/** A note measured at the size and face every note is set in, wrapped to the content width. */
function noteMetrics(doc: PDFKit.PDFDocument, note: DocumentNote): NoteMetrics {
  doc.font(documentFonts.body).fontSize(documentSizes.footerNote);

  const lines = wrapTextToWidth(
    doc,
    `${note.text}${note.link.text}${note.tail ?? ''}`,
    contentWidth()
  ).split('\n');
  const closing = note.closing?.trim() ?? '';
  const closingLines = closing ? wrapTextToWidth(doc, closing, contentWidth()).split('\n') : [];
  const lineStep = doc.heightOfString('M', { lineBreak: false });

  return {
    lines,
    closingLines,
    lineStep,
    linkWidth: doc.widthOfString(note.link.text),
    height:
      lines.length * lineStep +
      (closingLines.length ? documentNote.paragraphGap + closingLines.length * lineStep : 0),
  };
}

/**
 * A note placed at `top`: the same block the footer stamps, and the one the quote opens its
 * closing block with — one face, one size, one pair of inks, wherever it is set.
 */
export function noteLayout(doc: PDFKit.PDFDocument, note: DocumentNote, top: number): NoteLayout {
  const metrics = noteMetrics(doc, note);
  return { ...metrics, top, bottom: top + metrics.height };
}

/**
 * The footer note anchored to the rule from below: its last line keeps `noteGap` above the
 * hairline whatever its length, and the content above it has to stop `noteContentGap` before
 * its first line.
 *
 * A builder that must keep its content clear of the note asks for `contentBottom` before it
 * draws; the footer stamp asks for the whole layout when it draws.
 */
export function footerNoteLayout(
  doc: PDFKit.PDFDocument,
  note: DocumentNote
): FooterNoteLayout {
  const { height } = noteMetrics(doc, note);
  const top = documentPage.footer.ruleY - documentPage.footer.noteGap - height;
  return {
    ...noteLayout(doc, note, top),
    contentBottom: top - documentPage.footer.noteContentGap,
  };
}

/**
 * How full a line has to be before it is stretched to the margins. A note wraps greedily, so
 * a line that is not nearly full is the short one a break leaves behind — two or three words
 * at the end of a paragraph, or a line a long address forced early. Spreading those would open
 * gaps the sentence never had, so they keep their natural width and only their left edge lines
 * up with the rest.
 */
const JUSTIFY_MIN_FILL = 0.8;

/**
 * Draws one line of a note from the left margin, word by word with `gap` between them — the
 * line's natural space when it is set ragged, the stretched space when it is set flush with
 * both margins. Where the line carries the link, the word holding it is drawn in three parts,
 * in place, so a justified line keeps its justified positions; the link's own left edge is
 * returned for the annotation, or -1 when the line holds no link.
 */
function drawNoteLine(
  doc: PDFKit.PDFDocument,
  note: DocumentNote,
  line: string,
  y: number,
  gap: number,
  linkWidth: number
): number {
  const words = line.split(' ').filter(Boolean);
  let x = documentPage.margin;
  let linkX = -1;

  for (const word of words) {
    const at = word.indexOf(note.link.text);
    if (at < 0) {
      doc.fillColor(documentColours.textMuted).text(word, x, y, { lineBreak: false });
    } else {
      // The link's own word, with whatever hugs it on either side.
      const before = word.slice(0, at);
      const after = word.slice(at + note.link.text.length);
      if (before) {
        doc.fillColor(documentColours.textMuted).text(before, x, y, { lineBreak: false });
      }
      linkX = x + doc.widthOfString(before);
      doc.fillColor(documentColours.brandGreen).text(note.link.text, linkX, y, {
        lineBreak: false,
      });
      if (after) {
        doc
          .fillColor(documentColours.textMuted)
          .text(after, linkX + linkWidth, y, { lineBreak: false });
      }
    }
    x += doc.widthOfString(word) + gap;
  }
  return linkX;
}

/**
 * Draws a note: its full lines flush with both margins in the muted ink, its short ones from
 * the left margin — and, on whichever line it falls, the link in the brand green with a link
 * annotation over exactly the glyphs that spell it. A closing paragraph follows it, set from
 * the left margin in the same ink: it is a paragraph of its own, so it is never stretched.
 */
export function drawNote(doc: PDFKit.PDFDocument, note: DocumentNote, layout: NoteLayout): void {
  doc.font(documentFonts.body).fontSize(documentSizes.footerNote);
  const naturalGap = doc.widthOfString(' ');

  layout.lines.forEach((line, i) => {
    const y = layout.top + i * layout.lineStep;
    const words = line.split(' ').filter(Boolean);
    const inkWidth = words.reduce((sum, word) => sum + doc.widthOfString(word), 0);

    // The last line of a paragraph is never stretched, nor is a line that has little on it:
    // two or three words spread to the margins would gape.
    const isLast = i === layout.lines.length - 1;
    const full = words.length > 1 && inkWidth >= contentWidth() * JUSTIFY_MIN_FILL;
    const gap = full && !isLast ? (contentWidth() - inkWidth) / (words.length - 1) : naturalGap;

    const linkX = drawNoteLine(doc, note, line, y, gap, layout.linkWidth);
    if (linkX >= 0) doc.link(linkX, y, layout.linkWidth, layout.lineStep, note.link.url);
  });

  const closingTop =
    layout.top + layout.lines.length * layout.lineStep + documentNote.paragraphGap;
  layout.closingLines.forEach((line, i) => {
    drawNoteLine(doc, note, line, closingTop + i * layout.lineStep, naturalGap, layout.linkWidth);
  });
}

// ---------------------------------------------------------------------------
// Measuring and fitting, in the family that actually draws the text
// ---------------------------------------------------------------------------

export function measureTextWidth(
  doc: PDFKit.PDFDocument,
  text: string,
  font: string,
  size: number,
  tracking: number
): number {
  doc.font(font).fontSize(size);
  // A multi-line label (e.g. "Total / lf\n(with Color)") is as wide as its widest line.
  // Tracking widens the drawn label, so the fitted column reserves it too: a column is
  // never narrower than the label it has to print.
  return text
    .split('\n')
    .reduce(
      (widest, line) => Math.max(widest, doc.widthOfString(line) + tracking * line.length),
      0
    );
}

export interface DocumentColumn {
  label: string;
  x: number;
  w: number;
  align: 'left' | 'right' | 'center';
}

/** One cell's text, and the family and size that measure and draw it. */
export interface DocumentCell {
  text: string;
  font: string;
  size: number;
}

export interface DocumentColumnSpec {
  label: string;
  align: 'left' | 'right' | 'center';
  /** Width below which the column is never shrunk. */
  minW: number;
  /** Horizontal padding reserved for cell content (both sides). */
  padX: number;
  headerFont: string;
  headerSize: number;
  cells: DocumentCell[];
}

/**
 * The floor below which a column is never shrunk: its own `minW` and its header — measured
 * with the tracking the head prints it in, so a label cannot wrap inside a column that was
 * fitted without it. Shared by `fitColumns` and by builders that rebalance widths after the
 * fit, so a column giving room away never drops below what its own head and minimum need.
 */
export function columnFloors(
  doc: PDFKit.PDFDocument,
  specs: ReadonlyArray<DocumentColumnSpec>
): number[] {
  return specs.map((spec) =>
    Math.max(
      spec.minW,
      // The head prints its label in the case the column declares it, so the floor measures
      // exactly the words that land in the band.
      measureTextWidth(
        doc,
        spec.label,
        spec.headerFont,
        spec.headerSize,
        documentTracking.tableHeadLabel
      ) + spec.padX
    )
  );
}

/**
 * Fits columns to the page: every column is at least as wide as its widest single-line
 * content and as wide as its own header — measured with the tracking the head prints it in,
 * so a label cannot wrap inside a column that was fitted without it. When that overflows,
 * the widest columns shrink proportionally down to that floor. The table always ends exactly
 * on the right margin.
 */
export function fitColumns(
  doc: PDFKit.PDFDocument,
  usableWidth: number,
  specs: DocumentColumnSpec[]
): DocumentColumn[] {
  const minWidths = columnFloors(doc, specs);
  const widths = specs.map((spec, i) => {
    const widestCell = spec.cells.reduce(
      (widest, cell) =>
        Math.max(widest, measureTextWidth(doc, cell.text, cell.font, cell.size, 0) + spec.padX),
      0
    );
    return Math.max(minWidths[i], widestCell);
  });

  let sum = widths.reduce((a, b) => a + b, 0);
  if (sum < usableWidth) {
    // Distribute the leftover proportionally so the table still fills the page.
    const leftover = usableWidth - sum;
    for (let i = 0; i < widths.length; i++) widths[i] += (leftover * widths[i]) / sum;
  } else if (sum > usableWidth) {
    // Shrink the widest columns proportionally to their room above the floor.
    const shrinkable = widths.map((w, i) => Math.max(0, w - minWidths[i]));
    const totalShrinkable = shrinkable.reduce((a, b) => a + b, 0);
    if (totalShrinkable > 0) {
      const factor = Math.min(1, (sum - usableWidth) / totalShrinkable);
      for (let i = 0; i < widths.length; i++) widths[i] -= shrinkable[i] * factor;
    } else {
      widths.splice(0, widths.length, ...minWidths);
    }
  }

  const columns: DocumentColumn[] = [];
  let x = documentPage.margin;
  for (let i = 0; i < specs.length; i++) {
    const w =
      i === specs.length - 1
        ? Math.max(minWidths[i], documentPage.margin + usableWidth - x)
        : widths[i];
    columns.push({ label: specs[i].label, x, w, align: specs[i].align });
    x += w;
  }
  return columns;
}

/**
 * Grows one column by a third of its own width, taking the room from the other columns in
 * proportion to what each holds above the width it must keep — `kept[i]`, the floor and
 * content of column `i` — so no column is driven below what its own words need and the
 * growth never cuts a word that fits. When the room cannot fund the whole third, the column
 * keeps what the others gave. The columns' total width is preserved and their x positions
 * re-placed from the left margin, so a table that ended on the right margin still does.
 * `kept[index]` is ignored: the grown column is the receiver, never a giver.
 */
export function widenColumnByThird(
  columns: DocumentColumn[],
  index: number,
  kept: readonly number[]
): void {
  const target = columns[index];
  const others = columns.map((_, i) => i).filter((i) => i !== index);
  const rooms = others.map((i) => Math.max(0, columns[i].w - kept[i]));
  const totalRoom = rooms.reduce((sum, room) => sum + room, 0);
  // A third of the column's own width, funded as far as the others' room reaches.
  const factor = totalRoom > 0 ? Math.min(1, target.w / 3 / totalRoom) : 0;
  const gives = rooms.map((room) => room * factor);
  others.forEach((i, k) => {
    columns[i].w -= gives[k];
  });
  target.w += gives.reduce((sum, give) => sum + give, 0);
  let x = documentPage.margin;
  for (const column of columns) {
    column.x = x;
    x += column.w;
  }
}

// ---------------------------------------------------------------------------
// Text placement
// ---------------------------------------------------------------------------

function visualTextHeight(
  doc: PDFKit.PDFDocument,
  text: string,
  options: PDFKit.Mixins.TextOptions
): number {
  const measured = doc.heightOfString(text, options);
  const trailingGap = Math.max(0, doc.currentLineHeight(true) - doc.currentLineHeight(false));
  return Math.max(doc.currentLineHeight(false), measured - trailingGap);
}

/** Where a block of text starts so it is centred in a band, never tighter than a cell's breath. */
function bandTextTop(bandTop: number, bandHeight: number, textHeight: number): number {
  return bandTop + Math.max(documentInsets.cellText / 2, (bandHeight - textHeight) / 2);
}

/**
 * Text vertically centred in a row band, which is how every table cell is set.
 *
 * A cell capped to a height ellipsises: the renderer sets the line it ends on whether or not
 * that line still fits, so a capped cell hands it a line box less than its own room. The
 * line it sets last then ends inside the band — which is what keeps a note tall enough to be
 * cut from printing under the row it belongs to, and under the footer block a document
 * reserves. A cell that fits, and one whose caller caps nothing, is drawn as it measures.
 */
export function drawCellText(
  doc: PDFKit.PDFDocument,
  text: string,
  x: number,
  rowTop: number,
  rowHeight: number,
  options: PDFKit.Mixins.TextOptions
): void {
  const visualHeight = visualTextHeight(doc, text, options);
  const maxHeight = options.height ?? rowHeight - documentInsets.cellText;
  const overflows = options.height !== undefined && visualHeight > maxHeight;
  const effectiveHeight = overflows ? maxHeight : Math.min(visualHeight, maxHeight);
  // The room the renderer is given, in the face and size the caller has already set.
  const drawn = overflows
    ? { ...options, height: Math.max(0, maxHeight - doc.currentLineHeight(true)) }
    : options;
  doc.text(text, x, bandTextTop(rowTop, rowHeight, effectiveHeight), drawn);
}

/**
 * The height a cell's text occupies once wrapped to its width. The caller sets the family
 * and size first, so a row is measured in exactly the face and size that will draw it.
 */
export function measureCellHeight(
  doc: PDFKit.PDFDocument,
  text: string,
  options: PDFKit.Mixins.TextOptions
): number {
  return visualTextHeight(doc, text, options);
}

/** One run of a line that changes ink partway: a name, and the spec that follows it. */
export interface InlineRun {
  text: string;
  font: string;
  size: number;
  ink: string;
}

/**
 * One line made of several runs in different inks, centred in a row band exactly as a single
 * cell's text is, so a name and the spec beside it sit on the band as one line rather than as
 * two stacked cells.
 *
 * The runs are set left to right from `x`, `gap` apart. Only the last one is given a width,
 * which it ellipsises inside: a caller that hands a spec too little room passes the name alone
 * instead, so a line never spills into the column beside it.
 */
export function drawInlineRuns(
  doc: PDFKit.PDFDocument,
  runs: ReadonlyArray<InlineRun>,
  x: number,
  rowTop: number,
  rowHeight: number,
  width: number,
  gap: number
): void {
  if (runs.length === 0 || width <= 0) return;

  // The first run sets the line box the band is measured against; the rest of the line is
  // drawn on that one baseline.
  doc.font(runs[0].font).fontSize(runs[0].size);
  const lineHeight = doc.currentLineHeight(false);
  const top = bandTextTop(rowTop, rowHeight, lineHeight);

  let cursor = x;
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    const room = width - (cursor - x);
    if (room <= 0) return;
    doc.font(run.font).fontSize(run.size).fillColor(run.ink);
    if (i === runs.length - 1) {
      doc.text(run.text, cursor, top, { width: room, height: lineHeight + 1, ellipsis: true });
    } else {
      doc.text(run.text, cursor, top, { lineBreak: false });
      cursor += doc.widthOfString(run.text) + gap;
    }
  }
}

// ---------------------------------------------------------------------------
// The words a document prints where a figure or a colour would be
// ---------------------------------------------------------------------------

/**
 * What a row prints where it has no Color to square (ADR-0009): a dash, because an empty cell
 * would read as a missing swatch.
 */
export const NO_COLOR = '—';

/**
 * What a row's Total Price reads when its cost came inside the amount above it — a Product's
 * Component, or a good a Service's amount already covers (GLOSSARY: Include in Price). The word
 * takes the figure's place, so the column still sums to the total beneath it.
 */
export const IN_TOTAL_ABSENT = 'incl.';

// ---------------------------------------------------------------------------
// Cell images
// ---------------------------------------------------------------------------

// Small LRU-ish cache so repeated exports don't re-run sharp on the same file.
const imageBufferCache = new Map<string, Buffer | null>();
const IMAGE_CACHE_MAX = 200;

/** Where a tile and the text beside it sit once the pair is centred in its column. */
interface CentredTileCell {
  /** Left edge of the tile. */
  tileX: number;
  /** Left edge of the text block. */
  textX: number;
  /** Width the text wraps in. */
  textW: number;
}

/**
 * A column of cells whose content is a tile and a text block — a Product's thumbnail, a
 * Color's swatch — measured as one block and centred in the column. The tile and its text
 * move together: a tile pinned to the column's inset while its text floated in the middle
 * would read as two cells. The text is capped at the room the column leaves beside the tile,
 * so a long name still wraps where it always did.
 *
 * The block is measured across every row, not row by row. Centred per row, each row's block
 * is as wide as that row's own text, so a row with a shorter name sets its tile further right
 * than the row above it and the tiles step down the column. The widest row instead sets the
 * block for the whole column: every row's tile starts on that one left edge, and every row's
 * text is centred in that one text box — while the widest row prints exactly where it did.
 *
 * The caller reads the family and size of each line from the cells it passes, so what is
 * measured here is exactly what it then draws.
 */
export function centredTileColumn(
  doc: PDFKit.PDFDocument,
  column: DocumentColumn,
  inset: number,
  tile: { width: number; gap: number },
  rows: ReadonlyArray<ReadonlyArray<DocumentCell>>
): CentredTileCell {
  const available = column.w - (inset * 2 + tile.width + tile.gap);
  let widest = 0;
  for (const row of rows) {
    for (const line of row) {
      doc.font(line.font).fontSize(line.size);
      widest = Math.max(widest, doc.widthOfString(line.text));
    }
  }
  // Half a point of slack: a line measured to its exact width must not break on the boundary.
  const textW = Math.min(available, widest + 0.5);
  const tileX = column.x + Math.max(inset, (column.w - (tile.width + tile.gap + textW)) / 2);
  return { tileX, textX: tileX + tile.width + tile.gap, textW };
}

/**
 * Where a money column's figures end: the right edge of the widest figure the column prints,
 * the column centring its block of figures in its own width. A Line's own figure and the totals
 * bar's beneath the table both end on that one edge, so a reader compares them from the last
 * digit back rather than from the first one forward.
 */
export function moneyColumnRightEdge(
  column: DocumentColumn,
  widestFigure: number,
  padX: number
): number {
  return column.x + documentInsets.cellDense + (column.w - padX + widestFigure) / 2;
}

/**
 * The room the widest of a column's figures takes: its currency symbol, the hair it keeps off
 * its digits, and the digits themselves. Each figure is measured at the size it prints at, so a
 * document whose rows step down in size still fits the column to a row that is not the first.
 */
export function widestFigureWidth(
  doc: PDFKit.PDFDocument,
  figures: ReadonlyArray<{ cents: number; size?: number }>
): number {
  return figures.reduce((widest, figure) => {
    doc.font(documentFonts.mono).fontSize(figure.size ?? documentSizes.money);
    const { symbol, digits } = splitCAD(formatCAD(figure.cents));
    return Math.max(
      widest,
      doc.widthOfString(symbol) + documentMoney.symbolGap + doc.widthOfString(digits)
    );
  }, 0);
}

/**
 * A cell's image, rasterized to a square PNG and cached per path, at the one resolution the
 * tokens declare. The caller draws it through the shared geometry, so what prints is the
 * shared tile whatever the raster holds.
 */
export async function loadImageBuffer(relPath: string | null | undefined): Promise<Buffer | null> {
  const key = relPath ?? '';
  if (imageBufferCache.has(key)) {
    return imageBufferCache.get(key) ?? null;
  }
  const full = resolveSafeImagePath(relPath);
  let buf: Buffer | null = null;
  if (full) {
    try {
      const raster = documentTable.thumbnail.rasterPx;
      buf = await sharp(full)
        .resize(raster, raster, {
          fit: 'contain',
          background: { ...hexToRgb(documentColours.white), alpha: 1 },
        })
        .png()
        .toBuffer();
    } catch {
      buf = null;
    }
  }
  if (imageBufferCache.size >= IMAGE_CACHE_MAX) {
    imageBufferCache.clear();
  }
  imageBufferCache.set(key, buf);
  return buf;
}

/**
 * A Product's thumbnail: the image drawn inside the shared tile when there is one, and
 * the neutral placeholder tile when there is not. Both carry the same thin edge.
 *
 * `size` is the tile's side: the table prints it at the token's width, and a Component —
 * which is the same Product shown as a part of another — at the block's smaller icon. The
 * raster is the one shared file either way, so the two never print the same product at two
 * qualities.
 */
export function drawThumbnail(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  image: Buffer | null,
  size: number = documentTable.thumbnail.width
): void {
  if (image) {
    doc.image(image, x, y, { width: size, height: size });
  } else {
    doc.rect(x, y, size, size).fill(documentColours.neutralFill);
  }
  doc.save();
  doc.lineWidth(documentRules.swatch).strokeColor(documentColours.swatchEdge);
  doc.rect(x, y, size, size).stroke();
  doc.restore();
}

/**
 * A Color's swatch: the colour it names, inside the shared tile, edged in the shared rule.
 * The Colors catalog and the quote both print one, so both draw it here — and a Component's
 * line prints the same mark, shrunk to the block's square on the tile's own left edge.
 */
export function drawSwatch(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  colourHex: string,
  tile: { width: number; height: number } = documentTable.swatch
): void {
  doc.save();
  doc.lineWidth(documentRules.swatch).strokeColor(documentColours.swatchEdge);
  doc
    .rect(x, y, tile.width, tile.height)
    .fillAndStroke(normalizeHexDisplay(colourHex), documentColours.swatchEdge);
  doc.restore();
}

// ---------------------------------------------------------------------------
// Chrome: lockup, table, footer
// ---------------------------------------------------------------------------

let cachedLogoSource: string | null = null;

/**
 * The company mark, rasterized once and reused by every document — handed over as a data
 * URI rather than as the raster itself, because the renderer keeps its images by source: a
 * document draws its header on every page and still embeds the one mark.
 */
async function getCompanyLogoSource(): Promise<string | null> {
  if (cachedLogoSource) return cachedLogoSource;
  try {
    const svgPath = new URL('public/assets/logo/Company_logo_1.0__Clean__no_black_shadow__bfc97f74.svg', projectRoot);
    const png = await sharp(fs.readFileSync(svgPath))
      .resize(216, 200, {
        fit: 'contain',
        background: { ...hexToRgb(documentColours.white), alpha: 0 },
      })
      .png()
      .toBuffer();
    cachedLogoSource = `data:image/png;base64,${png.toString('base64')}`;
    return cachedLogoSource;
  } catch {
    return null;
  }
}

interface DocumentHeader {
  /** The document's title, printed as an eyebrow on the right. */
  title: string;
  /**
   * The header's one authoritative value: the quote number, or the generated date. Empty when
   * the document carries none — a quote exported as an Empty invoice — and then the
   * title stands alone.
   */
  identifier: string;
}

/**
 * The eyebrow role: uppercase, tracked, semibold, in the muted tone. The document title, a
 * metadata card's labels and the signature block's labels are all one treatment, so it is
 * drawn in one place. The lockup's certification is the same treatment, but it is one row of
 * the lockup's stack and is set with the other three there.
 */
export function drawEyebrow(
  doc: PDFKit.PDFDocument,
  text: string,
  x: number,
  y: number,
  options: PDFKit.Mixins.TextOptions = {}
): void {
  doc
    .font(documentFonts.bodySemibold)
    .fontSize(documentSizes.eyebrow)
    .fillColor(documentColours.textMuted)
    .text(text.toUpperCase(), x, y, {
      characterSpacing: documentTracking.eyebrow,
      ...options,
    });
}

/** What a line of text puts on paper, above and below its baseline, in points. */
interface TextInk {
  above: number;
  below: number;
}

/** A registered cut's `doc.font()` name, e.g. `Inter-Regular`. */
type DocumentFontName = (typeof documentFonts)[DocumentFontRole];

/** The part of a face PDFKit does not surface: the outlines behind its glyphs. */
interface GlyphOutlineFace {
  unitsPerEm: number;
  glyphForCodePoint(codePoint: number): { bbox?: { minY: number; maxY: number } | null } | null;
}

let inkMeasurement: PDFKit.PDFDocument | null = null;

/**
 * The six cuts in a document that draws nothing, which is what ink is measured on. Measuring
 * on the document being built would leave the measured words on its fonts, and the text of a
 * finished document is read back through the characters its glyphs carry.
 */
function inkMeasurementDocument(): PDFKit.PDFDocument {
  if (!inkMeasurement) {
    const doc = new PDFDocument({ autoFirstPage: false });
    for (const face of documentFontFaces) {
      doc.registerFont(documentFonts[face.role], fontBufferFor(face.role));
    }
    inkMeasurement = doc;
  }
  return inkMeasurement;
}

/**
 * The ink a line of text puts on paper, in the given cut and size. PDFKit reports line boxes —
 * the face's ascent and descent, which on the display cut stand a quarter of an em taller than
 * the letters in them. A lockup is aligned on its ink rather than on that slack, so this reads
 * the outline bounds of the glyphs the words are set in.
 */
export function textInk(font: DocumentFontName, text: string, size: number): TextInk {
  const measure = inkMeasurementDocument();
  measure.font(font);
  const face = (measure as unknown as { _font: { font: GlyphOutlineFace } })._font.font;
  let high = 0;
  let low = 0;
  for (const character of text) {
    // A space and a mark set without ink carry no outline.
    const bbox = face.glyphForCodePoint(character.codePointAt(0) ?? 0)?.bbox;
    if (!bbox) continue;
    high = Math.max(high, bbox.maxY);
    low = Math.min(low, bbox.minY);
  }
  return { above: (high / face.unitsPerEm) * size, below: (-low / face.unitsPerEm) * size };
}

/**
 * The company lockup: logo, the name in the display family, the certification as an
 * eyebrow, then the two contact lines in the shortened form — four parts stacked on their
 * ink, filling the mark's height with one space between each. On the right, the document's
 * title as an eyebrow and its one identifier beneath it in the monospaced face, the title
 * beginning on the same upper edge as the mark. A single brand rule closes the band. Returns
 * the y where content starts under it, which is the same line `documentContentTop` names on
 * every page.
 */
export async function drawDocumentHeader(
  doc: PDFKit.PDFDocument,
  header: DocumentHeader
): Promise<number> {
  const logo = await getCompanyLogoSource();
  const lockup = documentHeader;
  const left = documentPage.margin;
  const right = documentPage.width - documentPage.margin;
  const textX = logo ? left + lockup.logoWidth + lockup.logoGap : left;

  if (logo) {
    doc.image(logo, left, lockup.top + lockup.logoOffset, {
      width: lockup.logoWidth,
      height: lockup.logoHeight,
    });
  }

  // The four parts in the order they print, each in the role that owns it. The eyebrow prints
  // upper-cased, so the words it prints are the words it is measured on.
  const parts = [
    {
      printed: 'AdelCo Inc.',
      font: documentFonts.displayBold,
      size: documentSizes.companyName,
      colour: documentColours.brandBlue,
      tracking: 0,
    },
    {
      printed: 'WorkSafeBC: 201 255 418',
      font: documentFonts.bodySemibold,
      size: documentSizes.eyebrow,
      colour: documentColours.textMuted,
      tracking: documentTracking.eyebrow,
    },
    {
      printed: 'Office: (604) 676 2155',
      font: documentFonts.body,
      size: documentSizes.contact,
      colour: documentColours.textDark,
      tracking: 0,
    },
    {
      printed: 'WhatsApp: (604) 369 9634',
      font: documentFonts.body,
      size: documentSizes.contact,
      colour: documentColours.textDark,
      tracking: 0,
    },
  ];

  const inks = parts.map((part) => textInk(part.font, part.printed, part.size));
  const inkHeight = inks.reduce((sum, ink) => sum + ink.above + ink.below, 0);
  // The space the four parts leave over, divided by the three gaps between them.
  const spaceBetween = (lockup.logoHeight - inkHeight) / (parts.length - 1);

  let baseline = lockup.top + lockup.logoOffset;
  parts.forEach((part, i) => {
    baseline += inks[i].above;
    doc
      .font(part.font)
      .fontSize(part.size)
      .fillColor(part.colour)
      .text(part.printed, textX, baseline, {
        baseline: 'alphabetic',
        characterSpacing: part.tracking,
        lineBreak: false,
      });
    baseline += inks[i].below + spaceBetween;
  });

  // The right block starts on the same upper edge as the mark and the name beside it: the
  // title's caps are level with the top of the logo, and the identifier is set beneath the
  // title's ink. Both are placed on their baseline, which is what their ink is measured from.
  const blockTop = lockup.top + lockup.logoOffset;
  const titleInk = textInk(
    documentFonts.bodySemibold,
    header.title.toUpperCase(),
    documentSizes.eyebrow
  );
  const titleBaseline = blockTop + titleInk.above;
  drawEyebrow(doc, header.title, left, titleBaseline, {
    align: 'right',
    width: right - left,
    baseline: 'alphabetic',
  });

  // The identifier is set beneath the title's ink, on its own baseline. A header with no
  // identifier prints the title alone, so nothing is measured or drawn for the empty value.
  if (header.identifier) {
    const identifierInk = textInk(
      documentFonts.mono,
      header.identifier,
      documentSizes.identifier
    );
    const identifierBaseline =
      titleBaseline + titleInk.below + lockup.identifierGap + identifierInk.above;
    doc
      .font(documentFonts.mono)
      .fontSize(documentSizes.identifier)
      .fillColor(documentColours.brandBlue)
      .text(header.identifier, left, identifierBaseline, {
        align: 'right',
        width: right - left,
        characterSpacing: 0,
        baseline: 'alphabetic',
      });
  }

  const ruleY = lockup.top + lockup.ruleOffset;
  doc.save();
  doc
    .moveTo(left, ruleY)
    .lineTo(right, ruleY)
    .lineWidth(documentRules.brand)
    .strokeColor(documentColours.brandBlue)
    .stroke();
  doc.restore();

  return documentContentTop;
}

/**
 * A band's vertical rules at the columns' boundaries. `edges` draws the frame's two outer
 * edges with them; a band that closes the table on its own bottom rule passes `false`, so the
 * rule and the two edges can be stroked as one joined path and meet in a right angle.
 */
function drawColumnDividers(
  doc: PDFKit.PDFDocument,
  topY: number,
  height: number,
  columns: ReadonlyArray<DocumentColumn>,
  strokeHex: string,
  edges = true
): void {
  const right = documentPage.width - documentPage.margin;
  const xs = [
    ...(edges ? [documentPage.margin] : []),
    ...columns.slice(1).map((c) => c.x),
    ...(edges ? [right] : []),
  ];
  doc.save();
  doc.lineWidth(documentRules.hairline).strokeColor(strokeHex);
  for (const x of xs) {
    doc.moveTo(x, topY).lineTo(x, topY + height).stroke();
  }
  doc.restore();
}

/**
 * The filled brand-blue head band: white labels at the shared size, set in the case the column
 * declares them — a word's first letter capital, the rest lower — with tracking wider than body
 * text and dividers in the darker blue. A label is drawn on the lines it declares ("Linear" /
 * "Feet") within the table's own cell inset — `documentInsets.cell`, or the quote's denser one —
 * and settles where its column's cells do: centred over them. The columns were fitted to these
 * very words, so no label is ever re-wrapped inside the band.
 * Returns the y of the first row.
 */
export function drawTableHead(
  doc: PDFKit.PDFDocument,
  topY: number,
  columns: DocumentColumn[],
  inset: number
): number {
  doc
    .rect(documentPage.margin, topY, contentWidth(), documentTable.headHeight)
    .fill(documentColours.brandBlue);
  drawColumnDividers(doc, topY, documentTable.headHeight, columns, documentColours.tableHeadDivider);

  doc
    .font(documentFonts.bodySemibold)
    .fontSize(documentSizes.tableHeadLabel)
    .fillColor(documentColours.white);

  const tracking = documentTracking.tableHeadLabel;
  const lineHeight = doc.currentLineHeight(true);
  for (const column of columns) {
    const lines = column.label.split('\n');
    const blockHeight = lines.length * lineHeight;
    const blockTop = bandTextTop(topY, documentTable.headHeight, blockHeight);
    const innerWidth = column.w - inset * 2;

    lines.forEach((line, i) => {
      const lineWidth = measureTextWidth(
        doc,
        line,
        documentFonts.bodySemibold,
        documentSizes.tableHeadLabel,
        tracking
      );
      const x =
        column.align === 'right'
          ? column.x + column.w - inset - lineWidth
          : column.align === 'center'
            ? column.x + inset + (innerWidth - lineWidth) / 2
            : column.x + inset;
      doc.text(line, x, blockTop + i * lineHeight, { lineBreak: false, characterSpacing: tracking });
    });
  }
  return topY + documentTable.headHeight;
}

/**
 * White row band held by a hairline underneath and dividers between the columns.
 *
 * The rule underneath is stroked as one path with the frame's two outer edges, so the two
 * bottom corners are drawn with a mitre and read as right angles. Stroked separately, the rule
 * would stop at the edges' centre lines while its own stroke reached half a hairline below
 * them: the corner would show a step, the bottom edge hanging past the end of each side.
 */
export function drawRowBand(
  doc: PDFKit.PDFDocument,
  topY: number,
  rowHeight: number,
  columns: ReadonlyArray<DocumentColumn>
): void {
  drawColumnDividers(doc, topY, rowHeight, columns, documentColours.hairline, false);

  const left = documentPage.margin;
  const right = documentPage.width - documentPage.margin;
  const bottom = topY + rowHeight;
  doc.save();
  doc
    .moveTo(left, topY)
    .lineTo(left, bottom)
    .lineTo(right, bottom)
    .lineTo(right, topY)
    .lineWidth(documentRules.hairline)
    .strokeColor(documentColours.hairline)
    .stroke();
  doc.restore();
}

/**
 * The block a Product's Components share, drawn directly beneath its row: the tint across the
 * table's width, the brand rule down its left edge, the frame's two sides and one hairline
 * closing it underneath.
 *
 * No column dividers inside it. Those mark cells of a row; this block is not a run of rows but
 * one piece of equipment with its parts, and the parts keep the table's columns by sitting in
 * them, not by being ruled off from each other.
 *
 * Returns the height it took, so the caller advances past it.
 */
export function drawComponentBlock(
  doc: PDFKit.PDFDocument,
  topY: number,
  lines: number
): number {
  return drawNestedBlock(doc, topY, componentBlockHeight(lines));
}

/**
 * The block any row's own rows share, at the height its caller measured for them: the tint
 * across the table's width, the brand rule down its left edge, the frame's two sides and one
 * hairline closing it underneath.
 *
 * A Product's Components use it, and so do the goods beneath a Service, whose rows stand at
 * three levels and so take three heights. Whatever the rows are, the block is one piece: the
 * rows inside it belong to the row above, not to the table's columns.
 *
 * `skipAccent` leaves the brand rule undrawn, for a caller that paints the accent per row
 * instead — the Service Quote's document, whose rows step the accent lighter at each level
 * down (`nestedLevelAccent`), the way the screen's border opacities step them.
 *
 * Returns the height it took, so the caller advances past it.
 */
export function drawNestedBlock(
  doc: PDFKit.PDFDocument,
  topY: number,
  height: number,
  options?: { skipAccent?: boolean }
): number {
  if (height === 0) return 0;

  const left = documentPage.margin;
  const right = documentPage.width - documentPage.margin;
  const bottom = topY + height;

  doc.save();
  doc.rect(left, topY, contentWidth(), height).fill(documentColours.componentTint);
  if (!options?.skipAccent) {
    doc
      .rect(left, topY, documentComponentBlock.accentWidth, height)
      .fill(documentColours.brandBlue);
  }
  // The frame's sides and the rule that closes the block, stroked as one joined path so the
  // corners meet in the right angles the rest of the table keeps.
  doc
    .moveTo(left, topY)
    .lineTo(left, bottom)
    .lineTo(right, bottom)
    .lineTo(right, topY)
    .lineWidth(documentRules.hairline)
    .strokeColor(documentColours.hairline)
    .stroke();
  doc.restore();

  return height;
}

/**
 * The band one nested row wears inside its block, in the tint its level calls for: a
 * Component's row painted one step lighter than the Product row it belongs to, so the two
 * levels part cleanly inside the one field. It runs from the brand accent's inner edge to
 * just inside the frame's right rule — the accent and the frame stay unbroken down the
 * block's side — and the caller paints it before the rule parting the row from the one
 * above, so that rule strokes on top of the band's edge rather than under it.
 */
export function drawNestedRowTint(
  doc: PDFKit.PDFDocument,
  topY: number,
  height: number,
  tint: string
): void {
  if (height === 0) return;

  const left = documentPage.margin + documentComponentBlock.accentWidth;
  const right = documentPage.width - documentPage.margin - documentRules.hairline / 2;

  doc.save();
  doc.rect(left, topY, right - left, height).fill(tint);
  doc.restore();
}

/**
 * The segment of the block's left accent one nested row wears, in the colour its level calls
 * for: a Component's segment painted lighter than the Product row it belongs to, so the two
 * levels part cleanly down the block's edge — the same relationship the screen sets with the
 * brand-blue border at a lighter opacity on a Component's row than on a Product's. It
 * covers the accent's own width on the page's left margin, and the caller paints it per row
 * after opening the block with `skipAccent`, so each row's segment meets the next at the row's
 * boundary rather than running as one unbroken strip.
 */
export function drawNestedRowAccent(
  doc: PDFKit.PDFDocument,
  topY: number,
  height: number,
  colour: string
): void {
  if (height === 0) return;

  doc.save();
  doc
    .rect(documentPage.margin, topY, documentComponentBlock.accentWidth, height)
    .fill(colour);
  doc.restore();
}

/**
 * Whether a row of this height still fits above the footer. `bottom` is where the content has
 * to stop: the break guard, unless the document reserves a block above the footer rule — the
 * quote's note — and hands its own bottom down.
 */
export function rowFitsOnPage(
  y: number,
  rowHeight: number,
  bottom: number = tableBreakGuardY
): boolean {
  return y + rowHeight <= bottom;
}

/**
 * The room one whole row of a block takes inside a segment: its own height and the two `padY`
 * the segment opens and closes with. One expression, because a segment's height, a segment's
 * fallback and the reservation a row keeps for both are the same quantity.
 */
function segmentForOneRow(rowHeight: number, padY: number): number {
  return padY * 2 + rowHeight;
}

/**
 * How many of a block's rows fit in one segment above `bottom`, counting from the row at
 * `first`, and the height that segment takes: whole rows only, and the two `padY` it opens and
 * closes with. `reserve` is the room the page keeps under the block — the totals bar, which
 * closes beneath the table it sums — so a segment never fills a page the document has already
 * promised.
 *
 * Nothing fits when the answer is `0`: the caller decides what to do with a block that cannot
 * open where it stands, which is the only place where the page it continues on is known.
 */
function rowsInSegment(
  rowHeights: readonly number[],
  first: number,
  top: number,
  bottom: number,
  padY: number,
  reserve = 0
): { count: number; height: number } {
  const room = bottom - reserve - top;
  let height = segmentForOneRow(0, padY);
  let count = 0;
  while (first + count < rowHeights.length && height + rowHeights[first + count] <= room) {
    height += rowHeights[first + count];
    count += 1;
  }
  return count === 0 ? { count: 0, height: 0 } : { count, height };
}

/**
 * What a row keeps free under itself for the block it carries: the height of the block's own
 * first segment — the segment `sliceBlock` opens with, measured where the row leaves it. The row
 * and that first piece share a page, which is why a document asks this *before* it draws the row
 * and not after.
 *
 * `lastReserve` is the room the page keeps under the last row — the totals bar, closing beneath
 * the table it sums — and it binds only the segment the block ends on, so a block that breaks is
 * not pushed a page down for a bar it will never meet. Asking the block rather than restating
 * its arithmetic is what keeps this reservation and the block's own break from disagreeing.
 */
export function blockReservation(
  rowHeights: readonly number[],
  top: number,
  bottom: number,
  padY: number,
  lastReserve = 0
): number {
  if (rowHeights.length === 0) return lastReserve;

  // Where not one whole row fits under the row, the block opens on the page after it, and the
  // row keeps the room that page's first row takes — never the room this page would squeeze it
  // into, which would let the row and the block's first piece be separated.
  if (rowsInSegment(rowHeights, 0, top, bottom, padY).count === 0) {
    return segmentForOneRow(rowHeights[0], padY);
  }
  return sliceBlock(rowHeights, top, top, bottom, padY, lastReserve)[0].height;
}

/**
 * The room a row keeps free under itself for the block it carries: the block whole — with the
 * room the document keeps under it — when it is one piece, or its first segment when it is taller
 * than a page.
 *
 * A block that fits a page together with the room under its last row is one piece, and is never
 * cut to make that room: the row that carries it moves to the next page instead, so the parts
 * stay with the Product (or the goods with the Service) they belong to. Reserving only the first
 * segment let a two-line block be split so the bar could close beside its last line, which is the
 * one thing a block small enough to fit must not do. A block taller than a page, or a row that
 * cannot share a page with its block whole, falls back to `blockReservation`.
 */
export function blockRoom(
  rowHeight: number,
  rowHeights: readonly number[],
  top: number,
  bottom: number,
  padY: number,
  lastReserve = 0
): number {
  if (rowHeights.length === 0) return lastReserve;

  const whole = padY * 2 + rowHeights.reduce((sum, height) => sum + height, 0);
  const freshRoom = bottom - documentContinuationTop;
  if (whole + lastReserve <= freshRoom && rowHeight + whole + lastReserve <= freshRoom) {
    return whole + lastReserve;
  }
  return blockReservation(rowHeights, top, bottom, padY, lastReserve);
}

/** Where one segment of a block goes: its first row, how many it holds, and the rectangle. */
export interface BlockSegment {
  /** The index of the block's first row this segment holds. */
  first: number;
  /** How many of the block's rows it holds — whole rows, never half of one. */
  count: number;
  /** The height it closes with: `padY` above and below, and the rows between. */
  height: number;
  /** Whether it opens a page of its own, under the head every page of the document carries. */
  opensPage: boolean;
}

/**
 * Where a block taller than a page goes: whole rows only, each segment opened and closed by its
 * own `padY`, no row cut in two. The first segment starts where the row above stopped — `startTop`
 * — and every next one under the head of a fresh page, whose content begins at `nextTop`.
 *
 * A block that fits comes back as one segment that opens no page, so a block that fits is still
 * the one rectangle it has always been.
 *
 * Nothing here draws or turns a page: the segments arrive in the order they are drawn, and the
 * caller opens each page as it reaches it (`opensPage`). Turning them here would turn the page
 * before the row the block hangs from was drawn on it.
 *
 * `lastReserve` is the room the document keeps under the page the block **ends** on — the totals
 * bar, which belongs under the table it sums. It is taken from the last segment alone and never
 * from the first, so a long block is not pushed a page down for a bar it will not meet. Where a
 * page cannot hold both, the bar opens the page after the rows rather than the rows open one
 * without it.
 *
 * A row is measured to fit a whole page (`rowHeightFor`), so a segment always holds at least one
 * row once a fresh page is open. The one case that does not is content taller than any page can
 * hold: such a segment takes the room it has, and never a point of the margin under it.
 */
export function sliceBlock(
  rowHeights: readonly number[],
  startTop: number,
  nextTop: number,
  bottom: number,
  padY: number,
  lastReserve = 0
): BlockSegment[] {
  const segments: BlockSegment[] = [];
  let top = startTop;
  let first = 0;
  // Every segment after the first opens a page of its own, so one fresh page is all a segment
  // ever needs to be measured against.
  let opensPage = false;

  while (first < rowHeights.length) {
    let segment = rowsInSegment(rowHeights, first, top, bottom, padY);
    // The block's last rows keep the room reserved under the table, so the bar closes on the
    // page they land on. Rows the reservation would strand are left to the next page, which
    // opens with room for both.
    const endsHere = first + segment.count === rowHeights.length;
    if (endsHere && lastReserve > 0) {
      const held = rowsInSegment(rowHeights, first, top, bottom, padY, lastReserve);
      if (held.count > 0 && held.count < segment.count) segment = held;
    }

    if (segment.count === 0) {
      if (!opensPage) {
        top = nextTop;
        opensPage = true;
        continue;
      }
      segment = {
        count: 1,
        height: Math.min(bottom - top, segmentForOneRow(rowHeights[first], padY)),
      };
    }

    segments.push({ first, count: segment.count, height: segment.height, opensPage });
    first += segment.count;
    if (first < rowHeights.length) {
      top = nextTop;
      opensPage = true;
    }
  }

  return segments;
}

// ---------------------------------------------------------------------------
// The totals bar
// ---------------------------------------------------------------------------

/** One line of the bar's totals: a label and the amount printed beside it. */
export interface TotalsBarLine {
  label: string;
  /**
   * The amount in cents, which the bar formats through the project's single money format — or
   * null for a line that has no amount to print. Such a line keeps its label and its colon and
   * closes the block on the right edge the figures end on, so a quote that bills nothing still
   * names what its bar is about.
   */
  amountCents: number | null;
}

/**
 * What one document's totals bar says: the summary line on the neutral field's left — item
 * count, linear footage — and the label/amount pairs on its right: the Grand Total, and the
 * Senior Discount's percentage and reduced amount beneath it when one was agreed.
 */
export interface DocumentTotalsBar {
  summary: string;
  lines: readonly TotalsBarLine[];
}

/** The bar's height: one line, or the taller bar a Senior Discount line adds. */
export function totalsBarHeight(bar: DocumentTotalsBar): number {
  return bar.lines.length > 1 ? documentTotalsBar.seniorHeight : documentTotalsBar.height;
}

/** What one totals block takes across the bar, in the face and size it prints in. */
interface TotalsBlock {
  labelW: number;
  colonW: number;
  /** The whole block: label, colon, symbol and digits, with one gap between each. */
  width: number;
}

/**
 * How wide the block's widest line is, at the tokens' size or at a fraction of it. The label
 * and its colon are set in the semibold cut, the currency symbol and the digits in the
 * monospaced cut the table's TOTAL column prints — both at that column's size, so the totals'
 * figures line up digit for digit with the figures they add up. Each part is measured in the
 * face that draws it. The bar asks before it lays itself out, so the totals keep their size and
 * the summary yields the space instead of the totals shrinking under it.
 */
function measureTotalsBlock(
  doc: PDFKit.PDFDocument,
  lines: readonly TotalsBarLine[],
  scale = 1
): TotalsBlock {
  const { gap } = documentTotalsBar;
  const size = documentSizes.money * scale;
  const amounts = lines.map((line) =>
    line.amountCents === null ? null : splitCAD(formatCAD(line.amountCents))
  );

  let labelW = 0;
  doc.font(documentFonts.bodySemibold).fontSize(size);
  lines.forEach((line) => {
    labelW = Math.max(labelW, doc.widthOfString(line.label.toUpperCase()));
  });
  const colonW = doc.widthOfString(':');

  let digitsW = 0;
  doc.font(documentFonts.mono).fontSize(size);
  amounts.forEach((amount) => {
    if (amount !== null) digitsW = Math.max(digitsW, doc.widthOfString(amount.digits));
  });
  // A block with nothing to print in its figures takes no room for them: the currency symbol
  // and the digits are measured only where a line carries an amount.
  const symbol = amounts.find((amount) => amount !== null)?.symbol ?? null;
  const figuresW =
    symbol === null ? 0 : gap + doc.widthOfString(symbol) + documentMoney.symbolGap + digitsW;

  return {
    labelW,
    colonW,
    width: labelW + gap + colonW + figuresW,
  };
}

/**
 * The bar's totals: the label right-aligned, a colon, then the currency symbol and the digits
 * — `GRAND TOTAL : $600.00`, with the Senior Discount's two-line pair beneath it when one was
 * agreed. The label and its colon are set in the semibold cut, the currency symbol and the
 * digits in the monospaced cut at the same size the table's TOTAL column prints — a reader's
 * eye carries from the column's figure to the total it adds up to, and every amount ends on the
 * one right edge. Everything on the line is inked in the brand green. Every line's amount ends
 * on that shared edge, and its colon, symbol and label follow the amount, so the block reads as
 * one column of figures whether it carries one line or two. The amounts end flush with the
 * bar's right edge, or on the right edge the document anchors them on, so the totals line up
 * with the column above them. When the bar leaves the block too little room, every line shrinks
 * together rather than colliding and the block falls back to the bar's right edge; the amounts
 * print at the size the tokens give them otherwise. Because the layout is measured on that one
 * shape, a total prints at the same size with the discount line as without it.
 */
function drawTotalsLines(
  doc: PDFKit.PDFDocument,
  lines: readonly TotalsBarLine[],
  box: { x: number; blockRight: number; amountRight?: number; top: number; height: number }
): void {
  const { gap, lineStep } = documentTotalsBar;
  // The labels in the semibold sans, the amounts in the monospaced cut the TOTAL column prints;
  // one size for the whole block — the size that column's figures are set in.
  const labelFont = documentFonts.bodySemibold;
  const amountFont = documentFonts.mono;
  const size = documentSizes.money;
  const ink = documentColours.brandGreen;

  // The lines sit closer to each other than an equal split of the bar would put them.
  const rowH = (box.height / lines.length) * lineStep;
  const groupTop = box.top + (box.height - rowH * lines.length) / 2;

  // The amounts are split from the project's single money format so the currency symbol
  // gets its own x position and the digits end on a shared one. A line with no amount keeps its
  // label and its colon alone, and the colon closes the block on the figures' own edge.
  const money = lines.map((line) =>
    line.amountCents === null ? null : splitCAD(formatCAD(line.amountCents))
  );
  const symbol = money.find((part) => part !== null)?.symbol ?? null;

  const availableW = box.blockRight - box.x;
  const natural = measureTotalsBlock(doc, lines);
  const scale = natural.width > availableW ? Math.max(0.6, availableW / natural.width) : 1;
  const { labelW, colonW } = scale === 1 ? natural : measureTotalsBlock(doc, lines, scale);

  // The one edge every amount ends on: the right edge the document anchors it on, or the bar's
  // own when it anchors none. A block that had to shrink keeps to the bar's edge.
  const figureRight = scale === 1 && box.amountRight !== undefined ? box.amountRight : box.blockRight;

  lines.forEach((line, i) => {
    const rowTop = groupTop + rowH * i;
    const rowText = { height: rowH - 2, lineBreak: false } as const;

    // Each figure ends on that edge, so the symbol and the colon before it step right for the
    // shorter amounts and the block still reads as one column of figures.
    doc.font(amountFont).fontSize(size * scale);
    const lineDigits = money[i]?.digits ?? '';
    const symbolW = symbol === null ? 0 : doc.widthOfString(symbol);
    const lineDigitsW = doc.widthOfString(lineDigits);
    const digitsX = figureRight - lineDigitsW;
    const symbolX = digitsX - documentMoney.symbolGap - symbolW;
    const colonX = money[i] === null ? figureRight - colonW : symbolX - gap - colonW;
    const labelRight = colonX - gap;

    doc.font(labelFont).fontSize(size * scale).fillColor(ink);
    drawCellText(doc, line.label.toUpperCase(), labelRight - labelW, rowTop, rowH, {
      ...rowText,
      width: labelW + 2,
      align: 'right',
    });

    drawCellText(doc, ':', colonX, rowTop, rowH, { ...rowText, width: colonW + 2 });

    // The amount — the currency symbol and the digits — in the family the table's TOTAL column
    // prints, so the column's figure and the total it adds up to are set alike.
    if (money[i] !== null && symbol !== null) {
      doc.font(amountFont);
      drawCellText(doc, symbol, symbolX, rowTop, rowH, { ...rowText, width: symbolW + 2 });
      drawCellText(doc, lineDigits, digitsX, rowTop, rowH, { ...rowText, width: lineDigitsW + 2 });
    }
  });
}

/**
 * One totals bar, spanning the table's full width in one neutral field: the summary line on
 * its left in the muted tone, the label/amount pairs on its right inked in the brand green, a
 * heavier brand-blue rule along the top and hairlines closing the other three edges.
 *
 * The totals are laid out first, flush with the bar's right edge at the size the tokens give
 * them — or, when the document anchors them with `amountRight`, ending on that right edge so
 * the totals sit in the column of figures they add up. The summary takes whatever the bar has
 * left and ellipsises into it. A bar too narrow for both is the only case where the totals
 * shrink. The bar never straddles a page break: when it does not fit, it starts a new page.
 * Returns where the bar was drawn, top and bottom — the top because a break may have moved it.
 */
export function drawTotalsBar(
  doc: PDFKit.PDFDocument,
  bar: DocumentTotalsBar,
  y: number,
  bottom: number = tableBreakGuardY,
  layout: { amountRight?: number } = {}
): { top: number; bottom: number } {
  const height = totalsBarHeight(bar);
  const left = documentPage.margin;
  const right = documentPage.width - documentPage.margin;
  let top = y;
  if (!rowFitsOnPage(top, height, bottom)) {
    doc.addPage();
    // A page of its own still opens under the header every page carries.
    top = documentContentTop;
  }

  doc.rect(left, top, right - left, height).fill(documentColours.neutralFill);

  // The heavier brand rule along the top, hairlines closing the other three edges. The
  // hairlines are one joined path, so the two bottom corners are mitred and the bottom edge
  // meets each side edge at a right angle instead of hanging half a hairline below its end.
  doc.save();
  doc
    .lineWidth(documentRules.hairline)
    .strokeColor(documentColours.hairline)
    .moveTo(left, top)
    .lineTo(left, top + height)
    .lineTo(right, top + height)
    .lineTo(right, top)
    .stroke();
  // The brand rule runs the frame's outer extent — half a hairline past each side edge — so it
  // closes the two top corners instead of stopping at the side edges' centre lines.
  const edge = documentRules.hairline / 2;
  doc
    .moveTo(left - edge, top)
    .lineTo(right + edge, top)
    .lineWidth(documentTotalsBar.topRule)
    .strokeColor(documentColours.brandBlue)
    .stroke();
  doc.restore();

  const pad = documentTotalsBar.pad;
  const natural = measureTotalsBlock(doc, bar.lines);
  // The amounts end flush with the bar's right edge, unless the document anchors them on a
  // right edge of its own — the Total Price column's — and the labels then hang before them.
  const blockRight = layout.amountRight ?? right - pad;
  const totalsX = Math.max(left + pad, blockRight - natural.width);

  doc
    .font(documentFonts.body)
    .fontSize(documentSizes.totalSummary)
    .fillColor(documentColours.textMuted);
  drawCellText(doc, bar.summary, left + pad, top, height, {
    width: Math.max(0, totalsX - (left + pad) - pad),
    height: height - pad,
    ellipsis: true,
  });

  drawTotalsLines(doc, bar.lines, {
    x: totalsX,
    blockRight,
    amountRight: layout.amountRight,
    top,
    height,
  });

  return { top, bottom: top + height };
}

// ---------------------------------------------------------------------------
// Hard wrapping
// ---------------------------------------------------------------------------

/**
 * Hard-wraps text to a fixed width: breaks on spaces, and splits a word that is on its own
 * longer than a full line mid-word. The renderer only wraps at whitespace, so a long
 * unbroken token would otherwise overflow its cell into the neighbouring column. The caller
 * sets the family and size first, so the wrap is measured in exactly the face that draws it.
 * Returns the text with `\n` inserted at the wrap points.
 */
export function wrapTextToWidth(
  doc: PDFKit.PDFDocument,
  text: string,
  width: number
): string {
  const fits = (s: string) => doc.widthOfString(s) <= width;
  const lines: string[] = [];
  let line = '';
  for (const rawWord of text.split(/\s+/).filter(Boolean)) {
    let word = rawWord;
    // Split a word that cannot fit on a line of its own.
    while (word.length > 1 && !fits(word)) {
      let k = word.length;
      while (k > 1 && !fits(word.slice(0, k))) k--;
      if (line) {
        lines.push(line);
        line = '';
      }
      lines.push(word.slice(0, k));
      word = word.slice(k);
    }
    const candidate = line ? `${line} ${word}` : word;
    if (fits(candidate)) {
      line = candidate;
    } else {
      if (line) lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.join('\n');
}
