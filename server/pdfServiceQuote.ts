/**
 * The Service Quote's document: the same Customer Quote / Invoice a customer already knows,
 * laid out for work rather than for goods.
 *
 * It opens and closes on the shared sheet in `pdfQuote.ts` — the lockup with the Quote Number
 * in its identifier slot, the metadata card, the totals bar, the payment note, the signatures
 * and the warranty note — and differs in the one thing a Service Quote is: its table. Six
 * columns answer a Service Line — its Type prints under its name in the Service column, set in
 * the same face, size and ink a Product Quote sets a Product's Material Type under its name —
 * the amount stands with the range it was picked for beneath it, and the goods the job uses are
 * drawn as a block under the Service instead of as columns of their own, a level smaller for
 * each level down (ADR-0021, ADR-0023).
 *
 * Nothing here carries a colour, a family or a size of its own: what a row wears comes from
 * `shared/documentStyle.ts` by role, and the sizes the goods step down by with them.
 */

import { formatCAD } from '../shared/format.ts';
import { footerQuantityLines } from '../shared/quoteFooter.ts';
import { seniorDiscountLines, type GrandTotalLine } from '../shared/seniorDiscount.ts';
import { formatMaterialSizeLine } from '../shared/size.ts';
import { serviceLinePriceText, serviceTypeLabel, type ServiceType } from '../shared/service.ts';
import { serviceLineCountText } from '../shared/serviceLine.ts';
import { formatQuantityTotals, type QuoteLineUnit } from '../shared/unit.ts';
import {
  cellPadX,
  documentColours,
  documentContentTop,
  documentContinuationTop,
  documentFonts,
  documentInsets,
  documentMoney,
  documentNestedLevels,
  documentSizes,
  documentTable,
  nestedRowHeight,
  nestedLevelSize,
  rowHeightFor,
} from '../shared/documentStyle.ts';
import {
  IN_TOTAL_ABSENT,
  NO_COLOR,
  centredTileColumn,
  drawCellText,
  drawInlineRuns,
  drawNestedBlock,
  drawRowBand,
  drawSwatch,
  drawTableHead,
  drawThumbnail,
  loadImageBuffer,
  measureCellHeight,
  moneyColumnRightEdge,
  rowFitsOnPage,
  blockRoom,
  sliceBlock,
  totalsBarHeight,
  widestFigureWidth,
  wrapTextToWidth,
  type DocumentCell,
  type DocumentColumnSpec,
  type DocumentTotalsBar,
  type TotalsBarLine,
} from './pdfDocument.ts';
import {
  THUMBNAIL_PAD,
  closeQuoteSheet,
  fitColumnsSharingRoom,
  openQuoteSheet,
  type QuoteDocumentHeader,
} from './pdfQuote.ts';

/** The inset a cell's own text keeps inside its column, both sides. */
const PAD_X = cellPadX();
/** A currency symbol keeps the same hair off its digits as everywhere else in the document. */
const MONEY_SYMBOL_GAP = documentMoney.symbolGap;
/**
 * A row's default height: the floor the tile sets — a row is never shorter than the Photo it
 * draws, so no Service's Photo is cut by its band — grown by two thirds. The grown floor is
 * the height a row stands at unless its own content asks for more: a price stack or a wrapped
 * note taller than the floor still grows the row past it.
 */
const MIN_SERVICE_ROW_H = Math.round(
  ((documentTable.thumbnail.height + documentInsets.cellDense * 2) * 5) / 3
);
/** A row's note keeps its own air above and below the words it wraps. */
const NOTE_ROW_PADDING = 10;

/**
 * The room the retired Type column held in the fitted table, in points: measured where it last
 * printed, at the page this document is set on. The column is gone — the Type now prints under
 * the Service's name — and its room is shared out rather than left to the proportional fill, by
 * the same rule the Product Quote shares its retired Additional Costs column: two thirds to
 * Notes, the last third divided between the columns that remain.
 */
const RETIRED_TYPE_W = 60;
/** The Notes column's place in the fitted table, and the one column the room above widens. */
const NOTES_COLUMN = 4;

/**
 * One row of a Service Quote's document: a Service Line, or a good the work uses drawn beneath
 * it. The fields are the archive's own — a row is written once and printed from what it kept —
 * and `depth` says which of the three levels it stands at.
 */
