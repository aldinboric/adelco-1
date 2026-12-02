import PDFDocument from 'pdfkit';
import { formatCAD } from '../shared/format.ts';
import { type IssuedQuoteRow } from './db.ts';
import { getCompanyLogoPng } from './pdfDocument.ts';

const BRAND_BLUE = '#084091';
const BRAND_GREEN = '#2A6F3B';
const NEUTRAL_BG = '#F7F7F7';
const TEXT_DARK = '#0F172A';
const TEXT_MUTED = '#475569';

/**
 * Stroke shared by every table grid line and table frame: column dividers, row bottoms,
 * the footer's outer edges and the metadata card above the quote table. One constant for
 * colour and width keeps those edges the same weight, so the card never reads as a
 * different box from the table beneath it.
 */
const TABLE_BORDER_HEX = '#E2E8F0';
const TABLE_BORDER_WIDTH = 0.75;

// ---------------------------------------------------------------------------
// PDF text sanitizing: PDFKit's built-in fonts (Helvetica & co.) use
// WinAnsiEncoding (CP1252), which has NO Croatian diacritics (ć, č, đ ...).
// Unsupported chars get encoded as garbage bytes — e.g. "Aldin Borić (Test)"
// renders as "Aldin Bori<0x10>r<0x02>@est)". Transliterate everything outside
// WinAnsi to a safe base letter (NFD decomposition + strip combining marks),
// keep the CP1252 specials (… – ' ' " š ž ...), and replace the rest with '?'.
// Applied to text/width/height so measuring and rendering always agree.
// ---------------------------------------------------------------------------

/** Unicode chars CP1252 encodes in its 0x80–0x9F range (render correctly as-is). */
const WINANSI_CP1252_SPECIALS = new Set([
  '\u20AC', '\u201A', '\u0192', '\u201E', '\u2026', '\u2020', '\u2021',
  '\u02C6', '\u2030', '\u0160', '\u2039', '\u0152', '\u017D', '\u2018',
  '\u2019', '\u201C', '\u201D', '\u2022', '\u2013', '\u2014', '\u02DC',
  '\u2122', '\u0161', '\u203A', '\u0153', '\u017E', '\u0178',
]);

/** Letters without a canonical NFD decomposition that still need a mapping. */
const PDF_TRANSLITERATE: Record<string, string> = {
  '\u0111': 'd', // d-with-stroke
  '\u0110': 'D', // D-with-stroke
};
export function pdfSafeText(text: string): string {
  let out = '';
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x80) {
      out += ch; // ASCII always safe
    } else if (code >= 0xa0 && code <= 0xff) {
      out += ch; // printable Latin-1 is identical in WinAnsi
    } else if (WINANSI_CP1252_SPECIALS.has(ch)) {
      out += ch; // CP1252 specials (…, –, quotes, š, ž, ...) are fine
    } else if (PDF_TRANSLITERATE[ch]) {
      out += PDF_TRANSLITERATE[ch];
    } else {
      // Strip diacritics via canonical decomposition: ć→c, č→c, đ→d, ...
      const base = ch.normalize('NFD').replace(/[\u0300-\u036F]/g, '');
      const baseCode = base.codePointAt(0) ?? 0;
      out += base.length === 1 && baseCode < 0x80 ? base : '?';
    }
  }
  return out;
}

/** PDFDocument factory that sanitizes all text input (render + measuring). */
function createPdfDocument(options: PDFKit.PDFDocumentOptions): PDFKit.PDFDocument {
  const doc = new PDFDocument(options);
  const origText = doc.text.bind(doc);
  const origWidthOfString = doc.widthOfString.bind(doc);
  const origHeightOfString = doc.heightOfString.bind(doc);
  const patched = doc as unknown as Record<string, unknown>;
  patched.text = (text: string, ...rest: unknown[]) =>
    origText(pdfSafeText(String(text)), ...(rest as [number?, number?, PDFKit.Mixins.TextOptions?]));
  patched.widthOfString = (text: string, options?: PDFKit.Mixins.TextOptions) =>
    origWidthOfString(pdfSafeText(String(text)), options);
  patched.heightOfString = (text: string, options?: PDFKit.Mixins.TextOptions) =>
    origHeightOfString(pdfSafeText(String(text)), options);
  return doc;
}

