/**
 * The Customer Quote / Invoice: the document a customer keeps, the same one for a draft
 * export and an issued quote. It is drawn entirely from `shared/documentStyle.ts` through
 * the shared primitives in `pdfDocument.ts` — the lockup with the Quote Number in the
 * header's identifier slot, stamped on every page, the square metadata card with eyebrow
 * labels over the date, the Customer, the Customer's address and the Seller, the shared
 * table treatment at the quote's own tighter inset, and the one totals bar that
 * `pdfDocument.ts` draws for every document with a total.
 *
 * The sheet is here, and so is the Product Quote's table: `openQuoteSheet` draws the band, the
 * card and the page budget both kinds of quote stand on, and `closeQuoteSheet` the bar and the
 * closing block both end with. A Service Quote draws its own table on the same sheet — see
 * `pdfServiceQuote.ts` — so the fonts, the band, the margins, the totals bar, the warranty note
 * and the signatures cannot drift between the two documents (ADR-0021).
 *
 * Everything the Product Quote says is what it has always said: the same columns, the same Line
 * detail sizes, the same notes, the same Down Payment geometry, and the same closing block —
 * the payment note under the bar, then the signatures at the foot of the page with the rule
 * they sign under. What it wears comes from the tokens.
 */

import QRCode from 'qrcode';
import { formatCAD, splitCAD } from '../shared/format.ts';
import { formatDownPaymentPct } from '../shared/downPayment.ts';
import { type GrandTotalLine, seniorDiscountLines } from '../shared/seniorDiscount.ts';
import { formatMaterialSizeLine } from '../shared/size.ts';
import { footerQuantityLines } from '../shared/quoteFooter.ts';
import {
  formatLineQuantity,
  formatQuantityTotals,
  priceWords,
  type ProductUnit,
} from '../shared/unit.ts';
import {
  cellPadX,
  contentWidth,
  documentColours,
  documentComponentBlock,
  documentContentTop,
  documentContinuationTop,
  documentFonts,
  documentInsets,
  documentMoney,
  documentNote,
  documentPage,
  documentRules,
  documentSizes,
  documentTable,
  documentTracking,
  rowHeightFor,
} from '../shared/documentStyle.ts';
import {
  type DocumentCell,
  type DocumentColumn,
  type DocumentColumnSpec,
  type DocumentNote,
  type DocumentTotalsBar,
  type FooterNoteLayout,
  type TotalsBarLine,
  IN_TOTAL_ABSENT,
  NO_COLOR,
  blockRoom,
  createDocument,
  centredTileColumn,
  drawCellText,
  drawComponentBlock,
  drawEyebrow,
  drawInlineRuns,
  drawNote,
  drawRowBand,
  drawSwatch,
  drawTableHead,
  drawThumbnail,
  drawTotalsBar,
  finishDocument,
  footerNoteLayout,
  fitColumns,
  moneyColumnRightEdge,
  loadImageBuffer,
  measureCellHeight,
  noteLayout,
  rowFitsOnPage,
  sliceBlock,
  totalsBarHeight,
  widestFigureWidth,
  wrapTextToWidth,
} from './pdfDocument.ts';

const HEADER_TITLE = 'Customer Quote / Invoice';

/**
 * The one thing the quote adds to the shared footer: the warranty note above the rule, its
 * address printed in the brand green and linked. It closes the document, so it prints on the
 * last page only. Nothing follows the address: the note ends on the link.
 */
const FOOTER_NOTE: DocumentNote = {
  text: 'Did you know that Adelco Inc. offers a 25-year warranty on most of its installations and work? Find out more by visiting us at ',
  link: { text: 'adelcohomeservices.ca', url: 'https://adelcohomeservices.ca' },
};

/**
 * The website the QR code opens: the same address the footer note links, which prints directly
 * beneath the code. The code sits in the closing block, to the right of the Seller's signature
 * rule, top-aligned with the Signatures heading: the space right of the two signature columns
 * is empty for the block's whole height, so the code never collides with a rule or a label.
 */
const WEBSITE_URL = 'https://adelcohomeservices.ca';
/**
 * The QR code's drawn edge, in points: about 0.96in, a tenth down from the 77 it was at, and
 * still clear of the signature note below — the note opens ~90pt under the heading the code is
 * top-aligned with. Pure black on white, not a brand ink: the strongest contrast a scanner gets.
 */
export const QR_CODE_SIZE = 69;
/**
 * The message printed under the code, in small print wrapped to the code's own width — as many
 * lines as the wrapping takes — and justified flush with both edges of that narrow column, so
 * code and message read as one compact block. It names what the code opens, because the code
 * itself carries no readable words.
 */
export const QR_CAPTION = 'Scan with your phone camera to visit the AdelCo Inc. website';
/** The air between the code's bottom edge and the first line of its message, in points. */
export const QR_CAPTION_GAP = 4;

/**
 * The code's message, justified to the width of the code itself. Words are drawn one by one,
 * as `drawNote` in `pdfDocument.ts` draws its notes, so every word keeps its own place in the
 * extracted text; every line but the last is stretched flush with both edges of the column,
 * and the last is left ragged from its left edge. The shared note primitive cannot draw this
 * message directly: it sets from the left margin at the content width in the footer-note size,
 * while this keeps to the code's narrow column in the small-print size. It carries no link,
 * so nothing here annotates.
 */
function drawQrCaption(
  doc: PDFKit.PDFDocument,
  text: string,
  x: number,
  top: number,
  width: number
): void {
  doc
    .font(documentFonts.body)
    .fontSize(documentSizes.qrCaption)
    .fillColor(documentColours.textMuted);
  const lines = balancedLines(doc, text, width);
  const lineStep = doc.heightOfString('M', { lineBreak: false });
  const naturalGap = doc.widthOfString(' ');

  lines.forEach((line, i) => {
    const y = top + i * lineStep;
    const words = line.split(' ').filter(Boolean);
    const inkWidth = words.reduce((sum, word) => sum + doc.widthOfString(word), 0);
    const isLast = i === lines.length - 1;
    const gap =
      !isLast && words.length > 1 ? (width - inkWidth) / (words.length - 1) : naturalGap;

    let wordX = x;
    for (const word of words) {
      doc.text(word, wordX, y, { lineBreak: false });
      wordX += doc.widthOfString(word) + gap;
    }
  });
}

/**
 * Balanced line breaks for a narrow column: the split that least wastes it, measured as the
 * smallest total of squared slack over every line but the last — the last line stays ragged,
 * so its slack is not counted. A greedy wrap fills each line in turn and leaves the imbalance
 * wherever the words fall; in a column as narrow as the QR code's that shows as lines of very
 * different fills. Balancing first is what keeps the stretch the justification needs as small
 * as the words allow — where the words themselves are unevenly long, some stretch remains, and
 * that is the look this caption was chosen to keep.
 */