export interface ExportServiceQuoteItem {
  /** The name the row is read by: the Service's, or the good's. */
  product_name: string;
  /**
   * The Photo the Service is recognized by, drawn beside its name where a Product's is. A good
   * beneath a Service keeps the path the archive holds but prints no tile: the goods read as a
   * block of words and figures under the work, not as rows of the table.
   */
  product_image_path: string | null;
  /** What the amount already contains, on the Service Line that states it. */
  service_type: ServiceType | null;
  /** The measure the row is counted in: the Service's, or the good's own. */
  unit: QuoteLineUnit;
  /** The amount the Service Line bills per unit; no nested row holds one. */
  service_price_cents: number | null;
  /**
   * The range the picked Charge covers, as the catalog wrote it — `3 – 4 wh`. It prints under
   * the amount at a smaller size, and an Each-priced Service has none.
   */
  service_range: string | null;
  quantity: number | null;
  note: string | null;
  line_total_cents: number;
  /** How deep the row stands: the Service Line 0, a Product beneath it 1, a Component 2. */
  depth: number;
  /** 1 when the row counted toward the Grand Total, 0 when it came inside the amount above it. */
  in_total?: number | null;
  /** A nested good's Material Type and Size, printed beside or under its name. */
  material_type?: string | null;
  width_in?: number | null;
  gauge?: string | null;
  length_ft?: number | null;
  color_name?: string | null;
  color_hex?: string | null;
}

export interface ExportServiceQuotePayload extends QuoteDocumentHeader {
  items: ExportServiceQuoteItem[];
}

