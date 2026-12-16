/**
 * The Services catalog: the third catalog sheet, drawn from `shared/documentStyle.ts` through
 * the shared primitives in `pdfDocument.ts`, beside the Products and Colors sheets.
 *
 * It prints the five columns the work needs — `ID · Service · Type · Rates · Status` — under
 * the one header band `finishDocument` stamps on every page. The Rates column is the column a
 * Charge Schedule needs: one line per Charge, read as the range it covers, so a schedule prints
 * as the ladder it is (ADR-0020). A Service with nothing to bill with says so in the muted ink
 * the app already gives a Preview, rather than leaving the cell empty.
 */

import { todayIsoDate } from '../shared/format.ts';
import { serviceAmountLines, serviceStatus, serviceStatusLabel, serviceTypeLabel } from '../shared/service.ts';
import type { ServiceStatus } from '../shared/service.ts';
import {
  contentWidth,
  documentColours,
  documentContentTop,
  documentFonts,
  documentInsets,
  documentSizes,
  documentStatusInk,
  documentTable,
  rowHeightFor,
} from '../shared/documentStyle.ts';
import type { ServiceWithCharges } from './db.ts';
import {
  type DocumentCell,
  createDocument,
  centredTileColumn,
  drawCellText,
  drawRowBand,
  drawTableHead,
  drawThumbnail,
  fitColumns,
  finishDocument,
  loadImageBuffer,
  measureCellHeight,
  rowFitsOnPage,
} from './pdfDocument.ts';

const HEADER_TITLE = 'Services Catalog';

/** The status inks, anchored to the states a Service can show. */
const STATUS_INK: Record<ServiceStatus, string> = documentStatusInk;

/** The column that carries the Service's thumbnail, and the one that prints a Service's state. */
const SERVICE_COLUMN = 1;
const STATUS_COLUMN = 4;
/** The column a Charge Schedule is printed in, which reads in the muted ink when a Preview. */
const RATES_COLUMN = 3;

/**
 * The one source of what each column's cell says and how it is set: the fitter and the row loop
 * both read from here, so a cell can never be measured one way and drawn another.
 */
const CELL_OF: Array<(service: ServiceWithCharges, index: number) => DocumentCell> = [
  (_service, index) => ({
    text: String(index + 1),
    font: documentFonts.mono,
    size: documentSizes.money,
  }),
  (service) => ({ text: service.name, font: documentFonts.body, size: documentSizes.tableBody }),
  (service) => ({
    text: serviceTypeLabel(service.type),
    font: documentFonts.body,
    size: documentSizes.tableBody,
  }),
  (service) => ({
    text: serviceAmountLines(service).join('\n'),
    // The column holds a range beside its amount, so it sets in the table's body cut like the
    // cells around it rather than in the heavier mono cut a bare figure is set in.
    font: documentFonts.body,
    size: documentSizes.tableBody,
  }),
];

