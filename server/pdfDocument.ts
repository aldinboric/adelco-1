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

export function measureTextWidth(
  doc: PDFKit.PDFDocument,
  text: string,
  font: string,
  size: number
): number {
  doc.font(font).fontSize(size);
  // A multi-line label (e.g. "Total / lf\n(with Color)") is as wide as its widest line.
  return text
    .split('\n')
    .reduce((widest, line) => Math.max(widest, doc.widthOfString(line)), 0);
}

export interface DocumentColumn {
  label: string;
  x: number;
  w: number;
  align: 'left' | 'right' | 'center';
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
  cells: Array<{ text: string; font: string; size: number }>;
}

/**
 * Fits columns to the page: every column is at least as wide as its widest single-line
 * content and as wide as its own header, so text never squishes; when that overflows, the
 * widest columns shrink proportionally down to that floor. The table always ends exactly on
 * the right margin.
 */
export function fitColumns(
  doc: PDFKit.PDFDocument,
  usableWidth: number,
  specs: DocumentColumnSpec[]
): DocumentColumn[] {
  const headerWidths = specs.map((spec) =>
    measureTextWidth(doc, spec.label, spec.headerFont, spec.headerSize) + spec.padX
  );
  const minWidths = specs.map((spec, i) => Math.max(spec.minW, headerWidths[i]));
  const widths = specs.map((spec, i) => {
    const widestCell = spec.cells.reduce(
      (widest, cell) =>
        Math.max(widest, measureTextWidth(doc, cell.text, cell.font, cell.size) + spec.padX),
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
  const textY = rowTop + Math.max(documentInsets.cellText / 2, (rowHeight - effectiveHeight) / 2);
  doc.text(text, x, textY, options);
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
 * A cell's image, rasterized to a square PNG of the given pixel size and cached per size
 * and path. `size` is the raster's resolution, not the size it prints at: the caller draws
 * it through the shared geometry.
 */
export async function loadImageBuffer(
  relPath: string | null | undefined,
  size = 72
): Promise<Buffer | null> {
  const key = `${size}:${relPath ?? ''}`;
  if (imageBufferCache.has(key)) {
    return imageBufferCache.get(key) ?? null;
  }
  const full = resolveSafeImagePath(relPath);
  let buf: Buffer | null = null;
  if (full) {
    try {
      buf = await sharp(full)
        .resize(size, size, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 1 } })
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

// ---------------------------------------------------------------------------
// Chrome: lockup, table, footer
// ---------------------------------------------------------------------------

let cachedLogoPng: Buffer | null = null;

/** The company mark, rasterized once and reused by every document. */
export async function getCompanyLogoPng(): Promise<Buffer | null> {
  if (cachedLogoPng) return cachedLogoPng;
  try {
    const svgPath = new URL('public/assets/logo/Company_logo_1.0__Clean__no_black_shadow__bfc97f74.svg', projectRoot);
    cachedLogoPng = await sharp(fs.readFileSync(svgPath))
      .resize(216, 200, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 0 } })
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

  // The eyebrow role is uppercase wherever it is used: the certification, the title.
  doc
    .font(documentFonts.bodySemibold)
    .fontSize(documentSizes.eyebrow)
    .fillColor(documentColours.textMuted)
    .text('WorkSafeBC: 201 255 418'.toUpperCase(), textX, lockup.top + lockup.subtitleOffset, {
      characterSpacing: documentTracking.eyebrow,
    });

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

  doc
    .font(documentFonts.bodySemibold)
    .fontSize(documentSizes.eyebrow)
    .fillColor(documentColours.textMuted)
    .text(header.title.toUpperCase(), left, lockup.top + lockup.titleOffset, {
      align: 'right',
      width: right - left,
      characterSpacing: documentTracking.eyebrow,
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
 * wider than body text and dividers in the darker blue. Returns the y of the first row.
 */
export function drawTableHead(
  doc: PDFKit.PDFDocument,
  topY: number,
  columns: DocumentColumn[]
): number {
  doc
    .rect(documentPage.margin, topY, contentWidth(), documentTable.headHeight)
    .fill(documentColours.brandBlue);
  drawColumnDividers(doc, topY, documentTable.headHeight, columns, documentColours.tableHeadDivider);

  doc
    .font(documentFonts.bodySemibold)
    .fontSize(documentSizes.tableHeadLabel)
    .fillColor(documentColours.white);
  for (const column of columns) {
    drawCellText(
      doc,
      column.label.toUpperCase(),
      column.x + documentInsets.cell,
      topY,
      documentTable.headHeight,
      {
        width: column.w - documentInsets.cell * 2,
        align: column.align,
        characterSpacing: documentTracking.tableHeadLabel,
      }
    );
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