function pdfToBuffer(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

async function drawPdfBrandHeader(
  doc: PDFKit.PDFDocument,
  title: string,
  subtitle: string,
  opts: { compactContact?: boolean } = {}
): Promise<number> {
  const logoBuf = await getCompanyLogoPng();
  const startX = 40;
  const startY = 32;

  // Match logo vertical height (50pt: from startY + 2 to startY + 52)
  // to the 4-line text block (AdelCo Inc., subtitle, Phone, Email)
  const logoH = 50;
  const logoW = 54;
  if (logoBuf) {
    doc.image(logoBuf, startX, startY + 2, { width: logoW, height: logoH });
  }

  const textX = logoBuf ? startX + logoW + 10 : startX;
  doc
    .font('Helvetica-Bold')
    .fontSize(16)
    .fillColor(BRAND_BLUE)
    .text('AdelCo Inc.', textX, startY);

  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor(TEXT_MUTED)
    .text(subtitle, textX, startY + 19);

  doc
    .font('Helvetica')
    .fontSize(8)
    .fillColor(TEXT_DARK)
    .text(opts.compactContact ? 'Office: (604) 676 2155' : 'Phone (Office): +1 (604) 676 2155', textX, startY + 32);

  doc
    .font('Helvetica')
    .fontSize(8)
    .fillColor(TEXT_DARK)
    .text(opts.compactContact ? 'WhatSapp: (604) 369 9634' : 'Phone (WhatSapp): +1 (604) 369 9634', textX, startY + 43);

  doc
    .font('Helvetica-Bold')
    .fontSize(14)
    .fillColor(TEXT_DARK)
    .text(title, 40, startY + 6, { align: 'right', width: doc.page.width - 80 });

  doc
    .font('Helvetica')
    .fontSize(8.5)
    .fillColor(TEXT_MUTED)
    .text(
      opts.compactContact
        ? `Generated ${new Date().toISOString().slice(0, 10)}`
        : `Generated ${new Date().toISOString().slice(0, 10)} · Currency: CAD`,
      40,
      startY + 25,
      {
        align: 'right',
        width: doc.page.width - 80,
      }
    );

  const lineY = startY + 62;
  doc
    .moveTo(40, lineY)
    .lineTo(doc.page.width - 40, lineY)
    .lineWidth(1.5)
    .strokeColor(BRAND_BLUE)
    .stroke();

  return lineY + 14;
}

function drawPdfColumnDividers(
  doc: PDFKit.PDFDocument,
  topY: number,
  rowH: number,
  cols: ReadonlyArray<{ x: number; w: number }>,
  strokeHex: string
): void {
  doc.save();
  doc.lineWidth(TABLE_BORDER_WIDTH).strokeColor(strokeHex);
  doc.moveTo(40, topY).lineTo(40, topY + rowH).stroke();
  for (let i = 1; i < cols.length; i++) {
    doc.moveTo(cols[i].x, topY).lineTo(cols[i].x, topY + rowH).stroke();
  }
  const rightX = doc.page.width - 40;
  doc.moveTo(rightX, topY).lineTo(rightX, topY + rowH).stroke();
  doc.restore();
}

export interface PdfColumn {
  label: string;
  x: number;
  w: number;
  align: 'left' | 'right' | 'center';
}

/** Shared blue table header renderer used by all PDF exports. */
function drawPdfTableHeader(
  doc: PDFKit.PDFDocument,
  topY: number,
  headerH: number,
  cols: PdfColumn[],
  opts?: { fontSize?: number; padX?: number; lineGap?: number; dividerHex?: string }
): number {
  const fontSize = opts?.fontSize ?? 9.5;
  const padX = opts?.padX ?? 6;
  const dividerHex = opts?.dividerHex ?? '#3863A8';
  doc.rect(40, topY, doc.page.width - 80, headerH).fill(BRAND_BLUE);
  drawPdfColumnDividers(doc, topY, headerH, cols, dividerHex);
  doc.font('Helvetica-Bold').fontSize(fontSize).fillColor('#FFFFFF');
  for (const c of cols) {
    drawPdfCenteredText(doc, c.label, c.x + padX, topY, headerH, {
      width: c.w - padX * 2,
      align: c.align,
      ...(opts?.lineGap ? { lineGap: opts.lineGap } : {}),
    });
  }
  return topY + headerH;
}

/** Shared row border renderer: column dividers + bottom line. */
function drawPdfRowBorders(
  doc: PDFKit.PDFDocument,
  y: number,
  rowH: number,
  cols: ReadonlyArray<{ x: number; w: number }>,
  dividerHex = TABLE_BORDER_HEX
): void {
  drawPdfColumnDividers(doc, y, rowH, cols, dividerHex);
  doc
    .moveTo(40, y + rowH)
    .lineTo(doc.page.width - 40, y + rowH)
    .lineWidth(TABLE_BORDER_WIDTH)
    .strokeColor(dividerHex)
    .stroke();
}

function measurePdfVisualTextHeight(
  doc: PDFKit.PDFDocument,
  text: string,
  options: PDFKit.Mixins.TextOptions
): number {
  const measuredH = doc.heightOfString(text, options);
  const trailingGap = Math.max(0, doc.currentLineHeight(true) - doc.currentLineHeight(false));
  return Math.max(doc.currentLineHeight(false), measuredH - trailingGap);
}

function drawPdfCenteredText(
  doc: PDFKit.PDFDocument,
  text: string,
  x: number,
  rowTop: number,
  rowH: number,
  options: PDFKit.Mixins.TextOptions
): void {
  const visualH = measurePdfVisualTextHeight(doc, text, options);
  const maxHeight = options.height ?? rowH - 4;
  const effectiveH = Math.min(visualH, maxHeight);
  const textY = rowTop + Math.max(2, (rowH - effectiveH) / 2);
  doc.text(text, x, textY, options);
}

/**
 * The green Grand Total block moved inside the shared totals bar component
 * (`drawTotalsBar` in `pdfDocument.ts`), which the quote draws and the register adopts next.
 */

// ---------------------------------------------------------------------------
// Dynamic column fitting: every column is at least as wide as its widest
// single-line content (so cell text never wraps / gets "squished"), and when
// that does not fit the portrait page width, the widest columns are shrunk
// proportionally down to their floor. The table always ends exactly at the
// right margin. Ellipsis in the cell renderers is the last-resort fallback.
// ---------------------------------------------------------------------------

interface PdfFitColumnSpec {
  label: string;
  align: 'left' | 'right' | 'center';
  /** Width below which the column is never shrunk. */
  minW: number;
  /** Horizontal padding reserved for cell content (both sides). */
  padX: number;
  /** Padding used when measuring the header label (defaults to padX). */
  headerPadX?: number;
  headerFontSize: number;
  /** Cell values used to measure the natural single-line content width. */
  cells: Array<{ text: string; bold?: boolean; fontSize: number }>;
}

function measurePdfTextWidth(
  doc: PDFKit.PDFDocument,
  text: string,
  bold: boolean,
  fontSize: number
): number {
  doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize);
  // Multi-line labels (e.g. "Total / lf\n(with Color)") are as wide as their widest line.
  return text
    .split('\n')
    .reduce((m, line) => Math.max(m, doc.widthOfString(line)), 0);
}