export async function buildServiceQuotePdf(quote: ExportServiceQuotePayload): Promise<Buffer> {
  const { sheet, y: tableTop } = openQuoteSheet(quote);
  const { doc, contentBottom } = sheet;
  let y = tableTop;

  const headerFont = documentFonts.bodySemibold;
  const headerSize = documentSizes.tableHeadLabel;
  const money: Omit<DocumentCell, 'text'> = { font: documentFonts.mono, size: documentSizes.money };

  /** Whether the row stands below the first level: a good, drawn in the block, not a column. */
  const isNested = (item: ExportServiceQuoteItem): boolean => item.depth > 0;
  /** Whether a row's cost came inside the amount above it, so it prints no figure. */
  const isCarried = (item: ExportServiceQuoteItem): boolean => item.in_total === 0;

  // A Service is numbered 1, 2, 3 … A good beneath one carries no number: it prints in the
  // block under the Service it belongs to, so it can never read as a Line of its own.
  const rowNumbers: Array<string | null> = [];
  let serviceNumber = 0;
  for (const item of quote.items) {
    if (isNested(item)) {
      rowNumbers.push(null);
    } else {
      serviceNumber += 1;
      rowNumbers.push(String(serviceNumber));
    }
  }

  // A quote that records no quantity and no note bills nothing: nothing on its Lines was
  // priced, so its Quantity, Notes and Total Price columns print empty and the bar keeps its
  // labels without their amounts — but the range it was quoted for still stands in the Price
  // column, since that is where a Service's money lives (GLOSSARY: Without Quantity and Notes).
  const blankColumns = quote.without_quantity_and_notes === true;

  const seniorDiscountPct =
    typeof quote.senior_discount_pct === 'number' ? quote.senior_discount_pct : null;
  const grandTotalLines: GrandTotalLine[] = seniorDiscountLines(quote.total_cents, seniorDiscountPct);
  const barLines: TotalsBarLine[] = blankColumns
    ? grandTotalLines.map((line) => ({ label: line.label, amountCents: null }))
    : grandTotalLines;

  /** What a row adds to the Grand Total: its own figure, or nothing when it is carried. */
  const chargedCents = (item: ExportServiceQuoteItem): number =>
    isCarried(item) ? 0 : item.line_total_cents;

  /**
   * A Service Line's Price as the document states it: the amount the seller picked, written in
   * the measure the Service charges by — the same words the screen shows — with the range that
   * amount was picked for beneath it, one step smaller. A quote that states no figure keeps the
   * range and prints no amount: the range says what was quoted for, and nothing costs anything.
   */
  const priceText = (item: ExportServiceQuoteItem): string => {
    const cents = item.service_price_cents;
    if (blankColumns || cents === null || cents === undefined) return '';
    return serviceLinePriceText(cents, item.unit);
  };
  const rangeText = (item: ExportServiceQuoteItem): string => item.service_range?.trim() ?? '';

  /**
   * A Service Line's quantity in its own measure — a count of work, or the crew that took the job
   * drawn `×2` — or nothing on a quote that records none.
   */
  const quantityText = (item: ExportServiceQuoteItem): string =>
    blankColumns ? '' : serviceLineCountText(item.quantity, item.unit);

  /**
   * The lines a Service Line's Service cell sets beside its Photo: the name, and beneath it the
   * Type — in the same face, one step smaller, and in the same brand blue a Product Quote sets
   * a Product's Material Type under its name, so the two documents read alike. A Service that
   * states no Type prints no line under its name, as a Product with no Material Type prints
   * none. The same lines fit the column, measure the cell's block and reach the page, so the
   * three cannot disagree about how wide a cell's text is.
   */
  const serviceLines = (item: ExportServiceQuoteItem): DocumentCell[] => [
    { text: item.product_name, font: documentFonts.bodyBold, size: documentSizes.quoteLineName },
    ...(item.service_type
      ? [
          {
            text: serviceTypeLabel(item.service_type),
            font: documentFonts.body,
            size: documentSizes.quoteLineDetail,
          },
        ]
      : []),
  ];

  // Only a Service Line holds a column: the goods beneath one are drawn in a block, so they
  // neither fill a cell nor widen a column of this table.
  const serviceRows = quote.items.filter((item) => !isNested(item));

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
      label: 'Service',
      align: 'center',
      minW: 132,
      padX: THUMBNAIL_PAD,
      headerFont,
      headerSize,
      // The name, and the Type under it — the very lines the cell draws, fitted together.
      cells: serviceRows.flatMap((item) => serviceLines(item)),
    },
    {
      // The amount and, under it, the range it was picked for. The column is fitted to both.
      label: 'Price',
      align: 'center',
      minW: 64,
      padX: PAD_X,
      headerFont,
      headerSize,
      cells: serviceRows.flatMap((item) => [
        ...(priceText(item)
          ? [{ text: priceText(item), font: documentFonts.mono, size: documentSizes.money }]
          : []),
        ...(rangeText(item)
          ? [{ text: rangeText(item), font: documentFonts.body, size: documentSizes.quoteLineDetail }]
          : []),
      ]),
    },
    {
      label: 'Quantity',
      align: 'center',
      minW: 52,
      padX: PAD_X,
      headerFont,
      headerSize,
      cells: serviceRows.map((item) => ({ ...money, text: quantityText(item) })),
    },
    {
      label: 'Notes',
      align: 'center',
      minW: 40,
      padX: PAD_X,
      headerFont,
      headerSize,
      // Measure a capped prefix so a long note cannot widen the column; the row grows instead.
      cells: serviceRows.map((item) => ({
        text: blankColumns ? '' : (item.note?.trim() ?? '').slice(0, 24),
        font: documentFonts.body,
        size: documentSizes.quoteLineNote,
      })),
    },
    {
      label: 'Total\nPrice',
      align: 'center',
      minW: 61,
      padX: PAD_X + MONEY_SYMBOL_GAP,
      headerFont,
      headerSize,
      cells: serviceRows.flatMap((item) =>
        blankColumns ? [] : [{ ...money, text: formatCAD(chargedCents(item)) }]
      ),
    },
  ];

  // The Type column is gone; the room it held widens Notes and, a third of it, the columns
  // that remain — the same sharing the Product Quote gives its retired Additional Costs column.
  const cols = fitColumnsSharingRoom(doc, specs, RETIRED_TYPE_W, NOTES_COLUMN);
  const totalCol = cols[cols.length - 1];

  // Every figure that prints in the Total Price column — a Line's own, a good's beneath it, and
  // the bar's totals under the table — each measured at the size it prints at, so the column is
  // fitted to the widest and every figure ends on one right edge. A quote that records no
  // figure prints none of them, and its bar ends on the column's own opening edge instead.
  const figures = blankColumns
    ? []
    : [
        ...quote.items.flatMap((item) =>
          isCarried(item)
            ? []
            : [
                {
                  cents: chargedCents(item),
                  size: isNested(item)
                    ? nestedLevelSize(documentSizes.money, item.depth)
                    : documentSizes.money,
                },
              ]
        ),
        ...grandTotalLines.map((line) => ({ cents: line.amountCents, size: documentSizes.money })),
      ];
  const totalFigureRight = moneyColumnRightEdge(
    totalCol,
    widestFigureWidth(doc, figures),
    PAD_X + MONEY_SYMBOL_GAP
  );
  const totalsRight = blankColumns ? totalCol.x : totalFigureRight;

  const drawHead = (topY: number) => drawTableHead(doc, topY, cols, documentInsets.cellDense);
  y = drawHead(y);

  // The Service Photos are loaded together, as the Product rows' thumbnails are.
  const imageBuffers = await Promise.all(
    quote.items.map((item) => loadImageBuffer(item.product_image_path))
  );
  const thumbnail = documentTable.thumbnail;
  // The Service column sets one tile edge for every row, as the Product column does.
  const serviceCell = centredTileColumn(
    doc,
    cols[1],
    documentInsets.cellDense,
    thumbnail,
    quote.items.flatMap((item) => (isNested(item) ? [] : [serviceLines(item)]))
  );

  /**
   * An amount — or the word that stands in for one — ending on the column's one right edge, so
   * the column keeps one edge whether a row prints a figure or says it came inside the amount
   * above it. Each row prints at its own level's size, which is why the size is the caller's.
   */
  const drawAmount = (
    text: string,
    top: number,
    height: number,
    ink: string,
    size: number
  ): void => {
    doc.font(documentFonts.mono).fontSize(size).fillColor(ink);
    const width = doc.widthOfString(text);
    drawCellText(doc, text, totalFigureRight - width, top, height, {
      width: width + 0.6,
      align: 'left',
      height: height - documentInsets.cellText,
    });
  };

  /**
   * The band a good's name is set in: past the Service column's inset, one step further in at
   * each level, and ending where the good's own Color begins, less the gap it keeps off it. The
   * name stops before the Color starts, so a long one wraps onto its own rows instead of printing
   * over the colour the good was sold in — and a deeper row, which sets its spec beside the name
   * on one line, keeps the room up to where the Color begins instead of losing it.
   */
  const nestedNameBand = (level: number): { x: number; width: number } => {
    const x = cols[1].x + documentInsets.cellDense + documentNestedLevels.indent * level;
    const colourX = cols[2].x + documentInsets.cellDense + documentNestedLevels.indent * level;
    return { x, width: colourX - documentNestedLevels.gap - x };
  };

  /**
   * A good's row, measured once: the height it takes, and the two stacks the first level prints
   * inside it, so the height the block is cut by and the words drawn in it come from one
   * measurement and cannot disagree.
   */
  interface MeasuredNestedRow {
    height: number;
    /** The name's own height, in the face and size the row sets it in. */
    nameH: number;
    /** The spec's, when the row has one to print beneath the name. */
    specH: number;
  }

  /**
   * The height a good's row takes, measured from what it prints: a name that wraps to three
   * lines takes the three, and the spec beneath it stays inside the same band. It is never
   * below the height its level asks for — so a short-named good keeps exactly the row it has
   * always had.
   *
   * A row is capped to the room a page has *inside a block segment* — the page's own room less
   * the `padY` the segment opens and closes with — so the row of any content still fits the page
   * it continues on, inside its own tint. Past that it is ellipsised, like every other row that
   * cannot fit. A part below the first level prints its name and spec on one line, ellipsised
   * inside the band, so its row keeps its level's height however long the name is.
   */
  const measureNestedRow = (item: ExportServiceQuoteItem): MeasuredNestedRow => {
    const level = item.depth;
    if (level !== 1) return { height: nestedRowHeight(level, 1), nameH: 0, specH: 0 };

    const band = nestedNameBand(level);
    const padY = documentNestedLevels.padY;
    const spec = formatMaterialSizeLine(item.material_type, item);
    doc
      .font(documentFonts.bodySemibold)
      .fontSize(nestedLevelSize(documentSizes.quoteLineName, level));
    const nameH = measureCellHeight(doc, item.product_name, { width: band.width });
    doc.font(documentFonts.body).fontSize(nestedLevelSize(documentSizes.quoteLineDetail, level));
    const specH = spec ? measureCellHeight(doc, spec, { width: band.width }) : 0;
    const stackH = nameH + (spec ? 2 + specH : 0);
    return {
      height: rowHeightFor(
        Math.ceil(padY * 2 + stackH),
        nestedRowHeight(level, spec ? 2 : 1),
        contentBottom - padY * 2
      ),
      nameH,
      specH,
    };
  };

  /**
   * One good in the block under a Service: its name with its Material Type and Size — under it
   * at the first level, beside it at the second — then its Color, its quantity and its amount.
   * Every level is indented past the one above and set a step smaller: nothing else carries the
   * hierarchy, since no level below the first has a column of its own.
   */
  const drawNestedRow = (index: number, top: number, measured: MeasuredNestedRow): void => {
    const item = quote.items[index];
    const level = item.depth;
    const { height, nameH, specH } = measured;
    const nameSize = nestedLevelSize(documentSizes.quoteLineName, level);
    const detailSize = nestedLevelSize(documentSizes.quoteLineDetail, level);
    const figureSize = nestedLevelSize(documentSizes.money, level);
    const indent = documentNestedLevels.indent * level;
    const { x: nameX, width: nameW } = nestedNameBand(level);
    const spec = formatMaterialSizeLine(item.material_type, item);

    if (level === 1) {
      // The name over the spec: the good is named first and described beneath, as a Product is.
      const stackH = nameH + (spec ? 2 + specH : 0);
      let cursorY = top + Math.max(documentNestedLevels.padY, (height - stackH) / 2);

      doc
        .font(documentFonts.bodySemibold)
        .fontSize(nameSize)
        .fillColor(documentColours.textDark);
      doc.text(item.product_name, nameX, cursorY, { width: nameW, height: nameH + 2, ellipsis: true });
      cursorY += nameH + 2;
      if (spec) {
        doc.font(documentFonts.body).fontSize(detailSize).fillColor(documentColours.brandBlue);
        doc.text(spec, nameX, cursorY, { width: nameW, height: specH + 2, ellipsis: true });
      }
    } else {
      // The name and its spec on one line, the name taking it alone when the spec would be cut
      // too short to say anything.
      doc.font(documentFonts.bodySemibold).fontSize(nameSize);
      const specFits =
        spec !== null &&
        nameW - doc.widthOfString(item.product_name) - documentNestedLevels.gap >=
          documentNestedLevels.specMinWidth;
      drawInlineRuns(
        doc,
        [
          {
            text: item.product_name,
            font: documentFonts.bodySemibold,
            size: nameSize,
            ink: documentColours.textDark,
          },
          ...(specFits
            ? [
                {
                  text: spec,
                  font: documentFonts.body,
                  size: detailSize,
                  ink: documentColours.brandBlue,
                },
              ]
            : []),
        ],
        nameX,
        top,
        height,
        nameW,
        documentNestedLevels.gap
      );
    }

    // The Color, where the table's next column begins: a square of the colour with its name
    // beside it, under no caption of its own and given the room a name needs to stay on one
    // line — the colour answers to no column, so it keeps the room up to the Quantity column.
    const swatchSize = nestedLevelSize(documentNestedLevels.swatchSize, level);
    const colourX = cols[2].x + documentInsets.cellDense + indent;
    const colourRight = cols[3].x - documentInsets.cellDense;
    if (item.color_hex) {
      drawSwatch(doc, colourX, top + (height - swatchSize) / 2, item.color_hex, {
        width: swatchSize,
        height: swatchSize,
      });
    }
    const colourNameX = item.color_hex ? colourX + swatchSize + documentNestedLevels.gap : colourX;
    doc
      .font(documentFonts.body)
      .fontSize(detailSize)
      .fillColor(documentColours.textDark);
    drawCellText(doc, item.color_name?.trim() || NO_COLOR, colourNameX, top, height, {
      width: colourRight - colourNameX,
      height: height - documentInsets.cellText,
      align: 'left',
      ellipsis: true,
    });

    if (blankColumns) return;

    // The quantity under the head it answers to, and the amount on the column's one right edge:
    // green inside the price, grey outside it, or the word that says it came inside.
    doc.font(documentFonts.mono).fontSize(figureSize).fillColor(documentColours.textDark);
    drawCellText(doc, serviceLineCountText(item.quantity, item.unit), cols[3].x + documentInsets.cellDense, top, height, {
      width: cols[3].w - PAD_X,
      align: 'center',
      height: height - documentInsets.cellText,
      ellipsis: true,
    });

    if (isCarried(item)) {
      // The good came inside the amount above it: the cell says so instead of pricing it twice.
      drawAmount(IN_TOTAL_ABSENT, top, height, documentColours.textMuted, figureSize);
    } else {
      drawAmount(
        formatCAD(item.line_total_cents),
        top,
        height,
        documentColours.brandGreen,
        figureSize
      );
    }
  };

  for (let i = 0; i < quote.items.length; i++) {
    const item = quote.items[i];
    // A good is drawn in the block under the Service it belongs to, never as a row.
    if (isNested(item)) continue;

    /** The goods this Service carries, in the order the quote lists them. */
    const nestedIndexes: number[] = [];
    for (let j = i + 1; j < quote.items.length && isNested(quote.items[j]); j++) {
      nestedIndexes.push(j);
    }
    // Each good measured once, so the block's shape and the rows drawn in it cannot disagree.
    const nestedRows = nestedIndexes.map((index) => measureNestedRow(quote.items[index]));
    const nestedHeights = nestedRows.map((row) => row.height);
    const nestedPadY = documentNestedLevels.padY;

    // The row is as tall as the taller of its two stacks — the Photo and name, the amount and
    // its range — and as tall as its note wraps to, never shorter than the tile it draws.
    const priceLines: DocumentCell[] = [
      ...(priceText(item)
        ? [{ text: priceText(item), font: documentFonts.mono, size: documentSizes.money }]
        : []),
      ...(rangeText(item)
        ? [{ text: rangeText(item), font: documentFonts.body, size: documentSizes.quoteLineDetail }]
        : []),
    ];
    const priceStackH = priceLines.reduce((sum, line) => {
      doc.font(line.font).fontSize(line.size);
      return sum + measureCellHeight(doc, line.text, { width: cols[2].w - PAD_X });
    }, 0);

    const noteText = blankColumns ? '' : (item.note?.trim() ?? '');
    const noteW = cols[4].w - PAD_X;
    doc.font(documentFonts.body).fontSize(documentSizes.quoteLineNote);
    const wrappedNote = noteText ? wrapTextToWidth(doc, noteText, noteW) : '';
    const noteH = wrappedNote ? measureCellHeight(doc, wrappedNote, { width: noteW }) : 0;

    const rowH = Math.min(
      contentBottom - documentContinuationTop,
      Math.max(MIN_SERVICE_ROW_H, priceStackH + NOTE_ROW_PADDING, Math.ceil(noteH) + NOTE_ROW_PADDING)
    );

    // The last Service carries the bar below it, and every Service carries the block of its
    // goods: a block that fits a page is one piece — the Service moves rather than the block
    // splitting so the bar can close beside its last line. A block taller than a page breaks in
    // whole lines, and the bar's room on the page it ends on is `sliceBlock`'s to place.
    const isLastLine = quote.items.slice(i + 1).every(isNested);
    const barHeight = totalsBarHeight({ summary: '', lines: barLines });
    const blockReserved = blockRoom(
      rowH,
      nestedHeights,
      y + rowH,
      contentBottom,
      nestedPadY,
      isLastLine ? barHeight : 0
    );
    if (!rowFitsOnPage(y, rowH + blockReserved, contentBottom)) {
      doc.addPage();
      y = drawHead(documentContentTop);
    }

    // The number, in the monospaced face a reader compares digit by digit.
    doc.font(documentFonts.mono).fontSize(documentSizes.money).fillColor(documentColours.textMuted);
    drawCellText(doc, rowNumbers[i] ?? '', cols[0].x + documentInsets.cellDense, y, rowH, {
      width: cols[0].w - PAD_X,
      align: 'center',
      height: rowH - 6,
      ellipsis: true,
    });

    // The Service: its Photo on the column's one tile edge, and beside it the name with its Type
    // beneath — the same stack a Product Quote sets in its Product column. The name prints in the
    // bold face at the Line's own size; the Type one step smaller, in the brand blue, exactly as
    // a Product's Material Type prints under its name. A Service that states no Type prints the
    // name alone, centred in the band as it always was.
    drawThumbnail(doc, serviceCell.tileX, y + (rowH - thumbnail.height) / 2, imageBuffers[i]);
    const typeLine = item.service_type ? serviceTypeLabel(item.service_type) : null;
    doc.font(documentFonts.bodyBold).fontSize(documentSizes.quoteLineName);
    const nameH = Math.min(measureCellHeight(doc, item.product_name, { width: serviceCell.textW }), 19);
    doc.font(documentFonts.body).fontSize(documentSizes.quoteLineDetail);
    const typeH = typeLine ? measureCellHeight(doc, typeLine, { width: serviceCell.textW }) : 0;
    const serviceStackH = nameH + (typeLine ? 3 + typeH : 0);
    let serviceCursorY = y + Math.max(3, (rowH - serviceStackH) / 2);

    doc
      .font(documentFonts.bodyBold)
      .fontSize(documentSizes.quoteLineName)
      .fillColor(documentColours.textDark);
    doc.text(item.product_name, serviceCell.textX, serviceCursorY, {
      width: serviceCell.textW,
      align: 'center',
      height: nameH + 2,
      ellipsis: true,
    });
    serviceCursorY += nameH + 3;
    if (typeLine) {
      doc
        .font(documentFonts.body)
        .fontSize(documentSizes.quoteLineDetail)
        .fillColor(documentColours.brandBlue);
      doc.text(typeLine, serviceCell.textX, serviceCursorY, {
        width: serviceCell.textW,
        align: 'center',
        height: typeH + 2,
        ellipsis: true,
      });
    }

    // The Price: the amount, with the range it was picked for beneath it a step smaller.
    let priceCursorY = y + Math.max(documentNestedLevels.padY, (rowH - priceStackH) / 2);
    for (const line of priceLines) {
      doc.font(line.font).fontSize(line.size).fillColor(
        line.font === documentFonts.mono ? documentColours.textDark : documentColours.textMuted
      );
      const lineH = measureCellHeight(doc, line.text, { width: cols[2].w - PAD_X });
      doc.text(line.text, cols[2].x + documentInsets.cellDense, priceCursorY, {
        width: cols[2].w - PAD_X,
        align: 'center',
        height: lineH + 2,
        ellipsis: true,
      });
      priceCursorY += lineH + 1;
    }

    // The quantity, in the measure its Service charges by — left empty on a quote that records
    // none.
    if (!blankColumns) {
      doc.font(documentFonts.mono).fontSize(documentSizes.money).fillColor(documentColours.textDark);
      drawCellText(doc, quantityText(item), cols[3].x + documentInsets.cellDense, y, rowH, {
        width: cols[3].w - PAD_X,
        align: 'center',
        height: rowH - 6,
        ellipsis: true,
      });
    }

    // The note, hard-wrapped to the column's inner width; the row grew above to hold it.
    if (wrappedNote) {
      doc.font(documentFonts.body).fontSize(documentSizes.quoteLineNote).fillColor(documentColours.textMuted);
      drawCellText(doc, wrappedNote, cols[4].x + documentInsets.cellDense, y, rowH, {
        width: noteW,
        height: rowH - 8,
        align: 'center',
        ellipsis: true,
      });
    }

    // The amount, in the brand green: what the Line adds to the Grand Total.
    if (!blankColumns) {
      drawAmount(
        formatCAD(chargedCents(item)),
        y,
        rowH,
        documentColours.brandGreen,
        documentSizes.money
      );
    }

    drawRowBand(doc, y, rowH, cols);
    y += rowH;

    // The goods this Service carries, under its row: whole goods per page, each segment closing
    // as one block — its tint and its accent close and reopen, so the goods read as continuing
    // beneath the Service above them, a level smaller at each step. Each page the block reaches
    // is opened as it is drawn, so the row above is already on the page it breaks from.
    if (nestedRows.length > 0) {
      const segments = sliceBlock(
        nestedHeights,
        y,
        documentContinuationTop,
        contentBottom,
        nestedPadY,
        isLastLine ? barHeight : 0
      );
      for (const segment of segments) {
        if (segment.opensPage) {
          doc.addPage();
          y = drawHead(documentContentTop);
        }
        drawNestedBlock(doc, y, segment.height);
        let nestedTop = y + nestedPadY;
        for (let k = 0; k < segment.count; k++) {
          const row = segment.first + k;
          drawNestedRow(nestedIndexes[row], nestedTop, nestedRows[row]);
          nestedTop += nestedRows[row].height;
        }
        // The block ends at the bottom of its last segment, wherever that segment landed.
        y += segment.height;
      }
    }
  }

  // The bar closes the table: it counts the Services, and the measures every row was billed in —
  // never added across those measures, and read from the same rule the screen's footer reads.
  const unitTotalsText = blankColumns ? '' : formatQuantityTotals(footerQuantityLines(quote.items));
  const bar: DocumentTotalsBar = {
    summary: [`${serviceNumber} item(s)`, unitTotalsText].filter(Boolean).join('  ·  '),
    lines: barLines,
  };
  return closeQuoteSheet(sheet, bar, { top: y, amountRight: totalsRight });
}