function balancedLines(doc: PDFKit.PDFDocument, text: string, width: number): string[] {
  const words = text.split(' ').filter(Boolean);
  const spaceW = doc.widthOfString(' ');
  const widths = words.map((word) => doc.widthOfString(word));
  const n = words.length;

  /** The width of words `i..j-1` on one line, with single spaces between them. */
  const lineWidth = (i: number, j: number): number => {
    let w = spaceW * (j - i - 1);
    for (let k = i; k < j; k++) w += widths[k];
    return w;
  };

  // best[j] = the least total squared slack the first j words can be set in; from[j] = where
  // that setting's last line starts. A line wider than the column is refused, except a single
  // word, which is set overflowing rather than dropped.
  const best = new Array<number>(n + 1).fill(Infinity);
  const from = new Array<number>(n + 1).fill(0);
  best[0] = 0;
  for (let j = 1; j <= n; j++) {
    for (let i = j - 1; i >= 0; i--) {
      const w = lineWidth(i, j);
      if (w > width && j - i > 1) break;
      const slack = width - w;
      const cost = j === n ? 0 : slack * slack;
      if (best[i] + cost < best[j]) {
        best[j] = best[i] + cost;
        from[j] = i;
      }
    }
  }

  const lines: string[] = [];
  for (let j = n; j > 0; j = from[j]) {
    lines.unshift(words.slice(from[j], j).join(' '));
  }
  return lines;
}

/**
 * The note that opens the closing block under the table, set exactly as the footer note is —
 * same face, same size, same two inks — with the deposit address linked and its thank-you on
 * a line of its own beneath it, a paragraph's gap down. As in the footer, nothing follows the
 * address: the sentence ends on the link.
 */
const PAYMENT_NOTE: DocumentNote = {
  text: 'To pay your invoice, please use the following email address for direct deposit: ',
  link: { text: 'adel@adelcohomeservices.com', url: 'mailto:adel@adelcohomeservices.com' },
  closing: 'Thank you for your business!',
};

/** The quote's tighter cell inset, reserved on both sides of every column. */
const PAD_X = documentInsets.cellDense * 2;
/** The Product column reserves its thumbnail, the gap after it, and both cell insets. */
export const THUMBNAIL_PAD = PAD_X + documentTable.thumbnail.width + documentTable.thumbnail.gap;
/** The Color column reserves its swatch, the gap after it, and both cell insets. */
export const SWATCH_PAD = PAD_X + documentTable.swatch.width + documentTable.swatch.gap;
/** The air a Total Price cell leaves between its currency symbol and its digits. */
const MONEY_SYMBOL_GAP = documentMoney.symbolGap;

/** The gap between the card and the table. */
const METADATA_GAP = 14;
/** The card's labels and values sit at these offsets from the card's top. */
const METADATA_LABEL_OFFSET = 10;
const METADATA_VALUE_OFFSET = 25;
/**
 * The air the card keeps under its values: a step like the one above its labels. The card's own
 * height is never declared — it is what its labels, its tallest value and this air come to, so
 * a card whose values all fit their columns is the one-line card it has always been, and each
 * line a name or an address wraps to makes it one line taller.
 */
const METADATA_FOOT = 12;

/** A row is never shorter than this, and grows by the height of its wrapped note. */
const MIN_ROW_H = 56;
const NOTE_ROW_PADDING = 10;

/**
 * The room the retired Additional Costs column held in the fitted table, in points: measured
 * where it last printed, at the page this document is set on. The column is gone, and its room
 * is shared out rather than left to the proportional fill — two thirds of it widen Notes, which
 * is the one column with text to spend it on, and the last third is divided between the
 * columns that remain.
 */
const RETIRED_ADDITIONAL_COSTS_W = 60;
/** The Notes column's place in the fitted table, and the one column the room above widens. */
const NOTES_COLUMN = 4;

/**
 * The gap the payment note takes under the totals bar: the very gap the footer note keeps
 * above the rule.
 */
const PAYMENT_NOTE_GAP = documentPage.footer.noteGap;
/** The air the payment note keeps above the Signatures heading when the two share a page. */
const SIGNATURES_GAP = 30;
/** The heading's own line box, in the eyebrow size it is set in. */
const SIGNATURES_HEADING_H = 10;
/** Between the heading and the two rules: a step wider than the gaps above it. */
const SIGNATURE_RULE_GAP = 48;
/** Between a rule and the label set under it. */
const SIGNATURE_LABEL_OFFSET = 5;
/** One label's line box, in the eyebrow face it is set in: measured, never guessed. */
const labelLineHeight = (doc: PDFKit.PDFDocument): number => {
  doc.font(documentFonts.bodySemibold).fontSize(documentSizes.eyebrow);
  return doc.heightOfString('M', { lineBreak: false });
};
/** The signature block's own height, from its heading's line box to its labels' last one. */
const signaturesHeight = (labelH: number): number =>
  SIGNATURES_HEADING_H + SIGNATURE_RULE_GAP + SIGNATURE_LABEL_OFFSET + labelH;
/**
 * The air the signature block keeps above the footer note it closes on: the note's own paragraph
 * gap plus a step, so the signatures stand further off the warranty note than the thank-you
 * stands from the sentence above it.
 */
export const SIGNATURES_FOOT_GAP = documentNote.paragraphGap + 24;

/**
 * The sale a signature is required from, in cents. It is the figure the note under the
 * signatures names — stated on every quote, whatever its own total, so a customer reads the
 * rule that governs the sale before signing it.
 */
const SIGNATURE_REQUIRED_ABOVE_CENTS = 300_000;

/**
 * The note under the signature labels, in the words the customer reads: a starred line, set in
 * italic, and no full stop — the star is the punctuation the sentence ends on. The rule is
 * stated without an article, as the line the customer signs under is worded.
 */
export const SIGNATURE_NOTE = `* Signature is required for any sale over ${formatCAD(SIGNATURE_REQUIRED_ABOVE_CENTS)}`;

/** Between a label's line box and the note under it. */
export const SIGNATURE_NOTE_GAP = 18;

/** The note's own height, wrapped to the page: measured, never guessed. */
const signatureNoteHeight = (doc: PDFKit.PDFDocument): number => {
  doc.font(documentFonts.body).fontSize(documentSizes.footerNote);
  return doc.heightOfString(SIGNATURE_NOTE, { width: contentWidth() });
};

/**
 * Fits the table to the page and shares a retired column's room out: `retiredW` points, two
 * thirds to the column at `widenedIndex` and the last third divided evenly between the rest.
 * `fitColumns` fills the page, so every column already holds its proportional share of that
 * room; scaling each back out of it and handing the room out again is what turns a share into
 * the split the document asks for. The table still ends exactly on the right margin.
 */
export function fitColumnsSharingRoom(
  doc: PDFKit.PDFDocument,
  specs: DocumentColumnSpec[],
  retiredW: number,
  widenedIndex: number
): DocumentColumn[] {
  const usable = contentWidth();
  const fitted = fitColumns(doc, usable, specs);
  const scale = (usable - retiredW) / usable;
  const widenedShare = (retiredW * 2) / 3;
  const otherShare = retiredW / 3 / (fitted.length - 1);
  let x = documentPage.margin;
  return fitted.map((col, i) => {
    const w = col.w * scale + (i === widenedIndex ? widenedShare : otherShare);
    const placed: DocumentColumn = { ...col, x, w };
    x += w;
    return placed;
  });
}

/**
 * The values every quote document states above its table, whichever kind it prints: the Quote
 * Number the document is known by, the date, the Customer and their address, the Seller, the
 * two shares of the Grand Total, and the state an Empty invoice represents.
 */
