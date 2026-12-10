/**
 * The Products catalog: the second document drawn entirely from `shared/documentStyle.ts`,
 * through the shared primitives in `pdfDocument.ts`.
 *
 * Every page opens under the one header band, which `finishDocument` stamps for all three
 * documents. Its six columns are the ones it has always printed, with every figure
 * unchanged. What the shared roles fix here is the old contradiction between measurement and
 * drawing: a cell is now measured in exactly the family, size and width that draw it, so a
 * Product with several Material Types and several Sizes wraps inside its column instead of
 * past it.
 */

import { formatCAD, todayIsoDate } from '../shared/format.ts';
import { sizesColumnLines } from '../shared/sizeCounts.ts';
import { type ProductStatus, productStatus, productStatusLabel } from '../shared/preview.ts';
import { priceWords, productUnit } from '../shared/unit.ts';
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
import type { MetalProductWithMaterials } from './db.ts';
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

const HEADER_TITLE = 'Products Catalog';

/** The status inks, anchored to the states a Product can show. */
const STATUS_INK: Record<ProductStatus, string> = documentStatusInk;

/** Material names for a product (falls back to the legacy comma-separated column). */
function productMaterialNames(p: MetalProductWithMaterials): string[] {
  if (p.materials.length > 0) return p.materials.map((m) => m.name);
  return (p.material_type ?? '')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
}

/** Per-material size-count lines, matching the Products table's Sizes column: "Aluminum · 5 sizes". */
function sizesColumnText(p: MetalProductWithMaterials): string {
  return sizesColumnLines(p.materials).join('\n');
}

/**
 * Per-material price lines, e.g. "Aluminum: $5.10/lf"; falls back to the product price. Each
 * figure carries its own suffix, because one Product may be sold by the foot and the next by
 * the piece (ADR-0011). A Fixed Price Product's figure says so instead: a flat amount printed
 * bare would read as a rate whose unit had been left off.
 */
function productPriceText(p: MetalProductWithMaterials): string {
  const unit = productUnit(p);
  const figure = (cents: number) =>
    unit === null ? `${formatCAD(cents)} fixed` : `${formatCAD(cents)}${priceWords(unit).suffix}`;
  if (p.materials.length === 0) return figure(p.price_per_lf_cents);
  return p.materials.map((m) => `${m.name}: ${figure(m.price_per_lf_cents)}`).join('\n');
}

function productMaterialTypeText(p: MetalProductWithMaterials): string {
  const names = productMaterialNames(p);
  return names.length > 0 ? names.join(', ') : '—';
}

/**
 * The one source of what each column's cell says and how it is set: the fitter and the row
 * loop both read from here, so a cell can never be measured one way and drawn another.
 */
const CELL_OF: Array<(p: MetalProductWithMaterials, index: number) => DocumentCell> = [
  (_p, i) => ({ text: String(i + 1), font: documentFonts.mono, size: documentSizes.money }),
  (p) => ({ text: p.name, font: documentFonts.body, size: documentSizes.tableBody }),
  (p) => ({
    text: productMaterialTypeText(p),
    font: documentFonts.body,
    size: documentSizes.tableBody,
  }),
  (p) => ({
    text: sizesColumnText(p),
    font: documentFonts.body,
    size: documentSizes.tableBody,
  }),
  (p) => ({
    text: productPriceText(p),
    // The column holds a Material Type's name beside its money, so it sets in the table's body
    // cut like the cells around it rather than in the heavier mono cut money is set in.
    font: documentFonts.body,
    size: documentSizes.tableBody,
  }),
];

