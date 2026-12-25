/**
 * The Service Quote's document: the same Customer Quote / Invoice a customer already knows,
 * laid out for work rather than for goods.
 *
 * It opens and closes on the shared sheet in `pdfQuote.ts` — the lockup with the Quote Number
 * in its identifier slot, the metadata card, the totals bar, the payment note, the signatures
 * and the warranty note — and differs in the one thing a Service Quote is: its table. Five
 * columns answer a Service Line — its Type prints under its name in the Service column, set in
 * the same face, size and ink a Product Quote sets a Product's Material Type under its name —
 * the range the Charge was picked for stands in the Quantity column with the count beneath it
 * where the measure asks for one — a Worker-hour range that runs from zero printing its ceiling
 * spelled out below ten and in digits from ten on, with the measure's full name (`Up to one
 * working hour` for the kept `Up to 1 wh`), the range printing in the document's dark ink, and
 * the crew beneath it reading `×2 workers` in the range's face and size but the muted ink — and no amount beside the range: the billed amount answers to
 * Total Price alone (ADR-0027). Where the Line's count multiplies its amount — a count of work
 * in Each, a crew in Worker-hour — its Price per Unit prints beneath the Type in the Service
 * column, written the way a good prints its own (`($25.00/ea)`, `($340.00/wh)`), in the muted
 * ink a good's price line wears (ADR-0028); a measure-charged Line, whose picked Charge bills
 * whole, prints none. The Notes column closes a third wider than the fit gave it —
 * the room coming out of the other columns, its grown width its new minimum — and the goods
 * the job uses are drawn as a block under the Service
 * instead of as columns of their own, a level smaller for each level down (ADR-0021, ADR-0023),
 * and a Component's row wearing the block's tint 30% lighter, its inks one step lighter, and
 * its segment of the block's left accent lighter than the Product row it belongs to — the same
 * relationship the screen sets with the brand-blue border at a lighter opacity on a Component's
 * row than on a Product's — so the two levels part cleanly inside the one
 * field and down the block's edge. A good's Quantity reads in its own Unit (`12 lf`, `6 pcs`),
 * the way the screen's goods rows read it, not by the Service Line's count rule. A good
 * reads the way a Product Quote reads a Product: its Photo tile, and beside it one above the
 * other — the name with its Color after a middle dot, the Material Type and Size, and the Price
 * per Unit. Every good's Photo stands on the one tile edge the Service's own Photo stands on,
 * whatever its level, and its lines are centred one under another on the axis the Service's text
 * is centred on — shifted only as far as the row's widest line needs to clear its tile, so no
 * line prints over a Photo and nothing is cut that fits. The Service column is fitted to the
 * widest image+text printed in it — a Service's own or a good's beneath it, in the same column —
 * and when that asks for more room than the fit gave, Notes gives at most 35% of the difference
 * and the remainder comes proportionally from the remaining columns above their floors; a good's
 * words never run out of the Service column into the Quantity column. A hairline parting two
 * goods is solid everywhere except where a Product's Components begin beneath it — there the
 * parting is dashed, so the parts read as belonging to the Product above them.
 *
 * Nothing here carries a colour, a family or a size of its own: what a row wears comes from
 * `shared/documentStyle.ts` by role, and the sizes the goods step down by with them.
 */

import { formatCAD } from '../shared/format.ts';
import { footerQuantityLines } from '../shared/quoteFooter.ts';
import { seniorDiscountLines, type GrandTotalLine } from '../shared/seniorDiscount.ts';
import { formatMaterialSizeLine } from '../shared/size.ts';
import { serviceTypeLabel, type ServiceType } from '../shared/service.ts';
import { CREW_MARK, serviceLineCountKind, serviceLineCountText } from '../shared/serviceLine.ts';
import { formatLineQuantity, formatQuantityTotals, NO_QUANTITY, priceWords, type QuoteLineUnit } from '../shared/unit.ts';
import {
  cellPadX,
  documentColours,
  documentComponentBlock,
  documentContentTop,
  documentContinuationTop,
  documentFonts,
  documentInsets,
  documentMoney,
  documentNestedLevels,
  documentPage,
  documentRules,
  documentSizes,
  documentTable,
  nestedRowHeight,
  nestedLevelScale,
  nestedLevelSize,
  nestedLevelInk,
  nestedLevelTint,
  nestedLevelTintLighten,
  nestedLevelAccent,
  rowHeightFor,
} from '../shared/documentStyle.ts';
import {
  IN_TOTAL_ABSENT,
  centredTileColumn,
  columnFloors,
  drawCellText,
  drawNestedBlock,
  drawNestedRowAccent,
  drawNestedRowTint,
  drawRowBand,
  drawTableHead,
  drawThumbnail,
  loadImageBuffer,
  measureCellHeight,
  measureTextWidth,
  moneyColumnRightEdge,
  rowFitsOnPage,
  widenColumnByThird,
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
/** The Notes column's place in the fitted table: the one column the retired room widens, and
 * the one the closing rebalance grows by a third. */
const NOTES_COLUMN = 3;
/** The Service column's place in the fitted table — the one column every row prints in. */
const SERVICE_COLUMN = 1;
/**
 * The most the Notes column gives toward the Service column's growth: 35% of the difference
 * the Service column needs, never below its own floor. The remainder comes proportionally
 * from the remaining columns' room above their floors.
 */
const NOTES_SHARE = 0.35;
/** The whole numbers below ten, spelled the way the document spells them. */
const NUMBER_WORDS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
];

