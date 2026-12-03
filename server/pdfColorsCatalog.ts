/**
 * The Colors catalog: the first document drawn entirely from `shared/documentStyle.ts`,
 * through the shared primitives in `pdfDocument.ts`.
 *
 * White rows held by hairlines horizontal and vertical, the filled brand-blue head with
 * white uppercase labels, statuses as coloured words rather than pills, square corners
 * throughout, and `Page X of Y` on every page.
 */

import { formatCAD, todayIsoDate } from '../shared/format.ts';
import {
  contentWidth,
  documentColours,
  documentFonts,
  documentInsets,
  documentPage,
  documentSizes,
  documentStatusInk,
  documentTable,
} from '../shared/documentStyle.ts';
import type { MetalColorRow } from './db.ts';
import {
  createDocument,
  centredTileCell,
  drawCellText,
  drawDocumentHeader,
  drawRowBand,
  drawSwatch,
  drawTableHead,
  fitColumns,
  finishDocument,
  rowFitsOnPage,
} from './pdfDocument.ts';

const HEADER_TITLE = 'Colors Catalog';

export async function buildColorsPdf(colors: MetalColorRow[]): Promise<Buffer> {
  const doc = createDocument();
  const y = await drawDocumentHeader(doc, {
    title: HEADER_TITLE,
    // A catalog carries no identifier of its own, so its generated date takes that slot.
    identifier: `Generated: ${todayIsoDate()}`,
  });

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
      cells: colors.map((_, i) => ({
        text: String(i + 1),
        font: documentFonts.mono,
        size: documentSizes.money,
      })),
    },
    {
      label: 'Color',
      align: 'center',
      minW: 90,
      padX: swatchPad,
      headerFont,
      headerSize,
      cells: colors.map((color) => ({
        text: color.name,
        font: documentFonts.body,
        size: documentSizes.tableBody,
      })),
    },
    {
      label: 'HEX',
      align: 'center',
      minW: 55,
      padX,
      headerFont,
      headerSize,
      cells: colors.map((color) => ({
        text: color.hex_code.toUpperCase(),
        font: documentFonts.mono,
        size: documentSizes.money,
      })),
    },
    {
      label: 'Price / lf',
      align: 'center',
      minW: 70,
      padX,
      headerFont,
      headerSize,
      cells: colors.map((color) => ({
        text: formatCAD(color.price_per_lf_cents),
        font: documentFonts.mono,
        size: documentSizes.money,
      })),
    },
    {
      label: 'Status',
      align: 'center',
      minW: 70,
      padX,
      headerFont,
      headerSize,
      cells: [
        { text: 'Available', font: documentFonts.body, size: documentSizes.tableBody },
        { text: 'Unavailable', font: documentFonts.body, size: documentSizes.tableBody },
      ],
    },
  ]);

  let rowTop = drawTableHead(doc, y, columns, documentInsets.cell);

  const rowHeight = documentTable.rowHeight;
  const cellHeight = rowHeight - documentInsets.cell;

  colors.forEach((color, index) => {
    if (!rowFitsOnPage(rowTop, rowHeight)) {
      doc.addPage();
      rowTop = drawTableHead(doc, documentPage.margin, columns, documentInsets.cell);
    }

    // The Color cell is the swatch and the name, one block centred in its column.
    const swatch = documentTable.swatch;
    const colorCell = centredTileCell(doc, columns[1], documentInsets.cell, swatch, [
      { text: color.name, font: documentFonts.body, size: documentSizes.tableBody },
    ]);
    drawSwatch(doc, colorCell.tileX, rowTop + (rowHeight - swatch.height) / 2, color.hex_code);

    const ink = color.is_available ? documentColours.textDark : documentColours.unavailableInk;

    doc.font(documentFonts.mono).fontSize(documentSizes.money).fillColor(ink);
    drawCellText(doc, String(index + 1), columns[0].x + documentInsets.cell, rowTop, rowHeight, {
      width: columns[0].w - padX,
      align: columns[0].align,
      height: cellHeight,
      ellipsis: true,
    });

    doc.font(documentFonts.body).fontSize(documentSizes.tableBody).fillColor(ink);
    drawCellText(doc, color.name, colorCell.textX, rowTop, rowHeight, {
      width: colorCell.textW,
      align: columns[1].align,
      height: cellHeight,
      ellipsis: true,
    });

    doc.font(documentFonts.mono).fontSize(documentSizes.money).fillColor(ink);
    drawCellText(doc, color.hex_code.toUpperCase(), columns[2].x + documentInsets.cell, rowTop, rowHeight, {
      width: columns[2].w - padX,
      align: columns[2].align,
      height: cellHeight,
      ellipsis: true,
    });
    drawCellText(
      doc,
      formatCAD(color.price_per_lf_cents),
      columns[3].x + documentInsets.cell,
      rowTop,
      rowHeight,
      { width: columns[3].w - padX, align: columns[3].align, height: cellHeight, ellipsis: true }
    );

    // A status is a word in colour: no fill, no border, no pill.
    doc
      .font(documentFonts.body)
      .fontSize(documentSizes.tableBody)
      .fillColor(color.is_available ? documentStatusInk.available : documentStatusInk.unavailable);
    drawCellText(
      doc,
      color.is_available ? 'Available' : 'Unavailable',
      columns[4].x + documentInsets.cell,
      rowTop,
      rowHeight,
      { width: columns[4].w - padX, align: columns[4].align, height: cellHeight, ellipsis: true }
    );

    drawRowBand(doc, rowTop, rowHeight, columns);
    rowTop += rowHeight;
  });

  return finishDocument(doc);
}