export interface QuoteDocumentHeader {
  quote_number: string;
  quote_date: string;
  customer_name: string | null;
  /** Where the Customer is reached; absent when the quote names none. */
  customer_address?: string | null;
  seller_name?: string | null;
  /** Down Payment share of the Grand Total; absent when none was agreed. */
  down_payment_pct?: number | null;
  /** Senior Discount taken off the Grand Total; absent when none was agreed. */
  senior_discount_pct?: number | null;
  /**
   * True for an Empty invoice: the columns its table turns off —
   * Notes and Total Price on both kinds, and Quantity on a Product Quote, where a Service Quote
   * keeps the range it was quoted for in its Quantity column (ADR-0027) — print empty, and its
   * totals bar keeps its labels without their amounts. Every other column prints what it always
   * printed.
   */
  empty_invoice?: boolean;
  total_cents: number;
}

export interface ExportQuotePayload extends QuoteDocumentHeader {
  items: Array<{
    product_name: string;
    product_image_path: string | null;
    material_type?: string | null;
    width_in?: number | null;
    gauge?: string | null;
    length_ft?: number | null;
    color_name: string;
    color_hex: string;
    product_price_per_lf_cents: number;
    color_price_per_lf_cents: number;
    combined_price_per_lf_cents: number;
    /** The Unit the Line bills in; null is Fixed Price, with no quantity and the Price charged once. */
    unit: ProductUnit;
    quantity: number | null;
    note?: string | null;
    line_total_cents: number;
    /** True when this row is a Component of the Line above it; its number reads `1.1`. */
    component?: boolean;
    /** 1 when a Component's price counted toward the Grand Total, 0 when it did not. */
    in_total?: number;
  }>;
}

/** One column of the metadata card: what it is called, and the room it takes on the card. */
export interface MetadataColumn {
  key: MetadataColumnKey;
  label: string;
  x: number;
  w: number;
}

/**
 * The card's columns, in the order they print: the date, the Customer, the Customer's address
 * under the name it belongs to, the Seller, and the Down Payment last when one was agreed — the
 * order the Issued Quote's sheet reads on screen.
 */
type MetadataColumnKey = 'date' | 'customer' | 'address' | 'seller' | 'downPayment';

/** What each column's eyebrow says — the words the card has always printed. */
const METADATA_LABELS: Record<MetadataColumnKey, string> = {
  date: 'DATE',
  customer: 'CUSTOMER',
  address: 'CUSTOMER ADDRESS',
  seller: 'SELLER',
  downPayment: 'DOWN PAYMENT',
};

/**
 * The card's inner edge: its frame stands on the margin, and its labels and values sit one
 * step inside it, so the card's text never touches its own rule.
 */
const METADATA_INSET = 14;
const METADATA_LEFT = documentPage.margin + METADATA_INSET;
const METADATA_RIGHT = documentPage.margin + contentWidth() - METADATA_INSET;
/** The air between two columns, so no two values can run together. */
const METADATA_COLUMN_GAP = 14;
/**
 * The two fixed columns hold a fixed string as well as an eyebrow: a date of ten digits and a
 * percentage of three. Their columns are measured against the widest either can print, and an
 * eyebrow never wraps — a label left to wrap would run into the value under it. A name and an
 * address are measured by their eyebrow alone: they wrap rather than push the card out of shape.
 */
const METADATA_DATE_SHAPE = '0000-00-00';
const METADATA_PERCENTAGE_SHAPE = '00%';
const METADATA_VALUE_SHAPES: Partial<Record<MetadataColumnKey, string>> = {
  date: METADATA_DATE_SHAPE,
  downPayment: METADATA_PERCENTAGE_SHAPE,
};

/**
 * The quote's metadata card, from its inner left edge to its inner right one, one gap between
 * the columns: the date, the Customer, the Customer's address, the Seller, and the Down Payment
 * last when one was agreed.
 *
 * Every column is as wide as it has to be — its eyebrow, or the value it prints where that value
 * is a fixed shape — and then takes the same share of the air the card has left over. The air is
 * divided evenly rather than the room, so the columns read as one rhythm however many of them the
 * quote fills: an address is wider than a name because it says more, never because the columns
 * were dealt unequal shares. Taken together the shares spend the room exactly, so the card closes
 * on the same inner edge it opens on, with or without a Down Payment.
 */
export function metadataColumns(
  doc: PDFKit.PDFDocument,
  hasDownPayment: boolean
): MetadataColumn[] {
  const keys: MetadataColumnKey[] = hasDownPayment
    ? ['date', 'customer', 'address', 'seller', 'downPayment']
    : ['date', 'customer', 'address', 'seller'];

  // An eyebrow is measured in the face and the tracking it prints in, so a column is never
  // narrower than the word over its value.
  const labelWidth = (key: MetadataColumnKey): number => {
    doc.font(documentFonts.bodySemibold).fontSize(documentSizes.eyebrow);
    const label = METADATA_LABELS[key];
    return doc.widthOfString(label) + documentTracking.eyebrow * label.length;
  };
  const valueWidth = (shape: string): number => {
    doc.font(documentFonts.mono).fontSize(documentSizes.metadataValue);
    return doc.widthOfString(shape);
  };

  const needs = keys.map((key) => {
    const shape = METADATA_VALUE_SHAPES[key];
    return Math.max(labelWidth(key), shape ? valueWidth(shape) : 0);
  });
  const room = METADATA_RIGHT - METADATA_LEFT - METADATA_COLUMN_GAP * (keys.length - 1);
  const air = (room - needs.reduce((sum, need) => sum + need, 0)) / keys.length;

  let x = METADATA_LEFT;
  return keys.map((key, i) => {
    const column: MetadataColumn = { key, label: METADATA_LABELS[key], x, w: needs[i] + air };
    x += column.w + METADATA_COLUMN_GAP;
    return column;
  });
}

/**
 * A quote document once it is opened: the page it draws on, the header every page carries, and
 * the block the footer note reserves at the foot of each page.
 *
 * Both kinds of quote open this way and close the same way, so the two documents differ in the
 * table they print and in nothing else — the fonts, the band, the margins, the totals bar, the
 * warranty note and the signatures are the ones the customer already knows (ADR-0021).
 */
export interface QuoteSheet {
  doc: PDFKit.PDFDocument;
  /** Stamped on the first page and on each continuation page alike. */
  header: { title: string; identifier: string };
  footerNote: FooterNoteLayout;
  /** Where every page's content has to stop: the block the footer note keeps free. */
  contentBottom: number;
}

/**
 * Opens a quote document: the page, the header every page carries — its identifier slot holding
 * the Quote Number, the one value the quote is known by, or `DRAFT` where it has none — and the
 * metadata card under the band. A quote exported as an Empty invoice carries no
 * identifier at all: its title stands alone (see the sheet's header below).
 *
 * Returns the sheet, and where the table it is about to print starts: directly under the card.
 */