/**
 * One row of a Service Quote's document: a Service Line, or a good the work uses drawn beneath
 * it. The fields are the archive's own — a row is written once and printed from what it kept —
 * and `depth` says which of the three levels it stands at.
 */
export interface ExportServiceQuoteItem {
  /** The name the row is read by: the Service's, or the good's. */
  product_name: string;
  /**
   * The Photo the row is recognized by, drawn beside its name: the Service's on its own row, and
   * a good's on its nested row, where the tile steps down with the level it stands at.
   */
  product_image_path: string | null;
  /** What the amount already contains, on the Service Line that states it. */
  service_type: ServiceType | null;
  /** The measure the row is counted in: the Service's, or the good's own. */
  unit: QuoteLineUnit;
  /**
   * The range the picked Charge covers, as the catalog wrote it — `3 – 4 wh`. It prints in the
   * Quantity column at a smaller size, with no amount beside it (ADR-0027), and an Each-priced
   * Service has none. A Worker-hour range that runs from zero prints reworded — the kept
   * `Up to 1 wh` reads `Up to one working hour` — while every other range prints as kept.
   */
  service_range: string | null;
  /**
   * A Service Line's amount per Unit — an Each Service's own Price, or the picked Charge's
   * amount in Worker-hour — printed under its Type the way a good prints its Price per Unit
   * (`($340.00/wh)`). Carried only on the Service Line; a good leaves it null. A Line whose
   * measure asks for no count (by the foot or the square foot, where the picked Charge is the
   * whole of what it bills) prints no price line, and neither does a quote that records no
   * figure.
   */
  service_price_cents?: number | null;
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
  /**
   * A nested good's Price per Unit, printed under its Material Type and Size the way a Product
   * Quote prints a Line's — `($5.00/lf)`. No Service Line carries one, and a good the archive
   * holds without one prints no price line.
   */
  product_price_per_lf_cents?: number | null;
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
  let goodsNumber = 0;
  for (const item of quote.items) {
    if (isNested(item)) {
      goodsNumber += 1;
      rowNumbers.push(null);
    } else {
      serviceNumber += 1;
      rowNumbers.push(String(serviceNumber));
    }
  }

  // An Empty invoice bills nothing: nothing on its Lines was
  // priced, so its Notes and Total Price columns print empty and the bar keeps its labels
  // without their amounts — but the range it was quoted for still stands in the Quantity
  // column, since that is where a Service's work is measured (GLOSSARY: Empty invoice, ADR-0027).
  const emptyInvoice = quote.empty_invoice === true;

  const seniorDiscountPct =
    typeof quote.senior_discount_pct === 'number' ? quote.senior_discount_pct : null;
  const grandTotalLines: GrandTotalLine[] = seniorDiscountLines(quote.total_cents, seniorDiscountPct);
  const barLines: TotalsBarLine[] = emptyInvoice
    ? grandTotalLines.map((line) => ({ label: line.label, amountCents: null }))
    : grandTotalLines;

  /** What a row adds to the Grand Total: its own figure, or nothing when it is carried. */
  const chargedCents = (item: ExportServiceQuoteItem): number =>
    isCarried(item) ? 0 : item.line_total_cents;

  /**
   * The range the picked Charge covers, as the document prints it. A Worker-hour Charge that
   * runs from zero prints its ceiling spelled out below ten and in digits from ten on, with
   * the measure's full name — `Up to one working hour`, `Up to 12 working hours` — where the
   * archive kept the catalog's symbol (`Up to 1 wh`): the screen and the archive keep the
   * catalog's words, and only the document rewords them. Every other range — a floor–ceiling
   * span, or any other measure — prints the words the archive kept, so an old invoice reads as
   * it was issued.
   */
  const rangeText = (item: ExportServiceQuoteItem): string => {
    const kept = item.service_range?.trim() ?? '';
    if (item.unit !== 'wh') return kept;
    const upTo = /^Up to (\d+(?:\.\d+)?) wh$/.exec(kept);
    if (!upTo) return kept;
    const ceiling = Number(upTo[1]);
    const figure = Number.isInteger(ceiling) && ceiling < 10 ? NUMBER_WORDS[ceiling] : upTo[1];
    return `Up to ${figure} ${ceiling === 1 ? 'working hour' : 'working hours'}`;
  };