/**
 * Hard-wrapping moved into the shared document layer (`wrapTextToWidth` in
 * `pdfDocument.ts`), measured in the family and size that draw the text.
 */

function fitPdfColumns(
  doc: PDFKit.PDFDocument,
  usableW: number,
  specs: PdfFitColumnSpec[]
): PdfColumn[] {
  // Floor = max(minW, header width): a column never shrinks below the width its
  // own header label needs, so headers keep their explicit line count (max 2)
  // even when long cell text pressures the layout.
  const headerWidths = specs.map((s) => {
    const headerPad = s.headerPadX ?? s.padX;
    return measurePdfTextWidth(doc, s.label, true, s.headerFontSize) + headerPad;
  });
  const minWidths = specs.map((s, i) => Math.max(s.minW, headerWidths[i]));
  const widths = specs.map((s, i) => {
    const contentW = s.cells.reduce(
      (m, c) =>
        Math.max(
          m,
          measurePdfTextWidth(doc, c.text, !!c.bold, c.fontSize) + s.padX
        ),
      0
    );
    return Math.max(minWidths[i], contentW);
  });

  let sum = widths.reduce((a, b) => a + b, 0);
  if (sum < usableW) {
    // Distribute leftover space proportionally so the table still fills the page.
    const leftover = usableW - sum;
    for (let i = 0; i < widths.length; i++) widths[i] += (leftover * widths[i]) / sum;
  } else if (sum > usableW) {
    // Shrink the widest columns proportionally to their room above the floor.
    const shrinkable = widths.map((w, i) => Math.max(0, w - minWidths[i]));
    const totalShrinkable = shrinkable.reduce((a, b) => a + b, 0);
    if (totalShrinkable > 0) {
      const f = Math.min(1, (sum - usableW) / totalShrinkable);
      for (let i = 0; i < widths.length; i++) widths[i] -= shrinkable[i] * f;
    } else {
      widths.splice(0, widths.length, ...minWidths);
    }
  }

  // Assign x positions; the last column absorbs rounding so the table ends
  // exactly at 40 + usableW (the right page margin).
  const cols: PdfColumn[] = [];
  let x = 40;
  for (let i = 0; i < specs.length; i++) {
    const w =
      i === specs.length - 1
        ? Math.max(minWidths[i], 40 + usableW - x)
        : widths[i];
    cols.push({ label: specs[i].label, x, w, align: specs[i].align });
    x += w;
  }
  return cols;
}

