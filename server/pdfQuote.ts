/**
 * The Customer Quote / Invoice: the document a customer keeps, the same one for a draft
 * export and an issued quote. It is drawn entirely from `shared/documentStyle.ts` through
 * the shared primitives in `pdfDocument.ts` — the lockup with the Quote Number in the
 * header's identifier slot, the square metadata card with eyebrow labels, the shared table
 * treatment at the quote's own tighter inset, and the one totals bar that `pdfDocument.ts`
 * draws for every document with a total.
 *
 * Everything the document says is what it has always said: the same columns, the same Line
 * detail sizes, the same notes, the same Down Payment geometry, the same signature block in
 * the same place. What it wears comes from the tokens.
 */

import { formatCAD } from '../shared/format.ts';
import { formatDownPaymentPct } from '../shared/downPayment.ts';
import { type GrandTotalLine, seniorDiscountLines } from '../shared/seniorDiscount.ts';
import { normalizeHexDisplay } from '../shared/hex.ts';
import { formatMaterialSizeLine } from '../shared/size.ts';
import {
  contentWidth,
  documentColours,
  documentFonts,
  documentInsets,
  documentPage,
  documentRules,
  documentSizes,
  documentTable,
  documentTracking,
} from '../shared/documentStyle.ts';
import {
  createDocument,
  drawCellText,
  drawDocumentHeader,
  drawRowBand,
  drawTableHead,
  drawThumbnail,
  drawTotalsBar,
  finishDocument,
  fitColumns,
  loadImageBuffer,
  measureCellHeight,
  rowFitsOnPage,
  wrapTextToWidth,
  type DocumentColumn,
  type DocumentColumnSpec,
  type DocumentTotalsBar,
} from './pdfDocument.ts';

const HEADER_TITLE = 'Customer Quote / Invoice';

/** The resolution the thumbnail is rasterized at; the size it prints comes from the tokens. */
const THUMBNAIL_RASTER_PX = 64;

/** The quote's tighter cell inset, reserved on both sides of every column. */
const PAD_X = documentInsets.cellDense * 2;
/** The Product column reserves its thumbnail, the gap after it, and both insets. */
const THUMBNAIL_PAD = documentInsets.cellDense + documentTable.thumbnail.width + documentTable.thumbnail.gap;
/** The Color column reserves its swatch, the gap after it, and both insets. */
const SWATCH_PAD = documentInsets.cellDense + documentTable.swatch.width + documentTable.swatch.gap;

/** The metadata card's height and the gap between the card and the table. */
const METADATA_H = 50;
const METADATA_GAP = 14;
/** The card's labels and values sit at these offsets from the card's top. */
const METADATA_LABEL_OFFSET = 10;
const METADATA_VALUE_OFFSET = 25;

/** A row is never shorter than this, and grows by the height of its wrapped note. */
const MIN_ROW_H = 56;
const NOTE_ROW_PADDING = 10;

/** The gap between the totals bar and the signature block beneath it. */
const SIGNATURE_GAP = 51;
/** The signature block's height above its labels. */
const SIGNATURE_H = 50;

export interface ExportQuotePayload {
  quote_number: string;
  quote_date: string;
  customer_name: string | null;
  seller_name?: string | null;
  /** Down Payment share of the Grand Total; absent when none was agreed. */
  down_payment_pct?: number | null;
  /** Senior Discount taken off the Grand Total; absent when none was agreed. */
  senior_discount_pct?: number | null;
  total_cents: number;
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
    linear_feet: number;
    additional_costs_cents: number;
    additional_costs_description?: string | null;
    note?: string | null;
    line_total_cents: number;
  }>;
}

/** One cell's text, and the family and size that measure and draw it. */
interface Cell {
  text: string;
  font: string;
  size: number;
}

/**
 * The quote's metadata card, in the geometry it has always had: four columns, or five with a
 * Down Payment right of SELLER, which then shifts left to make room. A value is ellipsised
 * within its own column, so the customer and seller never overlap.
 */
function metadataColumns(hasDownPayment: boolean) {
  return hasDownPayment
    ? {
        quoteNumber: { x: 54, w: 104 },
        date: { x: 172, w: 70 },
        customer: { x: 256, w: 104 },
        seller: { x: 374, w: 96 },
        downPayment: { x: 484, w: 74 },
      }
    : {
        quoteNumber: { x: 54, w: 128 },
        date: { x: 192, w: 88 },
        customer: { x: 290, w: 128 },
        seller: { x: 428, w: 130 },
        downPayment: null,
      };
}

