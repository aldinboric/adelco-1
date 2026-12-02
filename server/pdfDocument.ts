/**
 * The one way a document is drawn: the six shipped cuts, the text path that no longer
 * folds a customer's name, and the primitives every builder shares — lockup, table head,
 * row rules, page footer, column fitting.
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
  contentWidth,
  documentColours,
  documentFontFaces,
  documentFonts,
  documentHeader,
  documentInsets,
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

/** Stamps `Page X of Y` on every page, then hands back the finished bytes. */
export function finishDocument(doc: PDFKit.PDFDocument): Promise<Buffer> {
  stampPageFooters(doc);
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

/**
 * The footer is the last thing drawn: a hairline and the page number inside the bottom
 * margin, on the first page and on every continuation page. The bottom margin is released
 * while it is drawn so the label cannot push a new page into existence.
 */
function stampPageFooters(doc: PDFKit.PDFDocument): void {
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);

    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;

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

// ---------------------------------------------------------------------------
// Measuring and fitting, in the family that actually draws the text
// ---------------------------------------------------------------------------

function measureTextWidth(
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
  const headerWidths = specs.map(
    (spec) =>
      // The head prints its label upper-cased, which is wider than the mixed-case label it
      // was written as, so the fit measures the words that actually land in the band.
      measureTextWidth(
        doc,
        spec.label.toUpperCase(),
        spec.headerFont,
        spec.headerSize,
        documentTracking.tableHeadLabel
      ) + spec.padX
  );
  const minWidths = specs.map((spec, i) => Math.max(spec.minW, headerWidths[i]));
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

/** Text vertically centred in a row band, which is how every table cell is set. */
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
  const effectiveHeight = Math.min(visualHeight, maxHeight);
  doc.text(text, x, bandTextTop(rowTop, rowHeight, effectiveHeight), options);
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

// ---------------------------------------------------------------------------
// Cell images
// ---------------------------------------------------------------------------

// Small LRU-ish cache so repeated exports don't re-run sharp on the same file.
const imageBufferCache = new Map<string, Buffer | null>();
const IMAGE_CACHE_MAX = 200;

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
 */
export function drawThumbnail(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  image: Buffer | null
): void {
  const thumbnail = documentTable.thumbnail;
  if (image) {
    doc.image(image, x, y, { width: thumbnail.width, height: thumbnail.height });
  } else {
    doc.rect(x, y, thumbnail.width, thumbnail.height).fill(documentColours.neutralFill);
  }
  doc.save();
  doc.lineWidth(documentRules.swatch).strokeColor(documentColours.swatchEdge);
  doc.rect(x, y, thumbnail.width, thumbnail.height).stroke();
  doc.restore();
}

/**
 * A Color's swatch: the colour it names, inside the shared tile, edged in the shared rule.
 * The Colors catalog and the quote both print one, so both draw it here.
 */
export function drawSwatch(doc: PDFKit.PDFDocument, x: number, y: number, colourHex: string): void {
  const swatch = documentTable.swatch;
  doc.save();
  doc.lineWidth(documentRules.swatch).strokeColor(documentColours.swatchEdge);
  doc
    .rect(x, y, swatch.width, swatch.height)
    .fillAndStroke(normalizeHexDisplay(colourHex), documentColours.swatchEdge);
  doc.restore();
}

// ---------------------------------------------------------------------------
// Chrome: lockup, table, footer
// ---------------------------------------------------------------------------

let cachedLogoPng: Buffer | null = null;

/** The company mark, rasterized once and reused by every document. */
async function getCompanyLogoPng(): Promise<Buffer | null> {
  if (cachedLogoPng) return cachedLogoPng;
  try {
    const svgPath = new URL('public/assets/logo/Company_logo_1.0__Clean__no_black_shadow__bfc97f74.svg', projectRoot);
    cachedLogoPng = await sharp(fs.readFileSync(svgPath))
      .resize(216, 200, {
        fit: 'contain',
        background: { ...hexToRgb(documentColours.white), alpha: 0 },
      })
      .png()
      .toBuffer();
    return cachedLogoPng;
  } catch {
    return null;
  }
}

export interface DocumentHeader {
  /** The document's title, printed as an eyebrow on the right. */
  title: string;
  /** The header's one authoritative value: the quote number, or the generated date. */
  identifier: string;
}

/**
 * The eyebrow role: uppercase, tracked, semibold, in the muted tone. The certification, the
 * document title, a metadata card's labels and the signature block's labels are all one
 * treatment, so it is drawn in one place.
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

/**
 * The company lockup: logo, the name in the display family, the certification as an
 * eyebrow, then the two contact lines in the shortened form. On the right, the document's
 * title as an eyebrow and its one identifier beneath it in the monospaced face. A single
 * brand rule closes the band. Returns the y where content starts.
 */
export async function drawDocumentHeader(
  doc: PDFKit.PDFDocument,
  header: DocumentHeader
): Promise<number> {
  const logo = await getCompanyLogoPng();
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

  doc
    .font(documentFonts.displayBold)
    .fontSize(documentSizes.companyName)
    .fillColor(documentColours.brandBlue)
    .text('AdelCo Inc.', textX, lockup.top);

  drawEyebrow(doc, 'WorkSafeBC: 201 255 418', textX, lockup.top + lockup.subtitleOffset);

  doc
    .font(documentFonts.body)
    .fontSize(documentSizes.contact)
    .fillColor(documentColours.textDark)
    .text('Office: (604) 676 2155', textX, lockup.top + lockup.firstContactOffset, {
      characterSpacing: 0,
    })
    .text('WhatSapp: (604) 369 9634', textX, lockup.top + lockup.secondContactOffset, {
      characterSpacing: 0,
    });

  drawEyebrow(doc, header.title, left, lockup.top + lockup.titleOffset, {
    align: 'right',
    width: right - left,
  });

  doc
    .font(documentFonts.mono)
    .fontSize(documentSizes.identifier)
    .fillColor(documentColours.brandBlue)
    .text(header.identifier, left, lockup.top + lockup.identifierOffset, {
      align: 'right',
      width: right - left,
      characterSpacing: 0,
    });

  const ruleY = lockup.top + lockup.ruleOffset;
  doc.save();
  doc
    .moveTo(left, ruleY)
    .lineTo(right, ruleY)
    .lineWidth(documentRules.brand)
    .strokeColor(documentColours.brandBlue)
    .stroke();
  doc.restore();

  return ruleY + lockup.gapAfterRule;
}

function drawColumnDividers(
  doc: PDFKit.PDFDocument,
  topY: number,
  height: number,
  columns: ReadonlyArray<DocumentColumn>,
  strokeHex: string
): void {
  const right = documentPage.width - documentPage.margin;
  const xs = [documentPage.margin, ...columns.slice(1).map((c) => c.x), right];
  doc.save();
  doc.lineWidth(documentRules.hairline).strokeColor(strokeHex);
  for (const x of xs) {
    doc.moveTo(x, topY).lineTo(x, topY + height).stroke();
  }
  doc.restore();
}

/**
 * The filled brand-blue head band: white uppercase labels at the shared size, with tracking
 * wider than body text and dividers in the darker blue. A label is drawn on the lines it
 * declares ("Linear" / "Feet"), set at the table's own cell inset — `documentInsets.cell`,
 * or the quote's denser one — so a label starts where the cells under it start. The columns
 * were fitted to these very words, so no label is ever re-wrapped inside the band.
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
    const lines = column.label.toUpperCase().split('\n');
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

/** White row band held by a hairline underneath and dividers between the columns. */
export function drawRowBand(
  doc: PDFKit.PDFDocument,
  topY: number,
  rowHeight: number,
  columns: ReadonlyArray<DocumentColumn>
): void {
  drawColumnDividers(doc, topY, rowHeight, columns, documentColours.hairline);
  doc.save();
  doc
    .moveTo(documentPage.margin, topY + rowHeight)
    .lineTo(documentPage.width - documentPage.margin, topY + rowHeight)
    .lineWidth(documentRules.hairline)
    .strokeColor(documentColours.hairline)
    .stroke();
  doc.restore();
}

/** Whether a row of this height still fits above the footer. */
export function rowFitsOnPage(y: number, rowHeight: number): boolean {
  return y + rowHeight <= tableBreakGuardY;
}

// ---------------------------------------------------------------------------
// The totals bar
// ---------------------------------------------------------------------------

/** One line of the bar's green half: a label and the amount printed beside it. */
export interface TotalsBarLine {
  label: string;
  /** The amount in cents; the bar formats it through the project's single money format. */
  amountCents: number;
}

/**
 * What one document's totals bar says: the summary line on the neutral half — item count,
 * linear footage — and the label/amount pairs on the green half: the Grand Total, and the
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

/**
 * The green half's lines: the label right-aligned, then the currency symbol and the digits
 * flush with the bar's right edge. With more than one line — the Senior Discount beneath the
 * Grand Total — a colon separates each label from its amount and every line's colon, symbol
 * and leading digit share their x positions, so the block reads as one table; with a single
 * line it is the line the bar has always printed, without a colon. When the half is too
 * narrow for the text, every line shrinks together rather than colliding; both amounts still
 * print at the size the tokens give them otherwise.
 */
function drawTotalsLines(
  doc: PDFKit.PDFDocument,
  lines: readonly TotalsBarLine[],
  box: { x: number; right: number; top: number; height: number }
): void {
  const { pad, gap, lineStep } = documentTotalsBar;
  const labelFont = documentFonts.bodyBold;
  const labelSize = documentSizes.totalLabel;
  const amountFont = documentFonts.mono;
  const amountSize = documentSizes.totalAmount;
  const withColon = lines.length > 1;

  // The lines sit closer to each other than an equal split of the bar would put them.
  const rowH = (box.height / lines.length) * lineStep;
  const groupTop = box.top + (box.height - rowH * lines.length) / 2;

  // The amounts are split from the project's single money format so the currency symbol
  // gets its own x position and the digits start at a shared one.
  const money = lines.map((line) => splitCAD(formatCAD(line.amountCents)));
  const symbol = money[0].symbol;
  const digits = money.map((part) => part.digits);

  const measure = (scale: number) => {
    let labelW = 0;
    let digitsW = 0;
    lines.forEach((line, i) => {
      doc.font(labelFont).fontSize(labelSize * scale);
      labelW = Math.max(labelW, doc.widthOfString(line.label.toUpperCase()));
      doc.font(amountFont).fontSize(amountSize * scale);
      digitsW = Math.max(digitsW, doc.widthOfString(digits[i]));
    });
    doc.font(amountFont).fontSize(amountSize * scale);
    return {
      labelW,
      digitsW,
      symbolW: doc.widthOfString(symbol),
      colonW: withColon ? doc.widthOfString(':') : 0,
    };
  };

  const availableW = box.right - box.x - pad * 2;
  const natural = measure(1);
  const naturalW =
    natural.labelW + natural.colonW + natural.symbolW + natural.digitsW + gap * (withColon ? 3 : 2);
  const scale = naturalW > availableW ? Math.max(0.6, availableW / naturalW) : 1;
  const { labelW, digitsW, symbolW, colonW } = measure(scale);

  // Laid out from the right so the amounts stay flush with the bar's right edge.
  const digitsX = box.right - pad - digitsW;
  const symbolX = digitsX - gap - symbolW;
  const colonX = withColon ? symbolX - gap - colonW : symbolX;
  const labelRight = colonX - gap;

  lines.forEach((line, i) => {
    const rowTop = groupTop + rowH * i;
    const rowText = { height: rowH - 2, lineBreak: false } as const;

    doc.font(labelFont).fontSize(labelSize * scale).fillColor(documentColours.white);
    drawCellText(doc, line.label.toUpperCase(), labelRight - labelW, rowTop, rowH, {
      ...rowText,
      width: labelW + 2,
      align: 'right',
    });

    doc.font(amountFont).fontSize(amountSize * scale).fillColor(documentColours.white);
    if (withColon) {
      drawCellText(doc, ':', colonX, rowTop, rowH, { ...rowText, width: colonW + 2 });
    }
    drawCellText(doc, symbol, symbolX, rowTop, rowH, { ...rowText, width: symbolW + 2 });
    drawCellText(doc, digits[i], digitsX, rowTop, rowH, { ...rowText, width: digitsW + 2 });
  });
}

/**
 * One totals bar, spanning the table's full width: the neutral half on the left carrying the
 * summary line, the green half on the right carrying the label/amount pairs, a heavier
 * brand-blue rule along the top and hairlines closing the other three edges. The bar never
 * straddles a page break: when it does not fit, it starts a new page. Returns where the bar
 * was drawn, top and bottom — the top because a break may have moved it.
 */
export function drawTotalsBar(
  doc: PDFKit.PDFDocument,
  bar: DocumentTotalsBar,
  y: number,
  splitX: number
): { top: number; bottom: number } {
  const height = totalsBarHeight(bar);
  const left = documentPage.margin;
  const right = documentPage.width - documentPage.margin;
  let top = y;
  if (!rowFitsOnPage(top, height)) {
    doc.addPage();
    top = documentPage.margin;
  }

  doc.rect(left, top, splitX - left, height).fill(documentColours.neutralFill);
  doc.rect(splitX, top, right - splitX, height).fill(documentColours.brandGreen);

  // The heavier brand rule along the top, hairlines closing the other three edges.
  doc.save();
  doc
    .moveTo(left, top)
    .lineTo(right, top)
    .lineWidth(documentTotalsBar.topRule)
    .strokeColor(documentColours.brandBlue)
    .stroke();
  doc
    .lineWidth(documentRules.hairline)
    .strokeColor(documentColours.hairline)
    .moveTo(left, top)
    .lineTo(left, top + height)
    .moveTo(right, top)
    .lineTo(right, top + height)
    .moveTo(left, top + height)
    .lineTo(right, top + height)
    .stroke();
  doc.restore();

  const pad = documentTotalsBar.pad;
  doc.font(documentFonts.body).fontSize(documentSizes.totalLabel).fillColor(documentColours.textMuted);
  drawCellText(doc, bar.summary, left + pad, top, height, {
    width: splitX - left - pad * 2,
    height: height - pad,
    ellipsis: true,
  });

  drawTotalsLines(doc, bar.lines, { x: splitX, right, top, height });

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
