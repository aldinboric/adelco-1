/**
 * The Issued Quotes register: one row per issued quote, drawn on the same visual language as
 * the catalogs and the quote — the shared lockup with the generated date in the header's
 * identifier slot, the shared head band and hairlines at the shared inset, and the one totals
 * bar that closes every document with a total.
 *
 * Nothing reported moves: the same rows, in the order the route sorted them, the same
 * figures, and the same register total. Only how they are set has changed.
 */

import { formatCAD, todayIsoDate } from '../shared/format.ts';
import {
  contentWidth,
  documentColours,
  documentFonts,
  documentInsets,
  documentPage,
  documentSizes,
  documentTable,
} from '../shared/documentStyle.ts';
import type { IssuedQuoteRow } from './db.ts';
import {
  createDocument,
  drawCellText,
  drawDocumentHeader,
  drawRowBand,
  drawTableHead,
  drawTotalsBar,
  finishDocument,
  fitColumns,
  rowFitsOnPage,
  totalsBarHeight,
  type DocumentColumn,
  type DocumentTotalsBar,
} from './pdfDocument.ts';

const HEADER_TITLE = 'Issued Quotes Register';

/** What one row prints in one column, and the ink it is set in. */
interface RegisterCell {
  text: string;
  ink: string;
}

/**
 * One column of the register: what it prints, how it is set, and how wide it may become. The
 * family and size sit on the column because every row of a column is set the same way, which
 * is what lets the fitter measure a column in exactly the face that draws it.
 */
interface RegisterColumn {
  label: string;
  align: DocumentColumn['align'];
  /** Width below which the column is never shrunk. */
  minW: number;
  font: string;
  size: number;
  cell: (quote: IssuedQuoteRow) => RegisterCell;
}

/** The register's four columns, in the order it prints them. */
const COLUMNS: RegisterColumn[] = [
  {
    label: 'Quote Number',
    align: 'center',
    minW: 90,
    font: documentFonts.mono,
    size: documentSizes.money,
    // The quote number keeps the identifier treatment it has always carried here.
    cell: (quote) => ({ text: quote.quote_number, ink: documentColours.brandBlue }),
  },
  {
    label: 'Date',
    align: 'center',
    minW: 70,
    font: documentFonts.mono,
    size: documentSizes.money,
    cell: (quote) => ({ text: quote.quote_date, ink: documentColours.textDark }),
  },
  {
    label: 'Customer',
    align: 'center',
    minW: 90,
    font: documentFonts.body,
    size: documentSizes.tableBody,
    // A quote issued without a customer is a walk-in: the register prints a dash, as it always has.
    cell: (quote) => ({ text: quote.customer_name || '—', ink: documentColours.textDark }),
  },
  {
    label: 'Total (CAD)',
    align: 'center',
    minW: 80,
    font: documentFonts.mono,
    size: documentSizes.money,
    cell: (quote) => ({ text: formatCAD(quote.total_cents), ink: documentColours.brandGreen }),
  },
];

export async function buildIssuedQuotesPdf(quotes: IssuedQuoteRow[]): Promise<Buffer> {
  const doc = createDocument();
  const y = await drawDocumentHeader(doc, {
    title: HEADER_TITLE,
    // The register carries no identifier of its own, so its generated date takes that slot.
    identifier: `Generated: ${todayIsoDate()}`,
  });

  const padX = documentInsets.cell * 2;
  const columns = fitColumns(
    doc,
    contentWidth(),
    COLUMNS.map((column) => ({
      label: column.label,
      align: column.align,
      minW: column.minW,
      padX,
      headerFont: documentFonts.bodySemibold,
      headerSize: documentSizes.tableHeadLabel,
      cells: quotes.map((quote) => ({
        text: column.cell(quote).text,
        font: column.font,
        size: column.size,
      })),
    }))
  );

  const drawHead = (topY: number) => drawTableHead(doc, topY, columns, documentInsets.cell);

  let rowTop = drawHead(y);
  const rowHeight = documentTable.rowHeight;

  // The register's total, drawn by the one bar that draws every document's total: the summary
  // on its left carries how many quotes were added up, the green ink on its right the total.
  // The bar closes the table, so its height is reserved together with the last row: a break
  // never separates the two.
  const sumCents = quotes.reduce((sum, quote) => sum + quote.total_cents, 0);
  const bar: DocumentTotalsBar = {
    summary: `${quotes.length} issued quote(s)`,
    lines: [{ label: 'Register Total (CAD)', amountCents: sumCents }],
  };
  const barHeight = totalsBarHeight(bar);

  quotes.forEach((quote, i) => {
    const isLastRow = i === quotes.length - 1;
    if (!rowFitsOnPage(rowTop, rowHeight + (isLastRow ? barHeight : 0))) {
      doc.addPage();
      rowTop = drawHead(documentPage.margin);
    }

    // One white row band per quote, held by hairlines: no striping, no fill.
    COLUMNS.forEach((column, i) => {
      const cell = column.cell(quote);
      doc.font(column.font).fontSize(column.size).fillColor(cell.ink);
      drawCellText(doc, cell.text, columns[i].x + documentInsets.cell, rowTop, rowHeight, {
        width: columns[i].w - padX,
        height: rowHeight - documentInsets.cell,
        align: column.align,
        ellipsis: true,
      });
    });

    drawRowBand(doc, rowTop, rowHeight, columns);
    rowTop += rowHeight;
  });

  // The bar splits where the second-to-last column starts, as the quote's does.
  drawTotalsBar(doc, bar, rowTop);

  return finishDocument(doc);
}