  /**
   * A Service Line's count in its own measure — a count of work, or the crew that took the job
   * drawn `×2 workers` — printed under the range in the Quantity column; nothing on a quote
   * that records none, and none by the foot or the square foot, where the picked Charge is the
   * whole of what the row bills (ADR-0022).
   */
  const countText = (item: ExportServiceQuoteItem): string => {
    if (emptyInvoice || item.quantity === null || serviceLineCountKind(item.unit) === 'none') {
      return '';
    }
    if (serviceLineCountKind(item.unit) === 'crew') {
      // The crew is a number of workers, never a number of hours the seller never worked out
      // (ADR-0022), and the document says so in words: `×1 worker`, `×2 workers`.
      return `${CREW_MARK}${item.quantity} ${item.quantity === 1 ? 'worker' : 'workers'}`;
    }
    return serviceLineCountText(item.quantity, item.unit);
  };

  /**
   * The lines a Service Line's Quantity cell sets, in the order they print, each with the ink
   * it prints in: the range the Charge was picked for, in the document's dark ink, and beneath
   * it the count where the measure asks for one — the crew in the range's face and size but
   * the muted ink, an Each count in the monospaced figure face and the dark ink. One source
   * for the column's fitting, the row's measurement and the drawing, so the three cannot
   * disagree about the cell.
   */
  const quantityCellLines = (item: ExportServiceQuoteItem): (DocumentCell & { ink: string })[] => {
    const range = rangeText(item);
    const count = countText(item);
    return [
      ...(range
        ? [
            {
              text: range,
              font: documentFonts.body,
              size: documentSizes.quoteLineDetail,
              ink: documentColours.textDark,
            },
          ]
        : []),
      ...(count
        ? [
            serviceLineCountKind(item.unit) === 'crew'
              ? {
                  text: count,
                  font: documentFonts.body,
                  size: documentSizes.quoteLineDetail,
                  ink: documentColours.textMuted,
                }
              : { ...money, text: count, ink: documentColours.textDark },
          ]
        : []),
    ];
  };

  /**
   * A Service Line's Price per Unit, written the way a good's is — `($25.00/ea)`,
   * `($340.00/wh)` — and printed under its Type only where the row's quantity multiplies the
   * amount: a count of work in Each, a crew in Worker-hour. A Line by the foot or the square
   * foot bills its picked Charge whole, with no count to multiply, so it prints no price line;
   * and an Empty invoice prints none either (ADR-0027). A Line whose amount is $0.00 states no
   * price line too — a zero rate is left off rather than printed. Null where the line is
   * left off rather than stated empty.
   */
  const servicePriceText = (item: ExportServiceQuoteItem): string | null => {
    if (emptyInvoice || serviceLineCountKind(item.unit) === 'none') return null;
    const cents = item.service_price_cents;
    return cents === null || cents === undefined || cents === 0
      ? null
      : `(${formatCAD(cents)}${priceWords(item.unit).suffix})`;
  };

  /**
   * The lines a Service Line's Service cell sets beside its Photo: the name, and beneath it the
   * Type — in the same face, one step smaller, and in the same brand blue a Product Quote sets
   * a Product's Material Type under its name, so the two documents read alike — and beneath
   * that the Price per Unit where the row's count multiplies its amount, in the muted ink a
   * good's price line wears. A Service that states no Type prints no line under its name, as a
   * Product with no Material Type prints none. The same lines fit the column, measure the
   * cell's block and reach the page, so the three cannot disagree about how wide a cell's text
   * is.
   */
  const serviceLines = (item: ExportServiceQuoteItem): DocumentCell[] => {
    const price = servicePriceText(item);
    return [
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
      ...(price
        ? [
            {
              text: price,
              font: documentFonts.body,
              size: documentSizes.quoteLineDetail,
            },
          ]
        : []),
    ];
  };

  /**
   * A nested good's quantity as the document prints it: the count in its own Unit — `12 lf`,
   * `6 pcs` — or the dash where the row has none (a Fixed Price good, no quantity recorded,
   * or a count of zero). This is the same reading the screen's goods rows give (`NestedQuantity`
   * in `ServiceGoodsRows.tsx`, `ArchivedNestedRow` in `QuoteViewModal.tsx`), and not the Service
   * Line's own count rule (`serviceLineCountText`), which a good beneath a Service does not
   * follow: a good bills in its Product's Unit, where the foot and the square foot state a
   * quantity rather than asking for none.
   */
  const nestedQuantityText = (item: ExportServiceQuoteItem): string =>
    item.unit === null || item.quantity === null || item.quantity <= 0
      ? NO_QUANTITY
      : formatLineQuantity(item.quantity, item.unit);