export async function buildSingleQuotePdf(quote: ExportQuotePayload): Promise<Buffer> {
  const doc = createDocument();
  let y = await drawDocumentHeader(doc, {
    title: HEADER_TITLE,
    // A quote has a Quote Number, so it takes the header's identifier slot and no generated
    // date is printed.
    identifier: quote.quote_number,
  });

  // ------------------------------------------------------------------
  // The metadata card: square, its labels set as eyebrows, its values in the faces their
  // roles give them — the quote number and the date in the monospaced face, the names in the
  // sans. Its frame is the table's frame: same colour, same weight.
  // ------------------------------------------------------------------
  const downPaymentPct = typeof quote.down_payment_pct === 'number' ? quote.down_payment_pct : null;
  const hasDownPayment = downPaymentPct !== null;
  const meta = metadataColumns(hasDownPayment);

  doc.save();
  doc
    .lineWidth(documentRules.hairline)
    .strokeColor(documentColours.hairline)
    .rect(documentPage.margin, y, contentWidth(), METADATA_H)
    .fillAndStroke(documentColours.neutralFill, documentColours.hairline);
  doc.restore();

  const eyebrow = (text: string, x: number) => {
    doc
      .font(documentFonts.bodySemibold)
      .fontSize(documentSizes.eyebrow)
      .fillColor(documentColours.textMuted)
      .text(text.toUpperCase(), x, y + METADATA_LABEL_OFFSET, {
        characterSpacing: documentTracking.eyebrow,
      });
  };

  eyebrow('ID', meta.quoteNumber.x);
  eyebrow('DATE', meta.date.x);
  eyebrow('CUSTOMER', meta.customer.x);
  eyebrow('SELLER', meta.seller.x);
  if (meta.downPayment) {
    eyebrow('DOWN PAYMENT', meta.downPayment.x);
  }

  // With five columns each value is narrower, so a value stays on its single line
  // (ellipsised) instead of wrapping past the card. The quote number and the date never
  // ellipsize, exactly as they never have; without a Down Payment the boxes are exactly as
  // wide as they have always been.
  const plainBox = (col: { w: number }) =>
    hasDownPayment ? { width: col.w, height: 14 } : { width: col.w };
  const ellipsisBox = (col: { w: number }) =>
    hasDownPayment ? { width: col.w, height: 14, ellipsis: true } : { width: col.w, ellipsis: true };

  doc
    .font(documentFonts.mono)
    .fontSize(documentSizes.metadataIdentifier)
    .fillColor(documentColours.brandBlue)
    .text(quote.quote_number, meta.quoteNumber.x, y + METADATA_VALUE_OFFSET, plainBox(meta.quoteNumber));

  doc
    .font(documentFonts.mono)
    .fontSize(documentSizes.metadataValue)
    .fillColor(documentColours.textDark)
    .text(quote.quote_date, meta.date.x, y + METADATA_VALUE_OFFSET, plainBox(meta.date));

  doc
    .font(documentFonts.bodyBold)
    .fontSize(documentSizes.metadataValue)
    .fillColor(documentColours.textDark)
    .text(quote.customer_name?.trim() || '//', meta.customer.x, y + METADATA_VALUE_OFFSET, ellipsisBox(meta.customer))
    .text(quote.seller_name?.trim() || '//', meta.seller.x, y + METADATA_VALUE_OFFSET, ellipsisBox(meta.seller));

  // The fifth column carries the bare percentage only — no label text, no amount.
  if (meta.downPayment && downPaymentPct !== null) {
    doc
      .font(documentFonts.mono)
      .fontSize(documentSizes.metadataValue)
      .fillColor(documentColours.textDark)
      .text(formatDownPaymentPct(downPaymentPct), meta.downPayment.x, y + METADATA_VALUE_OFFSET, ellipsisBox(meta.downPayment));
  }

  y += METADATA_H + METADATA_GAP;

  // ------------------------------------------------------------------
  // The table: the shared head and hairlines at the quote's own tighter inset. The columns
  // are the ones the quote has always printed.
  // ------------------------------------------------------------------
  const headerFont = documentFonts.bodySemibold;
  const headerSize = documentSizes.tableHeadLabel;

  const money = (): Cell => ({ text: '', font: documentFonts.mono, size: documentSizes.money });

  const specs: DocumentColumnSpec[] = [
    {
      label: '#',
      align: 'left',
      minW: 24,
      padX: PAD_X,
      headerFont,
      headerSize,
      cells: quote.items.map((_, i) => ({ ...money(), text: String(i + 1) })),
    },
    {
      label: 'Product',
      align: 'left',
      minW: 130,
      padX: THUMBNAIL_PAD,
      headerFont,
      headerSize,
      cells: quote.items.flatMap((it) => {
        // The Size prints beside the Material Type in the same line, not on its own.
        const detailLine = formatMaterialSizeLine(it.material_type, it);
        return [
          { text: it.product_name, font: documentFonts.bodyBold, size: documentSizes.quoteLineName },
          ...(detailLine
            ? [{ text: detailLine, font: documentFonts.body, size: documentSizes.quoteLineDetail }]
            : []),
          {
            text: `(${formatCAD(it.product_price_per_lf_cents)}/lf)`,
            font: documentFonts.body,
            size: documentSizes.quoteLineDetail,
          },
        ];
      }),
    },
    {
      label: 'Color',
      align: 'left',
      minW: 60,
      padX: SWATCH_PAD,
      headerFont,
      headerSize,
      cells: quote.items.flatMap((it) => [
        { text: it.color_name, font: documentFonts.body, size: documentSizes.quoteLineName },
        {
          text: `(+${formatCAD(it.color_price_per_lf_cents)})`,
          font: documentFonts.body,
          size: documentSizes.quoteLineDetail,
        },
      ]),
    },
    {
      label: 'Linear\nFeet',
      align: 'right',
      minW: 40,
      padX: PAD_X,
      headerFont,
      headerSize,
      cells: quote.items.map((it) => ({ ...money(), text: String(it.linear_feet) })),
    },
    {
      label: 'Additional\nCosts',
      align: 'right',
      minW: 50,
      padX: PAD_X,
      headerFont,
      headerSize,
      cells: quote.items.flatMap((it) => {
        const desc = it.additional_costs_description?.trim();
        return [
          // Measure only a capped prefix of long descriptions — the full text is wrapped
          // inside the cell at render time and must not inflate the column.
          ...(desc
            ? [{ text: desc.slice(0, 24), font: documentFonts.body, size: documentSizes.quoteLineCostNote }]
            : []),
          { ...money(), text: formatCAD(it.additional_costs_cents ?? 0) },
        ];
      }),
    },
    {
      label: 'Notes',
      align: 'right',
      minW: 40,
      padX: PAD_X,
      headerFont,
      headerSize,
      cells: quote.items.map((it) => ({
        // Measure only a capped prefix of long notes so the column width stays stable; the
        // full text is hard-wrapped inside the cell at render time.
        text: (it.note?.trim() || '').slice(0, 24),
        font: documentFonts.body,
        size: documentSizes.quoteLineNote,
      })),
    },
    {
      label: 'Total\nPrice',
      align: 'right',
      // Floor fits the grand-total amount in the bar, so amounts never wrap to a second line.
      minW: 61,
      padX: PAD_X,
      headerFont,
      headerSize,
      cells: quote.items.map((it) => ({ ...money(), text: formatCAD(it.line_total_cents) })),
    },
  ];

  const cols: DocumentColumn[] = fitColumns(doc, contentWidth(), specs);

  const drawHead = (topY: number) => drawTableHead(doc, topY, cols);
  y = drawHead(y);

  let totalLinearFeet = 0;

  // Pre-load all Line thumbnails in parallel (sharp is async).
  const imageBuffers = await Promise.all(
    quote.items.map((it) => loadImageBuffer(it.product_image_path, THUMBNAIL_RASTER_PX))
  );

  const thumbnail = documentTable.thumbnail;
  const swatch = documentTable.swatch;

  for (let i = 0; i < quote.items.length; i++) {
    const item = quote.items[i];
    totalLinearFeet += item.linear_feet;

    // A row whose note wraps onto more lines grows so the full note fits. The Notes column
    // width is fitted from a capped prefix, so only the row height adapts.
    const noteText = item.note?.trim() ?? '';
    const noteW = cols[5].w - PAD_X;
    doc.font(documentFonts.body).fontSize(documentSizes.quoteLineNote);
    const wrappedNote = noteText ? wrapTextToWidth(doc, noteText, noteW) : '';
    const noteH = wrappedNote ? measureCellHeight(doc, wrappedNote, { width: noteW }) : 0;
    const rowH = Math.max(MIN_ROW_H, Math.ceil(noteH) + NOTE_ROW_PADDING);

    if (!rowFitsOnPage(y, rowH)) {
      doc.addPage();
      y = drawHead(documentPage.margin);
    }

    // Col 0: the Line's number, in the monospaced face a reader compares digit by digit.
    doc.font(documentFonts.mono).fontSize(documentSizes.money).fillColor(documentColours.textMuted);
    drawCellText(doc, String(i + 1), cols[0].x + documentInsets.cellDense, y, rowH, {
      width: cols[0].w - PAD_X,
      height: rowH - 6,
      ellipsis: true,
    });

    // Col 1: Product — the thumbnail, then the name with the Size beside the Material Type
    // and the per-lf price beneath it, all vertically centred.
    drawThumbnail(
      doc,
      cols[1].x + documentInsets.cellDense,
      y + (rowH - thumbnail.height) / 2,
      imageBuffers[i]
    );
    const prodTextX = cols[1].x + THUMBNAIL_PAD;
    const prodTextW = cols[1].w - THUMBNAIL_PAD;
    const detailLine = formatMaterialSizeLine(item.material_type, item);
    const prodPriceText = `(${formatCAD(item.product_price_per_lf_cents)}/lf)`;

    doc.font(documentFonts.bodyBold).fontSize(documentSizes.quoteLineName);
    const prodNameH = Math.min(
      measureCellHeight(doc, item.product_name, { width: prodTextW }),
      19
    );
    doc.font(documentFonts.body).fontSize(documentSizes.quoteLineDetail);
    const detailH = detailLine ? measureCellHeight(doc, detailLine, { width: prodTextW }) : 0;
    const prodPriceH = measureCellHeight(doc, prodPriceText, { width: prodTextW });
    const prodStackH = prodNameH + (detailLine ? 3 + detailH : 0) + 3 + prodPriceH;
    let prodCursorY = y + Math.max(3, (rowH - prodStackH) / 2);

    doc.font(documentFonts.bodyBold).fontSize(documentSizes.quoteLineName).fillColor(documentColours.textDark);
    doc.text(item.product_name, prodTextX, prodCursorY, {
      width: prodTextW,
      height: prodNameH + 2,
      ellipsis: true,
    });
    prodCursorY += prodNameH + 3;
    if (detailLine) {
      doc.font(documentFonts.body).fontSize(documentSizes.quoteLineDetail).fillColor(documentColours.brandBlue);
      doc.text(detailLine, prodTextX, prodCursorY, {
        width: prodTextW,
        height: detailH + 2,
        ellipsis: true,
      });
      prodCursorY += detailH + 3;
    }
    doc.font(documentFonts.body).fontSize(documentSizes.quoteLineDetail).fillColor(documentColours.textMuted);
    doc.text(prodPriceText, prodTextX, prodCursorY, { width: prodTextW });

    // Col 2: Color — the swatch, then the name with its add-on price beneath it.
    doc.save();
    doc.lineWidth(documentRules.swatch).strokeColor(documentColours.swatchEdge);
    doc
      .rect(
        cols[2].x + documentInsets.cellDense,
        y + (rowH - swatch.height) / 2,
        swatch.width,
        swatch.height
      )
      .fillAndStroke(normalizeHexDisplay(item.color_hex), documentColours.swatchEdge);
    doc.restore();

    const colorTextX = cols[2].x + SWATCH_PAD;
    const colorTextW = cols[2].w - SWATCH_PAD;
    doc.font(documentFonts.body).fontSize(documentSizes.quoteLineName);
    const colorNameH = Math.min(
      measureCellHeight(doc, item.color_name, { width: colorTextW }),
      19
    );
    doc.font(documentFonts.body).fontSize(documentSizes.quoteLineDetail);
    const colorPriceText = `(+${formatCAD(item.color_price_per_lf_cents)})`;
    const colorPriceH = measureCellHeight(doc, colorPriceText, { width: colorTextW });
    const colorStackH = colorNameH + 3 + colorPriceH;
    const colorStartY = y + Math.max(3, (rowH - colorStackH) / 2);

    doc.font(documentFonts.body).fontSize(documentSizes.quoteLineName).fillColor(documentColours.textDark);
    doc.text(item.color_name, colorTextX, colorStartY, {
      width: colorTextW,
      height: colorNameH + 2,
      ellipsis: true,
    });
    doc.font(documentFonts.body).fontSize(documentSizes.quoteLineDetail).fillColor(documentColours.textMuted);
    doc.text(colorPriceText, colorTextX, colorStartY + colorNameH + 3, { width: colorTextW });

    // Col 3: Linear Feet.
    doc.font(documentFonts.mono).fontSize(documentSizes.money).fillColor(documentColours.textDark);
    drawCellText(doc, String(item.linear_feet), cols[3].x + documentInsets.cellDense, y, rowH, {
      width: cols[3].w - PAD_X,
      align: 'right',
      height: rowH - 6,
      ellipsis: true,
    });

    // Col 4: Additional Costs — the description above the amount, both right-aligned.
    const addCostsDesc = item.additional_costs_description?.trim();
    const addCostsW = cols[4].w - PAD_X;
    doc.font(documentFonts.mono).fontSize(documentSizes.money).fillColor(documentColours.textDark);
    if (addCostsDesc) {
      doc.font(documentFonts.body).fontSize(documentSizes.quoteLineCostNote);
      const descH = Math.min(measureCellHeight(doc, addCostsDesc, { width: addCostsW }), 18);
      const amtText = formatCAD(item.additional_costs_cents ?? 0);
      const amtH = measureCellHeight(doc, amtText, { width: addCostsW });
      const addStackH = descH + 3 + amtH;
      const addStartY = y + Math.max(3, (rowH - addStackH) / 2);

      doc.font(documentFonts.body).fontSize(documentSizes.quoteLineCostNote).fillColor(documentColours.textMuted);
      doc.text(addCostsDesc, cols[4].x + documentInsets.cellDense, addStartY, {
        width: addCostsW,
        align: 'right',
        height: descH + 2,
        ellipsis: true,
      });
      doc.font(documentFonts.mono).fontSize(documentSizes.money).fillColor(documentColours.textDark);
      doc.text(amtText, cols[4].x + documentInsets.cellDense, addStartY + descH + 3, {
        width: addCostsW,
        align: 'right',
      });
    } else {
      drawCellText(doc, formatCAD(item.additional_costs_cents ?? 0), cols[4].x + documentInsets.cellDense, y, rowH, {
        width: addCostsW,
        align: 'right',
      });
    }

    // Col 5: Notes — the full note, hard-wrapped to the column's inner width and justified.
    // The row height was already grown above to fit it, so no ellipsis is applied.
    if (noteText) {
      doc.font(documentFonts.body).fontSize(documentSizes.quoteLineNote).fillColor(documentColours.textMuted);
      drawCellText(doc, wrappedNote, cols[5].x + documentInsets.cellDense, y, rowH, {
        width: noteW,
        height: rowH - 8,
        align: 'justify',
      });
    }

    // Col 6: the Line total.
    doc.font(documentFonts.mono).fontSize(documentSizes.money).fillColor(documentColours.brandGreen);
    drawCellText(doc, formatCAD(item.line_total_cents), cols[6].x + documentInsets.cellDense, y, rowH, {
      width: cols[6].w - PAD_X,
      align: 'right',
      height: rowH - 6,
      ellipsis: true,
    });

    drawRowBand(doc, y, rowH, cols);
    y += rowH;
  }

  // ------------------------------------------------------------------
  // The totals bar: the one component that draws it, with the Senior Discount's percentage
  // and reduced amount beneath the Grand Total when one was agreed.
  // ------------------------------------------------------------------
  const seniorDiscountPct =
    typeof quote.senior_discount_pct === 'number' ? quote.senior_discount_pct : null;
  const grandTotalLines: GrandTotalLine[] = seniorDiscountLines(quote.total_cents, seniorDiscountPct);
  const bar: DocumentTotalsBar = {
    summary: `${quote.items.length} item(s)  ·  ${totalLinearFeet.toLocaleString('en-CA', {
      maximumFractionDigits: 2,
    })} lf total`,
    lines: grandTotalLines,
  };
  const totals = drawTotalsBar(doc, bar, y, cols[5].x);

  // ------------------------------------------------------------------
  // The signature block: directly below the bar, its two rules and its two columns exactly
  // where they have always been; only its labels take the eyebrow treatment.
  // ------------------------------------------------------------------
  let sigY = totals.bottom + SIGNATURE_GAP;
  if (!rowFitsOnPage(sigY, SIGNATURE_H)) {
    doc.addPage();
    sigY = documentPage.margin;
  }
  const halfW = (contentWidth() / 2 - 16) / 2;
  const sigCols = [
    { x: documentPage.margin, label: 'Customer Signature' },
    { x: documentPage.margin + halfW + 32, label: 'Seller Signature' },
  ];
  doc.save();
  doc.lineWidth(documentRules.signature).strokeColor(documentColours.signatureRule);
  for (const c of sigCols) {
    doc.moveTo(c.x, sigY).lineTo(c.x + halfW, sigY).stroke();
  }
  doc.restore();
  doc
    .font(documentFonts.bodySemibold)
    .fontSize(documentSizes.eyebrow)
    .fillColor(documentColours.textMuted);
  for (const c of sigCols) {
    doc.text(c.label.toUpperCase(), c.x, sigY + 5, {
      width: halfW,
      characterSpacing: documentTracking.eyebrow,
    });
  }

  return finishDocument(doc);
}