export async function buildProductsPdf(products: MetalProductWithMaterials[]): Promise<Buffer> {
  const doc = createDocument();
  // The header every page carries. The builder declares it once; `finishDocument` stamps it
  // on this page and on each continuation page alike.
  const header = {
    title: HEADER_TITLE,
    // A catalog carries no identifier of its own, so its generated date takes that slot.
    identifier: `Generated: ${todayIsoDate()}`,
  };

  const padX = documentInsets.cell * 2;
  // The Product column reserves its thumbnail, the gap after it, and both insets.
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
      cells: products.map((p, i) => CELL_OF[0](p, i)),
    },
    {
      label: 'Product',
      align: 'center',
      minW: 90,
      padX: thumbnailPad,
      headerFont,
      headerSize,
      cells: products.map((p, i) => CELL_OF[1](p, i)),
    },
    {
      label: 'Material Type',
      align: 'center',
      minW: 60,
      padX,
      headerFont,
      headerSize,
      cells: products.map((p, i) => CELL_OF[2](p, i)),
    },
    {
      label: 'Measures',
      align: 'center',
      minW: 70,
      padX,
      headerFont,
      headerSize,
      cells: products.map((p, i) => CELL_OF[3](p, i)),
    },
    {
      label: 'Price',
      align: 'center',
      minW: 70,
      padX,
      headerFont,
      headerSize,
      cells: products.map((p, i) => CELL_OF[4](p, i)),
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
        text: productStatusLabel(status),
        font: documentFonts.body,
        size: documentSizes.tableBody,
      })),
    },
  ]);

  let rowTop = drawTableHead(doc, documentContentTop, columns, documentInsets.cell);

  // Pre-load all thumbnails in parallel (sharp is async) before the row loop.
  const productImageBuffers = await Promise.all(
    products.map((p) => loadImageBuffer(p.image_path))
  );

  // A row is never shorter than the shared row height, nor than its own thumbnail.
  const minRowHeight = Math.max(
    documentTable.rowHeight,
    documentTable.thumbnail.height + documentInsets.cell
  );

  const thumbnail = documentTable.thumbnail;

  // One geometry for the whole Product column, measured from every Product's name — never row
  // by row. Centred per row, each row's block is as wide as its own name, so a Product with a
  // shorter name sets its thumbnail further right and the tiles step down the column. The
  // widest name instead sets the block for the column, the way the Customer Quote's Product
  // column sets it: every thumbnail starts on one left edge, every name centres in one text box.
  const productCell = centredTileColumn(
    doc,
    columns[1],
    documentInsets.cell,
    thumbnail,
    products.map((p, i) => [CELL_OF[1](p, i)])
  );

  for (let i = 0; i < products.length; i++) {
    const item = products[i];
    const status = productStatus(item.materials, item.is_available === 1);
    // A row withheld from sale is set in the muted ink, as it is today.
    const ink = item.is_available === 1 ? documentColours.textDark : documentColours.unavailableInk;

    // The width each cell is drawn at, so measurement and drawing cannot disagree.
    const drawnWidth = (column: number) =>
      column === 1 ? columns[1].w - thumbnailPad : columns[column].w - padX;

    let contentHeight = 0;
    for (let c = 0; c < CELL_OF.length; c++) {
      const cell = CELL_OF[c](item, i);
      doc.font(cell.font).fontSize(cell.size);
      contentHeight = Math.max(contentHeight, measureCellHeight(doc, cell.text, { width: drawnWidth(c) }));
    }
    // A row never grows taller than a page can hold: a Product with more Material Types than
    // fit is ellipsised inside the band rather than drawn off the bottom of the page.
    const rowHeight = rowHeightFor(
      Math.ceil(contentHeight) + documentInsets.cell,
      minRowHeight
    );

    if (!rowFitsOnPage(rowTop, rowHeight)) {
      doc.addPage();
      rowTop = drawTableHead(doc, documentContentTop, columns, documentInsets.cell);
    }

    const cellHeight = rowHeight - documentInsets.cell;

    // The Product cell is the thumbnail and the name, on the column's one geometry.
    drawThumbnail(
      doc,
      productCell.tileX,
      rowTop + (rowHeight - thumbnail.height) / 2,
      productImageBuffers[i]
    );

    for (let c = 0; c < CELL_OF.length; c++) {
      const cell = CELL_OF[c](item, i);
      const column = columns[c];
      doc.font(cell.font).fontSize(cell.size).fillColor(ink);
      drawCellText(
        doc,
        cell.text,
        c === 1 ? productCell.textX : column.x + documentInsets.cell,
        rowTop,
        rowHeight,
        {
          width: c === 1 ? productCell.textW : drawnWidth(c),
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
      productStatusLabel(status),
      columns[5].x + documentInsets.cell,
      rowTop,
      rowHeight,
      { width: columns[5].w - padX, align: columns[5].align, height: cellHeight, ellipsis: true }
    );

    drawRowBand(doc, rowTop, rowHeight, columns);
    rowTop += rowHeight;
  }

  return finishDocument(doc, { header });
}