  /**
   * A nested good's Price per Unit, written as a Product Quote writes a Line's beside its name —
   * `($5.00/lf)`, with no suffix at all on a Fixed Price good. Null where the row carries no
   * price or a $0.00 one, so the line is left off rather than stated empty.
   */
  const nestedPriceText = (item: ExportServiceQuoteItem): string | null => {
    const cents = item.product_price_per_lf_cents;
    return cents === null || cents === undefined || cents === 0
      ? null
      : `(${formatCAD(cents)}${priceWords(item.unit).suffix})`;
  };

  /**
   * The lines a good's stack prints beside its Photo: the name with its Color after a middle
   * dot (the Color carries no swatch of its own), then the Material Type and Size, and the
   * Price per Unit — each at its level's own size, and in the ink its level wears. One source
   * for the column's fitting, the row's measurement and the drawing, so the three cannot
   * disagree about how wide a good's image+text is.
   */
  const nestedStackLines = (item: ExportServiceQuoteItem) => {
    const level = item.depth;
    const nameSize = nestedLevelSize(documentSizes.quoteLineName, level);
    const detailSize = nestedLevelSize(documentSizes.quoteLineDetail, level);
    const spec = formatMaterialSizeLine(item.material_type, item);
    const price = nestedPriceText(item);
    const colorName = item.color_name?.trim() ?? '';
    return [
      {
        text: colorName ? `${item.product_name} · ${colorName}` : item.product_name,
        font: documentFonts.bodySemibold,
        size: nameSize,
        ink: nestedLevelInk(documentColours.textDark, level),
      },
      ...(spec
        ? [
            {
              text: spec,
              font: documentFonts.body,
              size: detailSize,
              ink: nestedLevelInk(documentColours.brandBlue, level),
            },
          ]
        : []),
      ...(price
        ? [
            {
              text: price,
              font: documentFonts.body,
              size: detailSize,
              ink: nestedLevelInk(documentColours.textMuted, level),
            },
          ]
        : []),
    ];
  };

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
      // The range the Charge was picked for, with the count beneath it where the measure asks
      // for one — and no amount beside the range: the amount answers to Total Price alone
      // (ADR-0027). The column is fitted to both lines, which quantityCellLines states. A quote
      // An Empty invoice keeps the range and prints no count.
      label: 'Quantity',
      align: 'center',
      minW: 52,
      padX: PAD_X,
      headerFont,
      headerSize,
      cells: serviceRows.flatMap((item) => quantityCellLines(item)),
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
        text: emptyInvoice ? '' : (item.note?.trim() ?? '').slice(0, 24),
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
        emptyInvoice ? [] : [{ ...money, text: formatCAD(chargedCents(item)) }]
      ),
    },
  ];

  /**
   * The room the Service column must hold: the widest image+text printed in it — a Service
   * Line's own name and Type, or a good's stack beneath it, each measured at the size it
   * prints at — plus the tile, the gap and the insets the column reserves, with the
   * half-point slack the text band keeps so a line measured to its exact width cannot break
   * on the boundary.
   */
  const serviceColumnRoom = (): number => {
    let widest = 0;
    for (const item of quote.items) {
      for (const line of isNested(item) ? nestedStackLines(item) : serviceLines(item)) {
        doc.font(line.font).fontSize(line.size);
        widest = Math.max(widest, doc.widthOfString(line.text));
      }
    }
    return Math.max(specs[SERVICE_COLUMN].minW, widest + THUMBNAIL_PAD + 0.5);
  };

  /**
   * Widens the Service column to the room its content needs, taking the room moderately:
   * Notes — the widest column besides it — gives at most NOTES_SHARE of the difference and
   * never below its own floor, and the remainder comes proportionally from the remaining
   * columns' room above their floors, the same shrink rule `fitColumns` uses. The table still
   * ends exactly on the right margin. Every measurement downstream — the head, the notes'
   * wrapping, the tile band, the money edge — reads these columns, so a note re-wraps into
   * the narrower Notes column and its row grows rather than the words overflowing. When the
   * columns cannot fund the whole difference, the Service column keeps what it was given and
   * the widest line ellipsises inside its band rather than spilling into the Quantity column.
   */
  const giveServiceColumnRoom = (): void => {
    const required = serviceColumnRoom();
    const service = cols[SERVICE_COLUMN];
    if (service.w >= required) return;
    const delta = required - service.w;
    const floors = columnFloors(doc, specs);
    const rooms = cols.map((col, i) => Math.max(0, col.w - floors[i]));
    const notesGive = Math.min(delta * NOTES_SHARE, rooms[NOTES_COLUMN]);
    const remainder = delta - notesGive;
    const others = cols.map((_, i) => i).filter((i) => i !== SERVICE_COLUMN && i !== NOTES_COLUMN);
    const totalRoom = others.reduce((sum, i) => sum + rooms[i], 0);
    const factor = totalRoom > 0 ? Math.min(1, remainder / totalRoom) : 0;
    const gives = others.map((i) => rooms[i] * factor);
    service.w += notesGive + gives.reduce((sum, give) => sum + give, 0);
    cols[NOTES_COLUMN].w -= notesGive;
    others.forEach((column, k) => {
      cols[column].w -= gives[k];
    });
    let x = documentPage.margin;
    for (const col of cols) {
      col.x = x;
      x += col.w;
    }
  };

  /**
   * Closes the Notes column a third wider than the fit gave it, and keeps it there: the step
   * runs last, after every other rebalance, so nothing downstream shrinks the column back —
   * even a Notes the Service column's growth squeezed to its floor prints a third wider than
   * that floor, so the width the document never goes below becomes the old floor grown by a
   * third. Each other column gives only what it holds above what its own content needs — its
   * floor and its widest printed line, and for the Service column the image+text room
   * `serviceColumnRoom` measures, goods included — so the widening never cuts a word that
   * fits; when the room cannot fund the whole third, Notes keeps what the columns gave.
   */
  const widenNotesColumn = (): void => {
    const floors = columnFloors(doc, specs);
    const kept = cols.map((_, i) => {
      if (i === SERVICE_COLUMN) {
        return Math.max(floors[i], serviceColumnRoom());
      }
      const spec = specs[i];
      const widest = spec.cells.reduce(
        (width, cell) =>
          Math.max(width, measureTextWidth(doc, cell.text, cell.font, cell.size, 0) + spec.padX),
        0
      );
      return Math.max(floors[i], widest);
    });
    widenColumnByThird(cols, NOTES_COLUMN, kept);
  };

  // The Type column is gone; the room it held widens Notes and, a third of it, the columns
  // that remain — the same sharing the Product Quote gives its retired Additional Costs column.
  const cols = fitColumnsSharingRoom(doc, specs, RETIRED_TYPE_W, NOTES_COLUMN);
  // The Service column then grows to hold the widest image+text printed in it — a Service's
  // own or a good's beneath it — funded as above.
  giveServiceColumnRoom();
  // The Notes column closes a third wider than the fit gave it, funded as above.
  widenNotesColumn();
  const totalCol = cols[cols.length - 1];

  // Every figure that prints in the Total Price column — a Line's own, a good's beneath it, and
  // the bar's totals under the table — each measured at the size it prints at, so the column is
  // fitted to the widest and every figure ends on one right edge. A quote that records no
  // figure prints none of them, and its bar ends on the column's own opening edge instead.
  const figures = emptyInvoice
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
  const totalsRight = emptyInvoice ? totalCol.x : totalFigureRight;

  const drawHead = (topY: number) => drawTableHead(doc, topY, cols, documentInsets.cellDense);
  y = drawHead(y);

  // The Service Photos are loaded together, as the Product rows' thumbnails are.
  const imageBuffers = await Promise.all(
    quote.items.map((item) => loadImageBuffer(item.product_image_path))
  );
  const thumbnail = documentTable.thumbnail;
  // The Service column sets one tile edge and one text band for every row that prints in it —
  // the Services and the goods beneath them — measured across all of them, so the widest
  // image+text in the column sets the band and a good's stack centres on the same axis the
  // Service's text does.
  const serviceCell = centredTileColumn(
    doc,
    cols[SERVICE_COLUMN],
    documentInsets.cellDense,
    thumbnail,
    quote.items.map((item) => (isNested(item) ? nestedStackLines(item) : serviceLines(item)))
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
   * The axis the Service column's text is centred on: every line a Service row prints — its
   * name and its Type — is centred in the one text band, so the band's centre is the axis the
   * goods' stacks are centred on too.
   */
  const serviceTextCentre = serviceCell.textX + serviceCell.textW / 2;

  /**
   * Where a good's row sets its Photo tile and how far its words may run. The tile stands on
   * the one left edge the Service's own Photo stands on — `serviceCell.tileX` — whatever the
   * level, and steps down in size with the level and again by `tileScale`. The words run from
   * the tile's right edge, past the same gap the Service's text keeps from its tile, to the
   * right edge of the column's one text band — as far as a nested row's words may run, so a
   * stack never prints over its Photo or out of the Service column into the Quantity column.
   */
  const nestedTile = (level: number) => {
    const scale = nestedLevelScale(level);
    const tileSize = thumbnail.width * scale * documentNestedLevels.tileScale;
    const tileX = serviceCell.tileX;
    const leftLimit = tileX + tileSize + thumbnail.gap * scale;
    const rightLimit = serviceCell.textX + serviceCell.textW;
    return { scale, tileSize, tileX, leftLimit, rightLimit };
  };

  /**
   * A good's row, measured once: the height it takes and the shape its stack has, so the height
   * the block is cut by and the words drawn in it come from one measurement and cannot disagree.
   * Every line of the stack is a single ellipsised line, so the row's height is arithmetic — the
   * taller of the tile and the stack, with the level's own air around it — and never below the
   * height its level asks for.
   *
   * A row is capped to the room a page has *inside a block segment* — the page's own room less
   * the `padY` the segment opens and closes with — so the row of any content still fits the page
   * it continues on, inside its own tint. Past that it is ellipsised, like every other row that
   * cannot fit.
   */
  interface MeasuredNestedRow {
    height: number;
    /** How many lines the stack beside the tile prints: the name, then spec and price when present. */
    lineCount: number;
    /** The Photo tile's edge, stepped down with the level and again by `tileScale`. */
    tileSize: number;
  }

  const measureNestedRow = (item: ExportServiceQuoteItem): MeasuredNestedRow => {
    const level = item.depth;
    const { scale, tileSize } = nestedTile(level);
    const lineCount = nestedStackLines(item).length;
    const stackH = lineCount * documentNestedLevels.lineHeight * scale;
    const padY = documentNestedLevels.padY;
    return {
      lineCount,
      tileSize,
      height: rowHeightFor(
        padY * 2 + Math.max(tileSize, stackH),
        nestedRowHeight(level, lineCount),
        contentBottom - padY * 2
      ),
    };
  };

  /**
   * One good in the block under a Service, read the way a Product Quote reads a Product: its
   * Photo tile on the one edge the Service's own tile stands on, and beside it one above the
   * other — the name with its Color after a middle dot (the Color carries no swatch of its
   * own), the Material Type and Size, and the Price per Unit — then its quantity and its
   * amount under the headers they answer to. Every level is set a step smaller than the one
   * above; the levels share their tile edge and their text axis, so the size step, the tint
   * and the rules parting the rows carry the hierarchy, since no level below the first has a
   * column of its own — and below the Product, a row wears the block's tint 30% lighter and
   * its inks one step lighter than the level above it, so a Component parts cleanly from the
   * Product row it belongs to. Every ink the row prints goes through `nestedLevelInk`, which
   * is the identity at the Product level, so a Product row reads exactly as it always has.
   * Every part of the row — the Photo tile, each line of the stack beside it, the quantity and
   * the amount — is centred on the row's own vertical centre, so the row's content reads
   * centred per row, the way the screen's goods rows sit `align-middle`.
   */
  const drawNestedRow = (
    index: number,
    top: number,
    measured: MeasuredNestedRow,
    image: Buffer | null
  ): void => {
    const item = quote.items[index];
    const level = item.depth;
    const { height, lineCount, tileSize } = measured;
    const figureSize = nestedLevelSize(documentSizes.money, level);
    const { scale, tileX, leftLimit, rightLimit } = nestedTile(level);

    // The Photo tile, centred in the row band on the one edge every row's tile stands on.
    drawThumbnail(doc, tileX, top + (height - tileSize) / 2, image, tileSize);

    // The stack beside the tile: the name with its Color after a middle dot, then the spec and
    // the price when the row carries them. The lines are centred one under another on one
    // axis — the Service text's own centre — shifted right only as far as the row's widest
    // line needs to clear its tile, and left only as far as the column's text band allows, so
    // no line prints over its Photo or out of the Service column, and nothing is cut that fits.
    const lines = nestedStackLines(item);
    let widest = 0;
    for (const line of lines) {
      doc.font(line.font).fontSize(line.size);
      widest = Math.max(widest, doc.widthOfString(line.text));
    }
    const room = Math.max(0, rightLimit - leftLimit);
    const rowW = Math.min(widest, room);
    const axis = Math.min(Math.max(serviceTextCentre, leftLimit + rowW / 2), rightLimit - rowW / 2);

    const lineH = documentNestedLevels.lineHeight * scale;
    const stackH = lineCount * lineH;
    let cursorY = top + Math.max(documentNestedLevels.padY, (height - stackH) / 2);
    // A column too narrow to hold a word beside its tile prints no stack rather than one
    // that runs loose across the page.
    if (room > 0) {
      for (const line of lines) {
        doc.font(line.font).fontSize(line.size).fillColor(line.ink);
        // Half a point of slack: a line measured to its exact width must not break on the boundary.
        const boxW = Math.min(doc.widthOfString(line.text) + 0.5, room);
        // The line centred in its own band exactly, so every line of the stack stands on the
        // row's vertical centre — the one centre the Photo tile, the quantity and the amount
        // already stand on, and the screen's `align-middle` sets. The cell band's breathing
        // floor is not applied here: a stack line nearly fills its band, and that floor would
        // push the line off the row's centre. The band still caps the line, so a word too wide
        // for the column ellipsises on the one line it prints.
        const lineTextH = doc.currentLineHeight(false);
        doc.text(line.text, axis - boxW / 2, cursorY + (lineH - lineTextH) / 2, {
          width: boxW,
          align: 'center',
          ellipsis: true,
          height: lineH,
        });
        cursorY += lineH;
      }
    }

    if (emptyInvoice) return;

    // The quantity under the head it answers to, and the amount on the column's one right edge:
    // green inside the price, grey outside it, or the word that says it came inside. The
    // quantity reads in the good's own Unit, the same way the screen's goods rows read it.
    doc.font(documentFonts.mono).fontSize(figureSize).fillColor(nestedLevelInk(documentColours.textDark, level));
    drawCellText(doc, nestedQuantityText(item), cols[2].x + documentInsets.cellDense, top, height, {
      width: cols[2].w - PAD_X,
      align: 'center',
      height: height - documentInsets.cellText,
      ellipsis: true,
    });

    if (isCarried(item)) {
      // The good came inside the amount above it: the cell says so instead of pricing it twice.
      drawAmount(IN_TOTAL_ABSENT, top, height, nestedLevelInk(documentColours.textMuted, level), figureSize);
    } else {
      drawAmount(
        formatCAD(item.line_total_cents),
        top,
        height,
        nestedLevelInk(documentColours.brandGreen, level),
        figureSize
      );
    }
  };

  /**
   * The rule parting two goods inside the block: dashed where a Product's Components begin
   * beneath it — the parts read as belonging to the Product above — and a solid hairline
   * everywhere else, between two rows of one level and where one Product's group gives way
   * to the next Product. It runs from the brand accent's inner edge to the table's right
   * edge, so the accent stays unbroken down the block's side.
   */
  const drawNestedSeparator = (top: number, dashed: boolean): void => {
    const left = documentPage.margin + documentComponentBlock.accentWidth;
    const right = documentPage.width - documentPage.margin;
    doc.save();
    if (dashed) doc.dash([...documentNestedLevels.levelDash]);
    doc
      .moveTo(left, top)
      .lineTo(right, top)
      .lineWidth(documentRules.hairline)
      .strokeColor(documentColours.hairline)
      .stroke();
    doc.restore();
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

    // The row is as tall as the tallest of its stacks — the Photo and the name with its Type
    // and Price per Unit, the range and its count — and as tall as its note wraps to, never
    // shorter than the tile it draws.
    const quantityLines = quantityCellLines(item);
    const quantityStackH = quantityLines.reduce((sum, line) => {
      doc.font(line.font).fontSize(line.size);
      return sum + measureCellHeight(doc, line.text, { width: cols[2].w - PAD_X });
    }, 0);

    // The Service stack, measured before the row's height is set so the row stands tall enough
    // to hold it: the name, the Type beneath it, and the Price per Unit where the row's count
    // multiplies its amount.
    const typeLine = item.service_type ? serviceTypeLabel(item.service_type) : null;
    const priceLine = servicePriceText(item);
    doc.font(documentFonts.bodyBold).fontSize(documentSizes.quoteLineName);
    const nameH = Math.min(measureCellHeight(doc, item.product_name, { width: serviceCell.textW }), 19);
    doc.font(documentFonts.body).fontSize(documentSizes.quoteLineDetail);
    const typeH = typeLine ? measureCellHeight(doc, typeLine, { width: serviceCell.textW }) : 0;
    const priceH = priceLine ? measureCellHeight(doc, priceLine, { width: serviceCell.textW }) : 0;
    const serviceStackH = nameH + (typeLine ? 3 + typeH : 0) + (priceLine ? 3 + priceH : 0);

    const noteText = emptyInvoice ? '' : (item.note?.trim() ?? '');
    const noteW = cols[3].w - PAD_X;
    doc.font(documentFonts.body).fontSize(documentSizes.quoteLineNote);
    const wrappedNote = noteText ? wrapTextToWidth(doc, noteText, noteW) : '';
    const noteH = wrappedNote ? measureCellHeight(doc, wrappedNote, { width: noteW }) : 0;

    const rowH = Math.min(
      contentBottom - documentContinuationTop,
      Math.max(
        MIN_SERVICE_ROW_H,
        serviceStackH + NOTE_ROW_PADDING,
        quantityStackH + NOTE_ROW_PADDING,
        Math.ceil(noteH) + NOTE_ROW_PADDING
      )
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
    // beneath — the same stack a Product Quote sets in its Product column — and the Price per
    // Unit beneath that where the row's count multiplies its amount, in the muted ink a good's
    // price line wears. The name prints in the bold face at the Line's own size; the Type one
    // step smaller, in the brand blue, exactly as a Product's Material Type prints under its
    // name. A Service that states no Type prints no line under its name, as a Product with no
    // Material Type prints none.
    drawThumbnail(doc, serviceCell.tileX, y + (rowH - thumbnail.height) / 2, imageBuffers[i]);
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
      serviceCursorY += typeH + 3;
    }
    if (priceLine) {
      doc
        .font(documentFonts.body)
        .fontSize(documentSizes.quoteLineDetail)
        .fillColor(documentColours.textMuted);
      doc.text(priceLine, serviceCell.textX, serviceCursorY, {
        width: serviceCell.textW,
        align: 'center',
        height: priceH + 2,
        ellipsis: true,
      });
    }

    // The Quantity: the range the Charge was picked for, with the count beneath it where the
    // measure asks for one — and no amount beside the range, which answers to Total Price alone
    // (ADR-0027). Each line prints in the ink quantityCellLines gave it: the range in the dark
    // ink, the crew beneath it in the muted ink at the range's face and size, an Each count in
    // the monospaced figure face and the dark ink. An Empty invoice keeps the
    // range and prints no count.
    let quantityCursorY = y + Math.max(documentNestedLevels.padY, (rowH - quantityStackH) / 2);
    for (const line of quantityLines) {
      doc.font(line.font).fontSize(line.size).fillColor(line.ink);
      const lineH = measureCellHeight(doc, line.text, { width: cols[2].w - PAD_X });
      doc.text(line.text, cols[2].x + documentInsets.cellDense, quantityCursorY, {
        width: cols[2].w - PAD_X,
        align: 'center',
        height: lineH + 2,
        ellipsis: true,
      });
      quantityCursorY += lineH + 1;
    }

    // The note, hard-wrapped to the column's inner width; the row grew above to hold it.
    if (wrappedNote) {
      doc.font(documentFonts.body).fontSize(documentSizes.quoteLineNote).fillColor(documentColours.textMuted);
      drawCellText(doc, wrappedNote, cols[3].x + documentInsets.cellDense, y, rowH, {
        width: noteW,
        height: rowH - 8,
        align: 'center',
        ellipsis: true,
      });
    }

    // The amount, in the brand green: what the Line adds to the Grand Total.
    if (!emptyInvoice) {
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
        // The block opens without its accent: each row paints its own segment of the left
        // edge in its level's colour (`nestedLevelAccent`), so a Component's segment parts
        // lighter from the Product row it belongs to — the same relationship the screen sets
        // with the brand-blue border at a lighter opacity on a Component's row. The first row's
        // segment reaches up over the block's opening padY and the last row's down over its
        // closing padY, so the edge runs unbroken for the whole segment.
        drawNestedBlock(doc, y, segment.height, { skipAccent: true });
        let nestedTop = y + nestedPadY;
        for (let k = 0; k < segment.count; k++) {
          const row = segment.first + k;
          const itemIndex = nestedIndexes[row];
          const item = quote.items[itemIndex];
          const accentTop = k === 0 ? nestedTop - nestedPadY : nestedTop;
          const accentH =
            nestedRows[row].height +
            (k === 0 ? nestedPadY : 0) +
            (k === segment.count - 1 ? nestedPadY : 0);
          drawNestedRowAccent(doc, accentTop, accentH, nestedLevelAccent(item.depth));
          // A row below the Product wears the block's tint lighter than the level above it —
          // a Component's band 30% lighter than the Product row it belongs to — painted
          // before the rule that parts it from the row above, so the rule strokes on top of
          // the band's edge rather than under it.
          if (nestedLevelTintLighten(item.depth) > 0) {
            drawNestedRowTint(doc, nestedTop, nestedRows[row].height, nestedLevelTint(item.depth));
          }
          // The rule parting this good from the one above it: dashed where a Product's
          // Components begin beneath it, solid everywhere else — between two rows of one
          // level, and where one Product's group gives way to the next Product. A segment's
          // first row opens the block, which closes and reopens around it, so it carries no
          // rule of its own.
          if (k > 0) {
            const above = quote.items[nestedIndexes[row - 1]];
            drawNestedSeparator(nestedTop, item.depth > above.depth);
          }
          drawNestedRow(itemIndex, nestedTop, nestedRows[row], imageBuffers[itemIndex]);
          nestedTop += nestedRows[row].height;
        }
        // The block ends at the bottom of its last segment, wherever that segment landed.
        y += segment.height;
      }
    }
  }

  // The bar closes the table: it counts the Services and the goods beneath them (Products and
  // their Components), and the measures every row was billed in — never added across those
  // measures, and read from the same rule the screen's footer reads.
  const unitTotalsText = emptyInvoice ? '' : formatQuantityTotals(footerQuantityLines(quote.items));
  const bar: DocumentTotalsBar = {
    summary: [
      `${serviceNumber} service(s)`,
      `${goodsNumber} item(s)`,
      unitTotalsText,
    ].filter(Boolean).join('  ·  '),
    lines: barLines,
  };
  return closeQuoteSheet(sheet, bar, { top: y, amountRight: totalsRight });
}
