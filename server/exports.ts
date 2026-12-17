/**
 * The export surface the routes call: one function per document, each drawn by its own
 * builder on the shared document style in `shared/documentStyle.ts` through the primitives
 * in `pdfDocument.ts` — and the one response that hands a document to the browser.
 *
 * Nothing is drawn here, and no colour, family or size is declared here: an export that
 * needed its own would be the fifth style this effort exists to prevent.
 */

import type { Response } from 'express';
import { sendBufferDownload } from './validation.ts';

// ----------------------------------------------------------------------------
// 1. METAL COLORS — drawn by pdfColorsCatalog.ts on the shared document style.
// ----------------------------------------------------------------------------

export { buildColorsPdf } from './pdfColorsCatalog.ts';

// ----------------------------------------------------------------------------
// 2. METAL PRODUCTS — drawn by pdfProductsCatalog.ts on the shared document style.
// ----------------------------------------------------------------------------

export { buildProductsPdf } from './pdfProductsCatalog.ts';

// ----------------------------------------------------------------------------
// 3. SERVICES — drawn by pdfServicesCatalog.ts on the shared document style.
// ----------------------------------------------------------------------------

export { buildServicesPdf } from './pdfServicesCatalog.ts';

// ----------------------------------------------------------------------------
// 4. SINGLE QUOTE (DRAFT OR ISSUED) — drawn by pdfQuote.ts on the shared document
//    style. The same builder renders a draft export and an issued quote, and the
//    sheet both kinds of quote open on is the one pdfQuote.ts declares.
// ----------------------------------------------------------------------------

export {
  buildSingleQuotePdf,
  type ExportQuotePayload,
  type QuoteDocumentHeader,
} from './pdfQuote.ts';

// ----------------------------------------------------------------------------
// 5. SINGLE SERVICE QUOTE (DRAFT OR ISSUED) — drawn by pdfServiceQuote.ts on the
//    same sheet: the seven columns a Service Line answers to, with the goods the
//    work uses under it.
// ----------------------------------------------------------------------------

export {
  buildServiceQuotePdf,
  type ExportServiceQuoteItem,
  type ExportServiceQuotePayload,
} from './pdfServiceQuote.ts';

/**
 * Runs an async export builder and hands the document to the browser as a download.
 * A builder that fails answers a 500 in a sentence the reader can act on, and never leaks
 * the failure's own words — the failure is logged where it belongs.
 */
export async function sendExport(
  res: Response,
  contentType: string,
  filename: string,
  build: () => Promise<Buffer>
): Promise<void> {
  try {
    sendBufferDownload(res, contentType, filename, await build());
  } catch (err) {
    console.error(`Export ${filename} failed:`, err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Export failed. Please try again.' });
    }
  }
}