// ============================================================================
// 1. METAL COLORS EXPORTS — drawn by pdfColorsCatalog.ts on the shared document style.
// ============================================================================

export { buildColorsPdf } from './pdfColorsCatalog.ts';

// ============================================================================
// 2. METAL PRODUCTS EXPORTS — drawn by pdfProductsCatalog.ts on the shared document style.
// ============================================================================

export { buildProductsPdf } from './pdfProductsCatalog.ts';

// ============================================================================
// 3. SINGLE QUOTE (DRAFT OR ISSUED) EXPORTS — drawn by pdfQuote.ts on the shared
//    document style. The same builder renders a draft export and an issued quote.
// ============================================================================

export { buildSingleQuotePdf, type ExportQuotePayload } from './pdfQuote.ts';

// ============================================================================
// 4. ISSUED QUOTES TABLE EXPORTS
// ============================================================================

export async function buildIssuedQuotesPdf(quotes: IssuedQuoteRow[]): Promise<Buffer> {
  const doc = createPdfDocument({ size: 'LETTER', margin: 40 });
  let y = await drawPdfBrandHeader(
    doc,
    'Issued Quotes Register',
    'WorkSafeBC: 201 255 418'
  );

  const cols = fitPdfColumns(doc, doc.page.width - 80, [
    {
      label: 'Quote Number',
      align: 'left',
      minW: 90,
      padX: 12,
      headerFontSize: 9.5,
      cells: quotes.map((q) => ({ text: q.quote_number, bold: true, fontSize: 9.5 })),
    },
    {
      label: 'Date',
      align: 'left',
      minW: 70,
      padX: 12,
      headerFontSize: 9.5,
      cells: quotes.map((q) => ({ text: q.quote_date, fontSize: 9.5 })),
    },
    {
      label: 'Customer',
      align: 'left',
      minW: 90,
      padX: 12,
      headerFontSize: 9.5,
      cells: quotes.map((q) => ({ text: q.customer_name || '—', fontSize: 9.5 })),
    },
    {
      label: 'Total (CAD)',
      align: 'right',
      minW: 80,
      padX: 12,
      headerFontSize: 9.5,
      cells: quotes.map((q) => ({ text: formatCAD(q.total_cents), bold: true, fontSize: 9.5 })),
    },
  ]);

  const drawHeader = (topY: number) => drawPdfTableHeader(doc, topY, 26, cols);

  y = drawHeader(y);

  let sumCents = 0;
  for (let i = 0; i < quotes.length; i++) {
    if (y > doc.page.height - 70) {
      doc.addPage();
      y = drawHeader(40);
    }

    const q = quotes[i];
    sumCents += q.total_cents;
    const rowH = 26;
    if (i % 2 === 1) {
      doc.rect(40, y, doc.page.width - 80, rowH).fill(NEUTRAL_BG);
    }

    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(BRAND_BLUE);
    drawPdfCenteredText(doc, q.quote_number, cols[0].x + 6, y, rowH, {
      width: cols[0].w - 12,
      height: rowH - 6,
      ellipsis: true,
    });

    doc.font('Helvetica').fontSize(9.5).fillColor(TEXT_DARK);
    drawPdfCenteredText(doc, q.quote_date, cols[1].x + 6, y, rowH, {
      width: cols[1].w - 12,
      height: rowH - 6,
      ellipsis: true,
    });
    drawPdfCenteredText(doc, q.customer_name || '—', cols[2].x + 6, y, rowH, {
      width: cols[2].w - 12,
      height: rowH - 6,
      ellipsis: true,
    });
    doc.font('Helvetica-Bold');
    drawPdfCenteredText(doc, formatCAD(q.total_cents), cols[3].x + 6, y, rowH, {
      width: cols[3].w - 12,
      align: 'right',
      height: rowH - 6,
      ellipsis: true,
    });

    drawPdfRowBorders(doc, y, rowH, cols);

    y += rowH;
  }

  y += 10;
  const regFooterH = 28;
  const footerX = cols[2].x;
  const footerW = cols[2].w + cols[3].w;
  doc.rect(footerX, y, footerW, regFooterH).fill(BRAND_GREEN);
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#FFFFFF');
  drawPdfCenteredText(doc, 'REGISTER TOTAL (CAD)', cols[2].x + 10, y, regFooterH, {
    width: cols[2].w - 20,
    align: 'left',
    height: regFooterH - 6,
    ellipsis: true,
  });
  drawPdfCenteredText(doc, formatCAD(sumCents), cols[3].x + 10, y, regFooterH, {
    width: cols[3].w - 20,
    align: 'right',
    height: regFooterH - 6,
    ellipsis: true,
  });

  return pdfToBuffer(doc);
}