export async function buildServicesPdf(services: ServiceWithCharges[]): Promise<Buffer> {
  const doc = createDocument();
  // The header every page carries. The builder declares it once; `finishDocument` stamps it
  // on this page and on each continuation page alike.
  const header = {
    title: HEADER_TITLE,
    // A catalog carries no identifier of its own, so its generated date takes that slot.
    identifier: `Generated: ${todayIsoDate()}`,
  };

  const padX = documentInsets.cell * 2;
  // The Service column reserves its thumbnail, the gap after it, and both insets.
  const thumbnailPad = padX + documentTable.thumbnail.width + documentTable.thumbnail.gap;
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
      cells: services.map((service, index) => CELL_OF[0](service, index)),
    },
    {
      label: 'Service',
      align: 'center',
      minW: 90,
      padX: thumbnailPad,
      headerFont,
      headerSize,
      cells: services.map((service, index) => CELL_OF[1](service, index)),
    },
    {
      label: 'Type',
      align: 'center',
      minW: 60,
      padX,
      headerFont,
      headerSize,
      cells: services.map((service, index) => CELL_OF[2](service, index)),
    },
    {
      label: 'Rates',
      align: 'center',
      minW: 90,
      padX,
      headerFont,
      headerSize,
      cells: services.map((service, index) => CELL_OF[3](service, index)),
    },
    {
      label: 'Status',
      align: 'center',
      minW: 70,
      padX,
      headerFont,
      headerSize,
      // The widest status word, whatever the stock state, so the column fits all of them.
      cells: (['unavailable', 'available', 'preview'] as const).map((status) => ({
        text: serviceStatusLabel(status),
        font: documentFonts.body,
        size: documentSizes.tableBody,
      })),
    },
  ]);

  let rowTop = drawTableHead(doc, documentContentTop, columns, documentInsets.cell);

  // Pre-load all thumbnails in parallel (sharp is async) before the row loop.
  const imageBuffers = await Promise.all(
    services.map((service) => loadImageBuffer(service.image_path))
  );

  // A row is never shorter than the shared row height, nor than its own thumbnail.
  const minRowHeight = Math.max(
    documentTable.rowHeight,
    documentTable.thumbnail.height + documentInsets.cell
  );

  const thumbnail = documentTable.thumbnail;

  // One geometry for the whole Service column, measured from every Service's name — never row
  // by row. Centred per row, each row's block is as wide as its own name, so a Service with a
  // shorter name sets its thumbnail further right and the tiles step down the column. The
  // widest name instead sets the block for the column: every thumbnail starts on one left edge,
  // every name centres in one text box, as the Products sheet draws it.
  const serviceCell = centredTileColumn(
    doc,
    columns[SERVICE_COLUMN],
    documentInsets.cell,
    thumbnail,
    services.map((service, index) => [CELL_OF[SERVICE_COLUMN](service, index)])
  );

  for (let i = 0; i < services.length; i++) {
    const item = services[i];
    const status = serviceStatus(item, item.is_available === 1);
    // A row withheld from sale is set in the muted ink, as a Product's is.
    const ink = item.is_available === 1 ? documentColours.textDark : documentColours.unavailableInk;

    // The width each cell is drawn at, so measurement and drawing cannot disagree.
    const drawnWidth = (column: number) =>
      column === SERVICE_COLUMN ? columns[SERVICE_COLUMN].w - thumbnailPad : columns[column].w - padX;

    let contentHeight = 0;
    for (let c = 0; c < CELL_OF.length; c++) {
      const cell = CELL_OF[c](item, i);
      doc.font(cell.font).fontSize(cell.size);
      contentHeight = Math.max(contentHeight, measureCellHeight(doc, cell.text, { width: drawnWidth(c) }));
    }
    // A row never grows taller than a page can hold: a schedule longer than a page is cut to the
    // band and ellipsised rather than drawn off the bottom of the page.
    const rowHeight = rowHeightFor(
      Math.ceil(contentHeight) + documentInsets.cell,
      minRowHeight
    );

    if (!rowFitsOnPage(rowTop, rowHeight)) {
      doc.addPage();
      rowTop = drawTableHead(doc, documentContentTop, columns, documentInsets.cell);
    }

    const cellHeight = rowHeight - documentInsets.cell;

    // The Service cell is the thumbnail and the name, on the column's one geometry.
    drawThumbnail(
      doc,
      serviceCell.tileX,
      rowTop + (rowHeight - thumbnail.height) / 2,
      imageBuffers[i]
    );

    for (let c = 0; c < CELL_OF.length; c++) {
      const cell = CELL_OF[c](item, i);
      const column = columns[c];
      // A Preview's Rates read in the muted ink the app already gives that state: the absence of
      // an amount is the state, and it is set in the tone the app sets it in.
      const cellInk = c === RATES_COLUMN && status === 'preview' ? documentStatusInk.preview : ink;
      doc.font(cell.font).fontSize(cell.size).fillColor(cellInk);
      drawCellText(
        doc,
        cell.text,
        c === SERVICE_COLUMN ? serviceCell.textX : column.x + documentInsets.cell,
        rowTop,
        rowHeight,
        {
          width: c === SERVICE_COLUMN ? serviceCell.textW : drawnWidth(c),
          height: cellHeight,
          align: column.align,
          ellipsis: true,
        }
      );
    }

    // A status is a word in colour: no fill, no border, no pill.
    doc.font(documentFonts.body).fontSize(documentSizes.tableBody).fillColor(STATUS_INK[status]);
    drawCellText(
      doc,
      serviceStatusLabel(status),
      columns[STATUS_COLUMN].x + documentInsets.cell,
      rowTop,
      rowHeight,
      {
        width: columns[STATUS_COLUMN].w - padX,
        align: columns[STATUS_COLUMN].align,
        height: cellHeight,
        ellipsis: true,
      }
    );

    drawRowBand(doc, rowTop, rowHeight, columns);
    rowTop += rowHeight;
  }

  return finishDocument(doc, { header });
}