export function openQuoteSheet(quote: QuoteDocumentHeader): { sheet: QuoteSheet; y: number } {
  const doc = createDocument();
  // The footer note closes the document, so it is drawn on the last page only — and which
  // page that is is known only once every Line is placed. Every page therefore keeps the
  // note's block free: no row, totalling bar or payment note is fitted past `contentBottom`,
  // and the signature block is anchored above the note from `footerNote.top`.
  const footerNote = footerNoteLayout(doc, FOOTER_NOTE);
  const sheet: QuoteSheet = {
    doc,
    // The header every page carries: its identifier slot takes the Quote Number, the one value
    // the quote is known by — a draft has none and prints `DRAFT` there. An Empty invoice
    // prints no identifier: the DRAFT a draft wears states a document on its way to being
    // priced, and this one prints no billing figure, so the title stands alone.
    header: {
      title: HEADER_TITLE,
      identifier: quote.empty_invoice === true ? '' : quote.quote_number,
    },
    footerNote,
    contentBottom: footerNote.contentBottom,
  };
  let y = documentContentTop;

  // ------------------------------------------------------------------
  // The metadata card: its labels set as eyebrows, its values in the faces their roles give
  // them — the date and the bare percentage in the monospaced face, the two names in the sans,
  // the Customer's address in the same sans a cut lighter. Its frame is the table's frame: same
  // colour, same weight, and as tall as the values it holds.
  // ------------------------------------------------------------------
  const downPaymentPct = typeof quote.down_payment_pct === 'number' ? quote.down_payment_pct : null;
  const hasDownPayment = downPaymentPct !== null;
  const meta = metadataColumns(doc, hasDownPayment);

  // What each column prints, in the face its role gives it: the date and the bare percentage —
  // no label text, no amount — in the monospaced face, a name in the sans, and the Customer's
  // address one cut lighter, as a detail under the name it belongs to. A column the quote has
  // nothing for prints the dash the card has always printed.
  const cardValues: Partial<Record<MetadataColumnKey, { text: string; font: string }>> = {
    date: { text: quote.quote_date, font: documentFonts.mono },
    customer: { text: quote.customer_name?.trim() || '//', font: documentFonts.bodyBold },
    seller: { text: quote.seller_name?.trim() || '//', font: documentFonts.bodyBold },
    address: { text: quote.customer_address?.trim() || '//', font: documentFonts.body },
    ...(downPaymentPct !== null
      ? {
          downPayment: {
            text: formatDownPaymentPct(downPaymentPct),
            font: documentFonts.mono,
          },
        }
      : {}),
  };

  // The card is as tall as what it prints: the taller of its values — wrapped in the column it
  // has to fit, in the face it prints in — under the labels, over its foot air. Nothing is cut
  // to fit: a name or an address that runs past its column pushes the card down with it.
  const valueHeight = Math.max(
    ...meta.map((column) => {
      const value = cardValues[column.key];
      if (!value) return 0;
      doc.font(value.font).fontSize(documentSizes.metadataValue);
      return doc.heightOfString(value.text, { width: column.w });
    })
  );
  const cardH = METADATA_VALUE_OFFSET + valueHeight + METADATA_FOOT;

  doc.save();
  doc
    .lineWidth(documentRules.hairline)
    .strokeColor(documentColours.hairline)
    .rect(documentPage.margin, y, contentWidth(), cardH)
    .fillAndStroke(documentColours.neutralFill, documentColours.hairline);
  doc.restore();

  for (const column of meta) {
    const value = cardValues[column.key];
    if (!value) continue;
    drawEyebrow(doc, column.label, column.x, y + METADATA_LABEL_OFFSET);
    doc
      .font(value.font)
      .fontSize(documentSizes.metadataValue)
      .fillColor(documentColours.textDark)
      .text(value.text, column.x, y + METADATA_VALUE_OFFSET, { width: column.w });
  }

  y += cardH + METADATA_GAP;

  return { sheet, y };
}

