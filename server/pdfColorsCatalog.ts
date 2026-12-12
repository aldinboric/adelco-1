/**
 * The Colors catalog: the first document drawn entirely from `shared/documentStyle.ts`,
 * through the shared primitives in `pdfDocument.ts`.
 *
 * White rows held by hairlines horizontal and vertical, the filled brand-blue head with
 * white uppercase labels, statuses as coloured words rather than pills, square corners
 * throughout, and on every page the header band and `Page X of Y`.
 */

import { todayIsoDate } from '../shared/format.ts';
import { colorStatusLabel, colorUsageLabel } from '../shared/productColor.ts';
import {
  contentWidth,
  documentColours,
  documentContentTop,
  documentFonts,
  documentInsets,
  documentSizes,
  documentStatusInk,
  documentTable,
} from '../shared/documentStyle.ts';
import type { MetalColorCatalogRow } from './db.ts';
import {
  type DocumentCell,
  createDocument,
  centredTileColumn,
  drawCellText,
  drawRowBand,
  drawSwatch,
  drawTableHead,
  fitColumns,
  finishDocument,
  rowFitsOnPage,
} from './pdfDocument.ts';

const HEADER_TITLE = 'Colors Catalog';

/**
 * The columns the row loop addresses by name rather than by number: the one that carries the
 * swatch, and the one whose word is the Color's state and keeps an ink of its own. Naming them
 * keeps a column inserted between them from moving the swatch or recolouring the status.
 */
const COLOR_COLUMN = 1;
const STATUS_COLUMN = 4;

/**
 * The one source of what each column's cell says and how it is set: the fitter and the row
 * loop both read from here, so a cell can never be measured one way and drawn another.
 */
const CELL_OF: Array<(color: MetalColorCatalogRow, index: number) => DocumentCell> = [
  (_color, index) => ({
    text: String(index + 1),
    font: documentFonts.mono,
    size: documentSizes.money,
  }),
  (color) => ({ text: color.name, font: documentFonts.body, size: documentSizes.tableBody }),
  (color) => ({
    text: color.hex_code.toUpperCase(),
    // A HEX is read as a code, not weighed as money: it takes the table's own body cut, so the
    // column of codes does not print heavier than the names and statuses beside it.
    font: documentFonts.body,
    size: documentSizes.tableBody,
  }),
  (color) => ({
    text: colorUsageLabel(color.product_count),
    font: documentFonts.body,
    size: documentSizes.tableBody,
  }),
  (color) => ({
    text: colorStatusLabel(color.is_available === 1),
    font: documentFonts.body,
    size: documentSizes.tableBody,
  }),
];

export async function buildColorsPdf(colors: MetalColorCatalogRow[]): Promise<Buffer> {
  const doc = createDocument();
  // The header every page carries. The builder declares it once; `finishDocument` stamps it
  // on this page and on each continuation page alike.
  const header = {
    title: HEADER_TITLE,
    // A catalog carries no identifier of its own, so its generated date takes that slot.
    identifier: `Generated: ${todayIsoDate()}`,
  };

  const padX = documentInsets.cell * 2;
  // The Color column reserves the swatch, the gap after it, and both insets.
  const swatchPad = documentTable.swatch.width + documentTable.swatch.gap + padX;
  const headerFont = documentFonts.bodySemibold;
  const headerSize = documentSizes.tableHeadLabel;

  const columns = fitColumns(doc, contentWidth(), [
    {
      label: 'ID',
      align: 'center',
      minW: 30,
      padX,
      headerFont,
      headerSize,
      cells: colors.map((color, index) => CELL_OF[0](color, index)),
    },
    {
      label: 'Color',
      align: 'center',
      minW: 90,
      padX: swatchPad,
      headerFont,
      headerSize,
      cells: colors.map((color, index) => CELL_OF[1](color, index)),
    },
    {
      label: 'HEX',
      align: 'center',
      minW: 55,
      padX,
      headerFont,
      headerSize,
      cells: colors.map((color, index) => CELL_OF[2](color, index)),
    },
    {
      label: 'Usage',
      align: 'center',
      // The column is as wide as the sentence it prints — `Used by 12 products` — and the
      // floor only covers a catalog whose every Color is offered by few Products.
      minW: 80,
      padX,
      headerFont,
      headerSize,
      cells: colors.map((color, index) => CELL_OF[3](color, index)),
    },
    {
      label: 'Status',
      align: 'center',
      minW: 70,
      padX,
      headerFont,
      headerSize,
      // Both words a Color's Status can read, so the column fits whichever the row shows.
      cells: ([true, false] as const).map((isAvailable) => ({
        text: colorStatusLabel(isAvailable),
        font: documentFonts.body,
        size: documentSizes.tableBody,
      })),
    },
  ]);

  let rowTop = drawTableHead(doc, documentContentTop, columns, documentInsets.cell);

  const rowHeight = documentTable.rowHeight;
  const cellHeight = rowHeight - documentInsets.cell;

  // One geometry for the whole Color column, measured from every color's name — never row by
  // row. Centred per row, each row's block is as wide as its own name, so a color with a
  // shorter name sets its swatch further right and the swatches step down the column. The
  // widest name instead sets the block for the column, the way the Customer Quote's Color
  // column sets them: every swatch starts on one left edge, every name centres in one text box.
  const swatch = documentTable.swatch;
  const colorCell = centredTileColumn(
    doc,
    columns[COLOR_COLUMN],
    documentInsets.cell,
    swatch,
    colors.map((color, index) => [CELL_OF[COLOR_COLUMN](color, index)])
  );

  colors.forEach((color, index) => {
    if (!rowFitsOnPage(rowTop, rowHeight)) {
      doc.addPage();
      rowTop = drawTableHead(doc, documentContentTop, columns, documentInsets.cell);
    }

    // The Color cell is the swatch and the name, on the column's one geometry.
    drawSwatch(doc, colorCell.tileX, rowTop + (rowHeight - swatch.height) / 2, color.hex_code);

    // A Color withheld from sale is set in the muted ink; the Status word keeps its own ink,
    // because there the word is the state — no fill, no border, no pill.
    const ink =
      color.is_available === 1 ? documentColours.textDark : documentColours.unavailableInk;
    const statusInk =
      color.is_available === 1 ? documentStatusInk.available : documentStatusInk.unavailable;

    for (let c = 0; c < CELL_OF.length; c++) {
      const cell = CELL_OF[c](color, index);
      const column = columns[c];
      // The Color column carries the swatch, so its text box is the one the swatch's geometry
      // set; every other cell starts at its own column's inset.
      const textX = c === COLOR_COLUMN ? colorCell.textX : column.x + documentInsets.cell;
      const width = c === COLOR_COLUMN ? colorCell.textW : column.w - padX;

      doc.font(cell.font).fontSize(cell.size).fillColor(c === STATUS_COLUMN ? statusInk : ink);
      drawCellText(doc, cell.text, textX, rowTop, rowHeight, {
        width,
        height: cellHeight,
        align: column.align,
        ellipsis: true,
      });
    }

    drawRowBand(doc, rowTop, rowHeight, columns);
    rowTop += rowHeight;
  });

  return finishDocument(doc, { header });
}