export async function buildSingleQuotePdf(quote: ExportQuotePayload): Promise<Buffer> {
  const { sheet, y: tableTop } = openQuoteSheet(quote);
  const { doc, contentBottom } = sheet;
  let y = tableTop;

  // ------------------------------------------------------------------
  // The table: the shared head and hairlines at the quote's own tighter inset. The columns
  // are the ones the quote has always printed.
  // ------------------------------------------------------------------
  const headerFont = documentFonts.bodySemibold;
  const headerSize = documentSizes.tableHeadLabel;

  const money: Omit<DocumentCell, 'text'> = { font: documentFonts.mono, size: documentSizes.money };

  /** Whether a row is a Component, sitting under the Product it came with. */
  const isComponent = (it: ExportQuotePayload['items'][number]): boolean => it.component === true;

  /**
   * What a row adds to the Grand Total. A Component prints its own amount only when it was In
   * Total; otherwise the part came inside its Product's price and the block says so in
   * `IN_TOTAL_ABSENT`'s word, so the column still sums to the total beneath it (GLOSSARY: In
   * Total). The row itself prints in both states — a part nobody paid for is still a part the
   * customer receives.
   */
  const chargedCents = (it: ExportQuotePayload['items'][number]): number =>
    isComponent(it) && it.in_total === 0 ? 0 : it.line_total_cents;

  /** A Component's amount as its line prints it: its figure, or the word that stands in it. */
  const componentAmountText = (it: ExportQuotePayload['items'][number]): string =>
    isComponent(it) && it.in_total === 0 ? IN_TOTAL_ABSENT : formatCAD(it.line_total_cents);

  // Products are numbered 1, 2, 3 … A Component carries no number of its own: it is drawn in
  // the block beneath its Product, so it reads as a part of that Product and never as a Line
  // of its own (GLOSSARY: Line).
  const rowNumbers: Array<string | null> = [];
  let productNumber = 0;
  for (const it of quote.items) {
    if (isComponent(it)) {
      rowNumbers.push(null);
    } else {
      productNumber += 1;
      rowNumbers.push(String(productNumber));
    }
  }

  // An Empty invoice bills nothing: nothing on its Lines was priced,
  // so the three columns those figures live in print empty, and the bar under the table keeps
  // its labels without their amounts. Everything else prints as it always has.
  const emptyInvoice = quote.empty_invoice === true;

  // The Senior Discount's lines close the table in the bar, and their amounts land in the Total
  // Price column: the column is fitted to them and every figure below aligns to them.
  const seniorDiscountPct =
    typeof quote.senior_discount_pct === 'number' ? quote.senior_discount_pct : null;
  const grandTotalLines: GrandTotalLine[] = seniorDiscountLines(quote.total_cents, seniorDiscountPct);
  // The lines the bar prints: the same, with their amounts left blank when the quote bills
  // nothing. The labels stand, so the customer still reads what the bar is about, and the
  // figures they would have added up to are simply not there.
  const barLines: TotalsBarLine[] = emptyInvoice
    ? grandTotalLines.map((line) => ({ label: line.label, amountCents: null }))
    : grandTotalLines;
  // Every figure that prints in the Total Price column — a Line's own total and the bar's
  // totals beneath the table — so the column is fitted to the widest of them and they align.
  const totalPriceFigures = emptyInvoice
    ? []
    : [...quote.items.map(chargedCents), ...grandTotalLines.map((line) => line.amountCents)];

  /**
   * A Line's Price as the document states it: one figure, read per the Unit its Product is
   * sold in, so a piece count is never priced by the foot (ADR-0011). A Fixed Price Line has
   * no suffix, since a flat amount is not per anything. A Line priced at $0.00 states no price
   * line at all — a good given away prints its name and its figures, never a zero rate. Null
   * where the line is left off rather than stated empty; the cell's fitting and the page read
   * the same string.
   */
  const pricePerUnitText = (it: ExportQuotePayload['items'][number]): string | null =>
    it.product_price_per_lf_cents === 0
      ? null
      : `(${formatCAD(it.product_price_per_lf_cents)}${priceWords(it.unit).suffix})`;

  /**
   * The lines a Line's Product cell sets beside its thumbnail, and a Color cell beside its
   * swatch. The same lines fit the column, measure the cell's block and reach the page, so the
   * three cannot disagree about how wide a cell's text is.
   */
  const productLines = (it: ExportQuotePayload['items'][number]): DocumentCell[] => {
    // The Size prints beside the Material Type in the same line, not on its own.
    const detailLine = formatMaterialSizeLine(it.material_type, it);
    const price = pricePerUnitText(it);
    return [
      { text: it.product_name, font: documentFonts.bodyBold, size: documentSizes.quoteLineName },
      ...(detailLine
        ? [{ text: detailLine, font: documentFonts.body, size: documentSizes.quoteLineDetail }]
        : []),
      ...(price
        ? [{ text: price, font: documentFonts.body, size: documentSizes.quoteLineDetail }]
        : []),
    ];
  };
  /**
   * What a Component prints in the Product column: its name, with the Material Type and Size
   * beside it on the same line. Only the name fits the column: the table's widths are the ones
   * its Products set, and a spec that does not fit inside the block is ellipsised there rather
   * than widening every column on the page for the sake of a part.
   */
  const componentNameCell = (it: ExportQuotePayload['items'][number]): DocumentCell[] => [
    {
      text: it.product_name,
      font: documentFonts.bodySemibold,
      size: documentSizes.quoteLineDetail,
    },
  ];

  /**
   * The surcharge a Line was sold with, printed under its Color. A Color carries no price any
   * more, so a Line issued since records zero and prints nothing; a Line issued before keeps
   * the amount it was sold at and still shows it (ADR-0007).
   */
  const colorSurchargeText = (it: ExportQuotePayload['items'][number]): string | null =>
    it.color_price_per_lf_cents > 0 ? `(+${formatCAD(it.color_price_per_lf_cents)})` : null;

  const colorLines = (it: ExportQuotePayload['items'][number]): DocumentCell[] => {
    const surcharge = colorSurchargeText(it);
    return [
      { text: it.color_name, font: documentFonts.body, size: documentSizes.quoteLineName },
      ...(surcharge
        ? [{ text: surcharge, font: documentFonts.body, size: documentSizes.quoteLineDetail }]
        : []),
    ];
  };

  /**
   * A Line's quantity as the table prints it, in the Unit it bills in — or the dash a Fixed
   * Price Line takes instead. An Empty invoice prints no quantity, so the column reads
   * empty rather than claiming a Line has no measure.
   */
  const quantityText = (it: ExportQuotePayload['items'][number]): string =>
    emptyInvoice ? '' : formatLineQuantity(it.quantity, it.unit);

  const specs: DocumentColumnSpec[] = [
    {
      label: '#',
      align: 'center',
      minW: 24,
      padX: PAD_X,
      headerFont,
      headerSize,
      cells: rowNumbers.flatMap((text) => (text === null ? [] : [{ ...money, text }])),
    },
    {
      label: 'Product',
      align: 'center',
      minW: 130,
      padX: THUMBNAIL_PAD,
      headerFont,
      headerSize,
      cells: quote.items.flatMap((it) =>
        isComponent(it) ? componentNameCell(it) : productLines(it)
      ),
    },
    {
      label: 'Color',
      align: 'center',
      minW: 60,
      padX: SWATCH_PAD,
      headerFont,
      headerSize,
      // A Component's Color is a dot and nothing else, so it fits no column width.
      cells: quote.items.flatMap((it) => (isComponent(it) ? [] : colorLines(it))),
    },
    {
      // Each cell says which Unit it counts in, so a piece count never reads as a length.
      label: 'Quantity',
      align: 'center',
      minW: 52,
      padX: PAD_X,
      headerFont,
      headerSize,
      cells: quote.items.map((it) => ({ ...money, text: quantityText(it) })),
    },
    {
      label: 'Notes',
      align: 'center',
      minW: 40,
      padX: PAD_X,
      headerFont,
      headerSize,
      cells: quote.items.map((it) => ({
        // Measure only a capped prefix of long notes so the column width stays stable; the
        // full text is hard-wrapped inside the cell at render time. A quote that records no
        // note has none to measure.
        text: emptyInvoice ? '' : (it.note?.trim() || '').slice(0, 24),
        font: documentFonts.body,
        size: documentSizes.quoteLineNote,
      })),
    },
    {
      label: 'Total\nPrice',
      align: 'center',
      // Floor fits the grand-total amount in the bar, so amounts never wrap to a second line.
      minW: 61,
      // The column reserves the air a cell leaves between its symbol and its digits.
      padX: PAD_X + MONEY_SYMBOL_GAP,
      headerFont,
      headerSize,
      // The bar's totals land in this column too, so they are fitted with it: the widest figure
      // that prints here sets the column, and every figure below ends on its right edge.
      cells: totalPriceFigures.map((cents) => ({ ...money, text: formatCAD(cents) })),
    },
  ];

  // The Additional Costs column is gone; the room it held widens Notes and, a third of it,
  // the columns that remain.
  const cols = fitColumnsSharingRoom(doc, specs, RETIRED_ADDITIONAL_COSTS_W, NOTES_COLUMN);

  /**
   * The one right edge every figure in the Total Price column ends on, and the widest of them
   * — a Line's own total or the bar's — sets it: that figure keeps the column's own place and
   * every shorter one ends on its right edge, so the amounts read as one column of figures and
   * a reader compares them from the last digit back. Left edges alone would let a short amount
   * run out short of the rest.
   */
  const totalFigureRight = moneyColumnRightEdge(
    cols[5],
    widestFigureWidth(
      doc,
      totalPriceFigures.map((cents) => ({ cents }))
    ),
    PAD_X
  );

  /**
   * Where the bar's block ends: on the edge the Total Price column's figures end on, so the
   * totals sit in the column of figures they add up. An Empty invoice has no billing figures
   * there to line up with, so its block ends where that column opens — the labels stop on the
   * column's own edge instead of reaching into it.
   */
  const totalsRight = emptyInvoice ? cols[5].x : totalFigureRight;

  const drawHead = (topY: number) => drawTableHead(doc, topY, cols, documentInsets.cellDense);
  y = drawHead(y);

  // Pre-load all Line thumbnails in parallel (sharp is async).
  const imageBuffers = await Promise.all(
    quote.items.map((it) => loadImageBuffer(it.product_image_path))
  );

  const thumbnail = documentTable.thumbnail;
  const swatch = documentTable.swatch;

  // One geometry per tile column, measured from every Line that prints a tile and a name: the
  // thumbnails and the swatches line up on one left edge down the table instead of each
  // centreing in a block as wide as its own name. The text beside them keeps its centring in
  // that one block. Components are left out: a part draws a smaller icon and a square of its
  // colour, both on these same two left edges, and its name runs its own line in the column.
  const prodCell = centredTileColumn(
    doc,
    cols[1],
    documentInsets.cellDense,
    thumbnail,
    quote.items.flatMap((it) => (isComponent(it) ? [] : [productLines(it)]))
  );
  const colorCell = centredTileColumn(
    doc,
    cols[2],
    documentInsets.cellDense,
    swatch,
    quote.items.flatMap((it) => (isComponent(it) ? [] : [colorLines(it)]))
  );

  // The bar closes the table, so its height is reserved together with the last Line: a break
  // never separates the two. Its height depends only on the lines it prints, not on the
  // summary above them, so it can be reserved before the rows are drawn.
  const barHeight = totalsBarHeight({ summary: '', lines: barLines });

  /**
   * A figure in the Total Price column, ending on the column's one right edge: the currency
   * symbol a hair off its digits, both on the same x positions as every other figure. The
   * Product rows and the Component lines beneath them both draw through it, so a part's
   * amount cannot end anywhere but under the amount of the Product it belongs to — set at the
   * row's size, or at the smaller one a Component's own figures print in.
   */
  const drawFigure = (
    text: string,
    top: number,
    height: number,
    ink: string,
    size: number = documentSizes.money
  ): void => {
    doc.font(documentFonts.mono).fontSize(size).fillColor(ink);
    const { symbol, digits } = splitCAD(text);
    const symbolW = doc.widthOfString(symbol);
    const digitsW = doc.widthOfString(digits);
    const figureX = totalFigureRight - (symbolW + MONEY_SYMBOL_GAP + digitsW);
    // The room the run is given keeps the band's own breath, so a line as short as a
    // Component's never reaches the renderer as an overflow it would clip.
    const room = height - documentInsets.cellText;
    drawCellText(doc, symbol, figureX, top, height, {
      width: symbolW + 0.6,
      align: 'left',
      height: room,
    });
    drawCellText(doc, digits, figureX + symbolW + MONEY_SYMBOL_GAP, top, height, {
      width: digitsW + 0.6,
      align: 'left',
      height: room,
    });
  };

  /**
   * A word where an amount would be — `incl.` — ending on that same right edge, so the column
   * keeps one edge whether it prints a figure or says there is none. Only a Component says it,
   * so the word is set at a Component's own size.
   */
  const drawAmountWord = (text: string, top: number, height: number, ink: string): void => {
    doc
      .font(documentFonts.mono)
      .fontSize(documentSizes.componentLineMoney)
      .fillColor(ink);
    const width = doc.widthOfString(text);
    drawCellText(doc, text, totalFigureRight - width, top, height, {
      width: width + 0.6,
      align: 'left',
      height: height - documentInsets.cellText,
    });
  };

  /**
   * One Component's line inside its Product's block: the same columns as the table, one line
   * instead of a row. The part's own thumbnail, shrunk to the block's icon and standing on the
   * Product column's shared tile edge; its name with the Material Type and Size beside it; its
   * Color as a square of the colour with its name beside it; its quantity under the Quantity
   * head; and its amount on the column's one right edge — or `incl.`, when the part came inside
   * its Product's price (GLOSSARY: Include in Price).
   */
  const drawComponentLine = (index: number, top: number): void => {
    const item = quote.items[index];
    const lineHeight = documentComponentBlock.rowHeight;
    const icon = documentComponentBlock.iconSize;

    drawThumbnail(doc, prodCell.tileX, top + (lineHeight - icon) / 2, imageBuffers[index], icon);

    // The name, then its spec one gap later — one line, so a part reads as a line of the
    // equipment above it. When the spec would be cut too short to say anything, the name
    // takes the line on its own and is ellipsised instead.
    const nameX = prodCell.tileX + icon + documentComponentBlock.gap;
    const nameW = cols[1].x + cols[1].w - documentInsets.cellDense - nameX;
    const spec = formatMaterialSizeLine(item.material_type, item);
    doc.font(documentFonts.bodySemibold).fontSize(documentSizes.quoteLineDetail);
    const specFits =
      spec !== null &&
      nameW - doc.widthOfString(item.product_name) - documentComponentBlock.gap >=
        documentComponentBlock.specMinWidth;

    drawInlineRuns(
      doc,
      [
        {
          text: item.product_name,
          font: documentFonts.bodySemibold,
          size: documentSizes.quoteLineDetail,
          ink: documentColours.textDark,
        },
        ...(specFits
          ? [
              {
                text: spec,
                font: documentFonts.body,
                size: documentSizes.quoteLineDetail,
                ink: documentColours.brandBlue,
              },
            ]
          : []),
      ],
      nameX,
      top,
      lineHeight,
      nameW,
      documentComponentBlock.gap
    );

    // The Color column prints the part's colour as the block's small square, left-aligned on
    // the swatch's own edge above it, with the colour's name beside it. A part whose Product
    // offers no Colors has nothing to square, so the cell prints a dash instead (ADR-0009).
    const swatchSize = documentComponentBlock.swatchSize;
    if (item.color_hex) {
      drawSwatch(doc, colorCell.tileX, top + (lineHeight - swatchSize) / 2, item.color_hex, {
        width: swatchSize,
        height: swatchSize,
      });
    }
    const colorNameX = item.color_hex
      ? colorCell.tileX + swatchSize + documentComponentBlock.gap
      : colorCell.tileX;
    const colorNameW = cols[2].x + cols[2].w - documentInsets.cellDense - colorNameX;
    doc
      .font(documentFonts.body)
      .fontSize(documentSizes.quoteLineDetail)
      .fillColor(documentColours.textDark);
    drawCellText(doc, item.color_name || NO_COLOR, colorNameX, top, lineHeight, {
      width: colorNameW,
      height: lineHeight - documentInsets.cellText,
      align: 'left',
      ellipsis: true,
    });

    // The quantity, under the head it prints under on a Line, at a Component's own size — and
    // nothing at all on a quote that records none.
    if (!emptyInvoice) {
      doc
        .font(documentFonts.mono)
        .fontSize(documentSizes.componentLineMoney)
        .fillColor(documentColours.textDark);
      drawCellText(doc, quantityText(item), cols[3].x + documentInsets.cellDense, top, lineHeight, {
        width: cols[3].w - PAD_X,
        align: 'center',
        height: lineHeight - documentInsets.cellText,
        ellipsis: true,
      });

      // The amount, on the column's one right edge — or the word that stands in for it.
      const amount = componentAmountText(item);
      if (amount === IN_TOTAL_ABSENT) {
        drawAmountWord(amount, top, lineHeight, documentColours.textMuted);
      } else {
        drawFigure(amount, top, lineHeight, documentColours.brandGreen, documentSizes.componentLineMoney);
      }
    }
  };

  for (let i = 0; i < quote.items.length; i++) {
    const item = quote.items[i];

    // A Component is not a row: it is drawn in the block beneath the Product it came with.
    if (isComponent(item)) continue;

    /** The Components that follow this Product, in the order the quote lists them. */
    const componentIndexes: number[] = [];
    for (let j = i + 1; j < quote.items.length && isComponent(quote.items[j]); j++) {
      componentIndexes.push(j);
    }
    // One line per part, each the block's own height: the same list feeds the block's break and
    // the lines drawn inside it, so the shape and the words cannot disagree.
    const lineHeights = componentIndexes.map(() => documentComponentBlock.rowHeight);
    const blockPadY = documentComponentBlock.padY;

    // A row whose note wraps onto more lines grows so the full note fits. The Notes column
    // width is fitted from a capped prefix, so only the row height adapts. A quote that records
    // no note has none to wrap, so its rows keep the table's own height.
    const noteText = emptyInvoice ? '' : item.note?.trim() ?? '';
    const noteW = cols[4].w - PAD_X;
    doc.font(documentFonts.body).fontSize(documentSizes.quoteLineNote);
    const wrappedNote = noteText ? wrapTextToWidth(doc, noteText, noteW) : '';
    const noteH = wrappedNote ? measureCellHeight(doc, wrappedNote, { width: noteW }) : 0;
    // A row never grows taller than a page can hold: a note longer than that is ellipsised
    // inside the band rather than drawn off the bottom of the page.
    const rowH = rowHeightFor(Math.ceil(noteH) + NOTE_ROW_PADDING, MIN_ROW_H, contentBottom);

    // The last Product carries the bar below it, and every Product carries the block of its
    // Components: a block that fits a page is one piece — the Product moves rather than the block
    // splitting so the bar can close beside its last line. A block taller than a page breaks in
    // whole lines, and the bar's room on the page it ends on is `sliceBlock`'s to place.
    const isLastLine = quote.items.slice(i + 1).every(isComponent);
    const blockReserved = blockRoom(
      rowH,
      lineHeights,
      y + rowH,
      contentBottom,
      blockPadY,
      isLastLine ? barHeight : 0
    );
    if (!rowFitsOnPage(y, rowH + blockReserved, contentBottom)) {
      doc.addPage();
      y = drawHead(documentContentTop);
    }

    // Col 0: the Line's number, in the monospaced face a reader compares digit by digit. A
    // Component carries none — it prints in the block beneath its Product.
    doc.font(documentFonts.mono).fontSize(documentSizes.money).fillColor(documentColours.textMuted);
    drawCellText(doc, rowNumbers[i] ?? '', cols[0].x + documentInsets.cellDense, y, rowH, {
      width: cols[0].w - PAD_X,
      align: 'center',
      height: rowH - 6,
      ellipsis: true,
    });

    // Col 1: Product — the thumbnail, then the name with the Size beside the Material Type
    // and the per-lf price beneath it where the Line carries one. The tile and its lines are
    // one block: on the column's shared left edge, and centred in the row band.
    const detailLine = formatMaterialSizeLine(item.material_type, item);
    const prodPriceText = pricePerUnitText(item);
    drawThumbnail(doc, prodCell.tileX, y + (rowH - thumbnail.height) / 2, imageBuffers[i]);

    const prodTextX = prodCell.textX;
    const prodTextW = prodCell.textW;
    doc.font(documentFonts.bodyBold).fontSize(documentSizes.quoteLineName);
    const prodNameH = Math.min(
      measureCellHeight(doc, item.product_name, { width: prodTextW }),
      19
    );
    doc.font(documentFonts.body).fontSize(documentSizes.quoteLineDetail);
    const detailH = detailLine ? measureCellHeight(doc, detailLine, { width: prodTextW }) : 0;
    const prodPriceH = prodPriceText
      ? measureCellHeight(doc, prodPriceText, { width: prodTextW })
      : 0;
    const prodStackH =
      prodNameH + (detailLine ? 3 + detailH : 0) + (prodPriceText ? 3 + prodPriceH : 0);
    let prodCursorY = y + Math.max(3, (rowH - prodStackH) / 2);

    doc.font(documentFonts.bodyBold).fontSize(documentSizes.quoteLineName).fillColor(documentColours.textDark);
    doc.text(item.product_name, prodTextX, prodCursorY, {
      width: prodTextW,
      align: 'center',
      height: prodNameH + 2,
      ellipsis: true,
    });
    prodCursorY += prodNameH + 3;
    if (detailLine) {
      doc.font(documentFonts.body).fontSize(documentSizes.quoteLineDetail).fillColor(documentColours.brandBlue);
      doc.text(detailLine, prodTextX, prodCursorY, {
        width: prodTextW,
        align: 'center',
        height: detailH + 2,
        ellipsis: true,
      });
      prodCursorY += detailH + 3;
    }
    if (prodPriceText) {
      doc.font(documentFonts.body).fontSize(documentSizes.quoteLineDetail).fillColor(documentColours.textMuted);
      doc.text(prodPriceText, prodTextX, prodCursorY, { width: prodTextW, align: 'center' });
    }

    // Col 2: Color — the swatch and the name with any surcharge it was sold with beneath it,
    // one block on the column's shared left edge and centred in the row band, as the Product
    // cell is.
    const colorSurcharge = colorSurchargeText(item);
    // A Product offering no Colors leaves the Line with no colour to square: the cell prints a
    // dash where the swatch and its name would stand (ADR-0009).
    if (item.color_hex) {
      drawSwatch(doc, colorCell.tileX, y + (rowH - swatch.height) / 2, item.color_hex);
    }

    const colorTextX = colorCell.textX;
    const colorTextW = colorCell.textW;
    doc.font(documentFonts.body).fontSize(documentSizes.quoteLineName);
    const colorNameH = Math.min(
      measureCellHeight(doc, item.color_name || NO_COLOR, { width: colorTextW }),
      19
    );
    doc.font(documentFonts.body).fontSize(documentSizes.quoteLineDetail);
    const colorSurchargeH = colorSurcharge
      ? measureCellHeight(doc, colorSurcharge, { width: colorTextW })
      : 0;
    const colorStackH = colorNameH + (colorSurcharge ? 3 + colorSurchargeH : 0);
    const colorStartY = y + Math.max(3, (rowH - colorStackH) / 2);

    doc.font(documentFonts.body).fontSize(documentSizes.quoteLineName).fillColor(documentColours.textDark);
    doc.text(item.color_name || NO_COLOR, colorTextX, colorStartY, {
      width: colorTextW,
      align: 'center',
      height: colorNameH + 2,
      ellipsis: true,
    });
    if (colorSurcharge) {
      doc.font(documentFonts.body).fontSize(documentSizes.quoteLineDetail).fillColor(documentColours.textMuted);
      doc.text(colorSurcharge, colorTextX, colorStartY + colorNameH + 3, {
        width: colorTextW,
        align: 'center',
      });
    }

    // Col 3: the quantity in its Unit — left empty on a quote that records none.
    if (!emptyInvoice) {
      doc.font(documentFonts.mono).fontSize(documentSizes.money).fillColor(documentColours.textDark);
      drawCellText(doc, quantityText(item), cols[3].x + documentInsets.cellDense, y, rowH, {
        width: cols[3].w - PAD_X,
        align: 'center',
        height: rowH - 6,
        ellipsis: true,
      });
    }

    // Col 4: Notes — the full note, hard-wrapped to the column's inner width and centred.
    // The row height was already grown above to fit it, so no ellipsis is applied.
    if (noteText) {
      doc.font(documentFonts.body).fontSize(documentSizes.quoteLineNote).fillColor(documentColours.textMuted);
      drawCellText(doc, wrappedNote, cols[4].x + documentInsets.cellDense, y, rowH, {
        width: noteW,
        height: rowH - 8,
        align: 'center',
        ellipsis: true,
      });
    }

    // Col 5: the Line total, on the column's one right edge — the Product's figure in the
    // brand green, since it is what the Line adds to the Grand Total. A quote that records no
    // quantity bills nothing, so the cell stays empty.
    if (!emptyInvoice) {
      drawFigure(formatCAD(chargedCents(item)), y, rowH, documentColours.brandGreen);
    }

    drawRowBand(doc, y, rowH, cols);
    y += rowH;

    // The block of Components this Product came with, directly under its row: the tint, the
    // brand accent down its left edge and one line per part, so the parts read as one piece of
    // equipment with the Product rather than as rows of the table (see documentComponentBlock).
    // A block taller than a page continues under the head of the next one, whole lines only: the
    // tint and the accent close and reopen, so the parts still read as belonging to the Product
    // above them. Each page is opened as it is drawn, so the row above is already on it.
    if (lineHeights.length > 0) {
      const segments = sliceBlock(
        lineHeights,
        y,
        documentContinuationTop,
        contentBottom,
        blockPadY,
        isLastLine ? barHeight : 0
      );
      for (const segment of segments) {
        if (segment.opensPage) {
          doc.addPage();
          y = drawHead(documentContentTop);
        }
        drawComponentBlock(doc, y, segment.count);
        for (let line = 0; line < segment.count; line++) {
          drawComponentLine(
            componentIndexes[segment.first + line],
            y + blockPadY + line * documentComponentBlock.rowHeight
          );
        }
        // The block ends at the bottom of its last segment, wherever that segment landed.
        y += segment.height;
      }
    }
  }

  // ------------------------------------------------------------------
  // The totals bar: the one component that draws it, with the Senior Discount's percentage
  // and reduced amount beneath the Grand Total when one was agreed. It is the table's closing
  // block — the room above was reserved with the last Line, so it is drawn here, whole.
  // ------------------------------------------------------------------
  // What the bar says about the table: how many items it holds, and the Units their quantities
  // were billed in — never added across those Units, and read from the same rule the quote's own
  // footer reads (shared/quoteFooter), so the screen and the page never disagree.
  const itemCount = `${productNumber} item(s)`;
  const unitTotalsText = emptyInvoice
    ? ''
    : formatQuantityTotals(footerQuantityLines(quote.items));
  const bar: DocumentTotalsBar = {
    // The count is of Products: a Component is a part of the Line above it, not an item, while
    // a Fixed Price Line counts like any other. The footage and piece totals still take every
    // Component, since a part is supplied like any other — and take no Fixed Price Line, which
    // has no measure to be filed under.
    summary: [itemCount, unitTotalsText].filter(Boolean).join('  ·  '),
    lines: barLines,
  };
  return closeQuoteSheet(sheet, bar, { top: y, amountRight: totalsRight });
}

/**
 * Closes a quote document, from the totals bar that sums its table to the warranty note it ends
 * on: the Senior Discount's percentage and reduced amount beneath the Grand Total when one was
 * agreed, the payment note that belongs directly under the bar, the two signature rules at the
 * foot of their page, and the note the document ends on.
 *
 * The bar arrives whole: the table reserved its room above with its last row, so no page break
 * can separate a total from the lines it sums.
 */
export async function closeQuoteSheet(
  sheet: QuoteSheet,
  bar: DocumentTotalsBar,
  layout: { top: number; amountRight: number }
): Promise<Buffer> {
  const { doc, footerNote, contentBottom } = sheet;
  const totals = drawTotalsBar(doc, bar, layout.top, contentBottom, {
    amountRight: layout.amountRight,
  });

  // ------------------------------------------------------------------
  // The closing block, in the two parts it has: the payment note, which belongs directly under
  // the table — the same gap under the bar as the footer note keeps above the rule — and the
  // Signatures heading with the two rules and their two labels, which closes the page at its
  // foot, anchored from the warranty note rather than from the note above it. The two judge
  // their pages apart: the note stays where the table ends it while it fits there, and the
  // signatures open a page of their own rather than sit on top of it.
  // ------------------------------------------------------------------
  const labelH = labelLineHeight(doc);
  const noteH = signatureNoteHeight(doc);
  // The block closes on the note under the labels, so its foot is the note's own bottom: the
  // labels' boxes stand above it, and the heading above them, one gap over the labels.
  const signaturesBottom = footerNote.top - SIGNATURES_FOOT_GAP;
  const noteY = signaturesBottom - noteH;
  const headingY = noteY - SIGNATURE_NOTE_GAP - signaturesHeight(labelH);

  // The note travels as one block: its sentence and the thank-you under it are measured
  // together and placed together, so no page break can leave the thank-you behind on the page
  // above. It takes the gap under the bar while it fits on that page, and only when it does not
  // does it open the next one whole.
  let closingTop = totals.bottom + PAYMENT_NOTE_GAP;
  let payment = noteLayout(doc, PAYMENT_NOTE, closingTop);
  if (!rowFitsOnPage(closingTop, payment.height, contentBottom)) {
    doc.addPage();
    closingTop = documentContentTop;
    payment = noteLayout(doc, PAYMENT_NOTE, closingTop);
  }
  drawNote(doc, PAYMENT_NOTE, payment);

  // The signatures close the document at the foot of their page, above the warranty note. The
  // note under the table can leave them no room there, and they never sit on top of it: they
  // take the next page, keeping the same place at its foot.
  if (payment.bottom + SIGNATURES_GAP > headingY) {
    doc.addPage();
  }

  drawEyebrow(doc, 'Signatures:', documentPage.margin, headingY);
  const sigY = headingY + SIGNATURES_HEADING_H + SIGNATURE_RULE_GAP;

  const halfW = (contentWidth() / 2 - 16) / 2;
  const sigCols = [
    { x: documentPage.margin, label: 'Customer' },
    { x: documentPage.margin + halfW + 32, label: 'Seller' },
  ];
  doc.save();
  doc.lineWidth(documentRules.signature).strokeColor(documentColours.signatureRule);
  for (const c of sigCols) {
    doc.moveTo(c.x, sigY).lineTo(c.x + halfW, sigY).stroke();
  }
  doc.restore();
  for (const c of sigCols) {
    drawEyebrow(doc, c.label, c.x, sigY + SIGNATURE_LABEL_OFFSET, { width: halfW });
  }

  // The QR code closes the block's right side: the two signature columns end well short of the
  // right margin, and the code takes the empty space beside them, flush with the right margin
  // and top-aligned with the Signatures heading on the left. It is rendered at four times its
  // drawn size so the modules stay sharp in print. Under it, its message wraps to exactly the
  // code's width in the small-print size, justified flush with both edges of the code's column
  // so the block reads as one compact square, in the notes' own muted ink.
  const qrBuffer = await QRCode.toBuffer(WEBSITE_URL, {
    width: QR_CODE_SIZE * 4,
    margin: 1,
    color: { dark: documentColours.qrInk, light: documentColours.white },
  });
  const qrX = documentPage.margin + contentWidth() - QR_CODE_SIZE;
  doc.image(qrBuffer, qrX, headingY, { width: QR_CODE_SIZE, height: QR_CODE_SIZE });
  drawQrCaption(doc, QR_CAPTION, qrX, headingY + QR_CODE_SIZE + QR_CAPTION_GAP, QR_CODE_SIZE);

  // What the two rules are for: the rule the sale is signed under, set in the notes' own face
  // and muted ink, and leaned over — the document ships no italic cut, so the line takes the
  // oblique `PDFKit` draws a synthetic italic with.
  doc
    .font(documentFonts.body)
    .fontSize(documentSizes.footerNote)
    .fillColor(documentColours.textMuted)
    .text(SIGNATURE_NOTE, documentPage.margin, noteY, {
      width: contentWidth(),
      lineBreak: true,
      oblique: true,
    });

  return finishDocument(doc, { header: sheet.header, footerNote: FOOTER_NOTE });
}
