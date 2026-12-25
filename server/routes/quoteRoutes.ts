import { type Request, type Response, Router } from 'express';
import type { ChargeInput } from '../../shared/charge.ts';
import {
  resolveCopiedServiceLine,
  type CopiedServiceCatalog,
} from '../../shared/copiedServiceLine.ts';
import { DOWN_PAYMENT_PCTS } from '../../shared/downPayment.ts';
import { todayIsoDate } from '../../shared/format.ts';
import { archivedLineLevel, issuedQuoteLines } from '../../shared/issuedQuoteLines.ts';
import type { QuoteKind } from '../../shared/quoteKind.ts';
import {
  DEFAULT_QUOTE_STATUS,
  FINISHED_QUOTE_STATUS,
  parseQuoteStatus,
  QUOTE_STATUSES,
} from '../../shared/quoteStatus.ts';
import { offeredColors, quotableColors } from '../../shared/productColor.ts';
import { productStatus } from '../../shared/preview.ts';
import { SENIOR_DISCOUNT_PCTS } from '../../shared/seniorDiscount.ts';
import { resolveCopiedSize } from '../../shared/size.ts';
import { productUnit } from '../../shared/unit.ts';
import { type AuthenticatedRequest, requireAuth, requirePermission } from '../auth.ts';
import {
  copyCatalogImageToQuoteSnapshot,
  getColorIdsByProductId,
  getDb,
  getMaterialsByProductId,
  generateQuoteCode,
  type IssuedQuoteItemRow,
  type IssuedQuoteProductItemRow,
  type IssuedQuoteRow,
  type MetalColorRow,
  type MetalProductRow,
  removeImageFileIfUnused,
  type ServiceRow,
} from '../db.ts';
import {
  buildServiceQuotePdf,
  buildSingleQuotePdf,
  sendExport,
  type ExportQuotePayload,
  type ExportServiceQuotePayload,
  type QuoteDocumentHeader,
} from '../exports.ts';
import {
  parseIsoDate,
  parseOptionalCustomerAddress,
  parseOptionalCustomerName,
  parseOptionalPct,
  parseOptionalSellerName,
  parsePositiveInt,
  parseStrictIsoDate,
  quoteKindFromPayload,
  sendBufferDownload,
  validateAndBuildQuoteLines,
  validateAndBuildServiceQuoteLines,
  type ValidatedComponentLine,
  type ValidatedQuoteLine,
  type ValidatedServiceLine,
  ValidationError,
} from '../validation.ts';

// Returns a user-safe message for validation errors; logs and hides anything unexpected.
function errorMessageOrLog(err: unknown, fallback: string, logContext: string): string {
  if (err instanceof ValidationError) return err.message;
  console.error(logContext, err);
  return fallback;
}

/** Fetches one issued quote with its items, or null when missing. */
function getQuoteWithItems(
  id: number
): { quote: IssuedQuoteRow; items: IssuedQuoteItemRow[] } | null {
  const db = getDb();
  const quote = db.prepare('SELECT * FROM issued_quotes WHERE id = ?').get(id) as IssuedQuoteRow | undefined;
  if (!quote) return null;
  const items = db
    .prepare('SELECT * FROM issued_quote_items WHERE quote_id = ? ORDER BY id ASC')
    .all(id) as IssuedQuoteItemRow[];
  return { quote, items };
}

function queryIssuedQuotes(query: Request['query']): IssuedQuoteRow[] {
  const db = getDb();
  const search = typeof query.search === 'string' ? query.search.trim().slice(0, 120) : '';
  const dateFrom = typeof query.dateFrom === 'string' ? query.dateFrom.trim() : '';
  const dateTo = typeof query.dateTo === 'string' ? query.dateTo.trim() : '';
  const sortByRaw = typeof query.sortBy === 'string' ? query.sortBy : 'created_at';
  const sortDirRaw = typeof query.sortDir === 'string' ? query.sortDir.toUpperCase() : 'DESC';

  const sortColMap: Record<string, string> = {
    quote_number: 'quote_number',
    quote_date: 'quote_date',
    // The Completed Date sort gathers the rows with no date at the foot of the table in either
    // direction: the IS NULL flag orders first and always ascending, so the dated rows form one
    // sorted block and the undated ones sit beneath them whatever direction is chosen.
    finished_date: 'finished_date IS NULL, finished_date',
    customer_name: "COALESCE(customer_name, '')",
    total_cents: 'total_cents',
    created_at: 'created_at',
  };
  const orderCol = sortColMap[sortByRaw] ?? 'created_at';
  const orderDir = sortDirRaw === 'ASC' ? 'ASC' : 'DESC';

  const where: string[] = [];
  const params: unknown[] = [];

  if (search) {
    // Escape LIKE wildcards so user input cannot act as wildcards
    const escaped = search.replace(/[\\%_]/g, (m) => `\\${m}`);
    where.push("(quote_number LIKE ? ESCAPE '\\' OR COALESCE(customer_name, '') LIKE ? ESCAPE '\\')");
    params.push(`%${escaped}%`, `%${escaped}%`);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
    where.push('quote_date >= ?');
    params.push(dateFrom);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
    where.push('quote_date <= ?');
    params.push(dateTo);
  }

  const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  return db
    .prepare(`SELECT * FROM issued_quotes ${whereClause} ORDER BY ${orderCol} ${orderDir}, id DESC`)
    .all(...params) as IssuedQuoteRow[];
}

/**
 * What a draft's document states above its table, whichever kind of table it prints: the header
 * both quote documents wear, less the two values only the document itself supplies — a draft
 * prints `DRAFT` where an issued quote prints its number, and its Grand Total is the sum of the
 * rows it just priced. Read here once, so the two payloads cannot read the same form two ways.
 */
type DraftQuoteHeader = Omit<QuoteDocumentHeader, 'quote_number' | 'total_cents'>;

function draftQuoteHeader(body: Record<string, unknown>): DraftQuoteHeader {
  return {
    quote_date: parseIsoDate(body.quote_date),
    customer_name: parseOptionalCustomerName(body.customer_name),
    customer_address: parseOptionalCustomerAddress(body.customer_address),
    seller_name: parseOptionalSellerName(body.seller_name),
    down_payment_pct: parseOptionalPct(body.down_payment_pct, DOWN_PAYMENT_PCTS, 'Down Payment'),
    senior_discount_pct: parseOptionalPct(
      body.senior_discount_pct,
      SENIOR_DISCOUNT_PCTS,
      'Senior Discount'
    ),
    // An Empty invoice is exported with no billing figures: nothing on its Lines is priced,
    // and the document omits those figures — a Service Quote keeps in its Quantity column the
    // range it was quoted for (ADR-0027).
    empty_invoice:
      body.empty_invoice === true || body.empty_invoice === 'true',
  };
}

/** A draft Service Quote's document, built from the rows the form is holding. */
function buildDraftServicePayloadForExport(
  body: Record<string, unknown>,
  header: DraftQuoteHeader
): ExportServiceQuotePayload {
  const { items, totalCents } = validateAndBuildServiceQuoteLines(body.items, {
    requireAvailable: false,
    emptyInvoice: header.empty_invoice,
  });

  return {
    quote_number: 'DRAFT',
    quote_date: header.quote_date,
    customer_name: header.customer_name,
    customer_address: header.customer_address,
    seller_name: header.seller_name,
    down_payment_pct: header.down_payment_pct,
    senior_discount_pct: header.senior_discount_pct,
    empty_invoice: header.empty_invoice,
    total_cents: totalCents,
    // A Service Line prints as one row, with the goods a job uses beneath it: a Product at the
    // second level and its own parts a level below that, exactly as the archive reads them back
    // (ADR-0021). A measure-charged Line carries the range the picked Charge covers, written out
    // as issue writes it; an Each Line has none to carry.
    items: items.flatMap((line) => [
      {
        product_name: line.service_name,
        product_image_path: line.service_image_path,
        service_type: line.service_type,
        unit: line.unit,
        service_range: line.service_range,
        // The amount the Line bills per unit — an Each Service's Price, or the picked
        // Charge's — printed under its Type where the count multiplies it (ADR-0028).
        service_price_cents: line.price_cents,
        quantity: line.quantity,
        note: line.note,
        line_total_cents: line.line_total_cents,
        depth: 0,
        in_total: 1,
      },
      ...line.products.flatMap((good) => [
        {
          product_name: good.product_name,
          product_image_path: good.product_image_path,
          service_type: null,
          unit: good.unit,
          service_range: null,
          service_price_cents: null,
          quantity: good.quantity,
          note: null,
          line_total_cents: good.line_total_cents,
          depth: 1,
          in_total: good.in_total ? 1 : 0,
          material_type: good.material_type,
          width_in: good.width_in,
          gauge: good.gauge,
          length_ft: good.length_ft,
          color_name: good.color_name,
          color_hex: good.color_hex,
          product_price_per_lf_cents: good.product_price_per_lf_cents,
        },
        ...good.components.map((component) => ({
          product_name: component.product_name,
          product_image_path: component.product_image_path,
          service_type: null,
          unit: component.unit,
          service_range: null,
          service_price_cents: null,
          quantity: component.quantity,
          note: null,
          line_total_cents: component.line_total_cents,
          depth: 2,
          in_total: component.in_total ? 1 : 0,
          material_type: component.material_type,
          width_in: component.width_in,
          gauge: component.gauge,
          length_ft: component.length_ft,
          color_name: component.color_name,
          color_hex: component.color_hex,
          product_price_per_lf_cents: component.product_price_per_lf_cents,
        })),
      ]),
    ]),
  };
}

function buildDraftPayloadForExport(
  body: Record<string, unknown>,
  header: DraftQuoteHeader
): ExportQuotePayload {
  const { items, totalCents } = validateAndBuildQuoteLines(body.items, {
    requireAvailable: false,
    emptyInvoice: header.empty_invoice,
    kind: 'product',
  });

  // The draft document prints the same two-level table the issued one does: each Line's
  // Components follow it, whichever their Include in Price state, and only their charge differs.
  const rows: ExportQuotePayload['items'] = items.flatMap(({ components, ...line }) => [
    { ...line, component: false, in_total: 1 },
    ...components.map((component) => ({
      ...component,
      // A Component's Line carries no note (GLOSSARY).
      note: null,
      component: true,
      in_total: component.in_total ? 1 : 0,
    })),
  ]);

  return {
    quote_number: 'DRAFT',
    quote_date: header.quote_date,
    customer_name: header.customer_name,
    customer_address: header.customer_address,
    seller_name: header.seller_name,
    down_payment_pct: header.down_payment_pct,
    senior_discount_pct: header.senior_discount_pct,
    empty_invoice: header.empty_invoice,
    total_cents: totalCents,
    items: rows,
  };
}

export function createQuoteRouter(): Router {
  const router = Router();

  // Draft Quote Exports (before issuing)
  router.post(
    '/quotes/draft/export/pdf',
    requireAuth,
    requirePermission('customer_quote', 'exports'),
    async (req: Request, res: Response) => {
      try {
        const body = (req.body ?? {}) as Record<string, unknown>;
        // The kind the payload names is the table its document prints: one shape of row per
        // document, so a Service Quote is never laid out through a Product's columns (ADR-0021).
        const kind = quoteKindFromPayload(body.kind);
        const header = draftQuoteHeader(body);
        const buf =
          kind === 'service'
            ? await buildServiceQuotePdf(buildDraftServicePayloadForExport(body, header))
            : await buildSingleQuotePdf(buildDraftPayloadForExport(body, header));
        sendBufferDownload(res, 'application/pdf', 'AdelCo-Draft-Quote.pdf', buf);
      } catch (err) {
        res.status(400).json({ error: errorMessageOrLog(err, 'Export failed.', 'Draft quote PDF export failed:') });
      }
    }
  );

  // Issued Quotes Listing
  router.get('/quotes', requireAuth, requirePermission('issued_quotes_view'), (req: Request, res: Response) => {
    res.json(queryIssuedQuotes(req.query));
  });

  router.get('/quotes/:id', requireAuth, requirePermission('issued_quotes_view'), (req: Request, res: Response) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid quote ID.' });
      return;
    }
    const found = getQuoteWithItems(id);
    if (!found) {
      res.status(404).json({ error: 'Issued quote not found.' });
      return;
    }
    res.json(found);
  });

  router.post(
    '/quotes',
    requireAuth,
    requirePermission('customer_quote'),
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const kind = quoteKindFromPayload(req.body?.kind);
        const quoteDate = parseIsoDate(req.body?.quote_date);
        const customerName = parseOptionalCustomerName(req.body?.customer_name);
        const customerAddress = parseOptionalCustomerAddress(req.body?.customer_address);
        const sellerName = parseOptionalSellerName(req.body?.seller_name);
        const downPaymentPct = parseOptionalPct(
          req.body?.down_payment_pct,
          DOWN_PAYMENT_PCTS,
          'Down Payment'
        );
        const seniorDiscountPct = parseOptionalPct(
          req.body?.senior_discount_pct,
          SENIOR_DISCOUNT_PCTS,
          'Senior Discount'
        );
        // One kind of Line per quote, and each kind is read by the builder that knows its
        // columns: a Service's amount comes from the Service, a Product's from its Product
        // (ADR-0021).
        const reading = { requireAvailable: true, kind } as const;
        const itemsIn = req.body?.items;

        const db = getDb();
        const insertQuoteRow = db.prepare(
          'INSERT INTO issued_quotes (quote_number, quote_date, customer_name, customer_address, seller_name, down_payment_pct, senior_discount_pct, total_cents, status, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );

        // One table holds both kinds of Line, and `kind` says which a row is (ADR-0023): a
        // Service's rows leave the Product's columns null, and a Product's leave the Service's.
        const insertItem = db.prepare(`
          INSERT INTO issued_quote_items (
            quote_id, kind, source_product_id, source_color_id, source_service_id, service_type,
            service_price_cents, service_ceiling_qty, service_range,
            product_name, product_image_path, material_type, width_in, gauge, length_ft,
            color_name, color_hex,
            product_price_per_lf_cents, color_price_per_lf_cents, combined_price_per_lf_cents,
            unit, quantity, note, line_total_cents,
            parent_item_id, in_total
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        /**
         * Writes the quote's own row and the Lines it was priced from in one transaction, then
         * hands the quote back as the archive reads it.
         */
        const issue = (totalCents: number, writeLines: (quoteId: number) => void) =>
          db.transaction(() => {
            const quoteNumber = generateQuoteCode(db);
            const quoteInfo = insertQuoteRow.run(
              quoteNumber,
              quoteDate,
              customerName,
              customerAddress,
              sellerName,
              downPaymentPct,
              seniorDiscountPct,
              totalCents,
              // A quote is issued awaiting the customer's answer; the seller records the
              // outcome afterwards, from the Issued Quotes table.
              DEFAULT_QUOTE_STATUS,
              req.authUser?.username ?? null,
              new Date().toISOString()
            );
            const quoteId = Number(quoteInfo.lastInsertRowid);
            writeLines(quoteId);
            return getQuoteWithItems(quoteId)!;
          })();

        // A Component is written beneath the Line that carries it, in the order it was
        // built, with the Unit it was sold in and whether it was charged — so the archive
        // says what was supplied, including the parts nobody paid for (ADR-0006).
        const insertLine = (
          quoteId: number,
          line: ValidatedQuoteLine | ValidatedComponentLine,
          parentItemId: number | null,
          inTotal: number
        ): number => {
          const snapshotImagePath = copyCatalogImageToQuoteSnapshot(line.product_image_path);
          const info = insertItem.run(
            quoteId,
            'product',
            line.source_product_id,
            line.source_color_id,
            null,
            null,
            // The Service's own columns hold none of a Product's Line (ADR-0023).
            null,
            null,
            null,
            line.product_name,
            snapshotImagePath,
            line.material_type,
            line.width_in,
            line.gauge,
            line.length_ft,
            line.color_name,
            line.color_hex,
            line.product_price_per_lf_cents,
            line.color_price_per_lf_cents,
            line.combined_price_per_lf_cents,
            line.unit,
            line.quantity,
            line.note,
            line.line_total_cents,
            parentItemId,
            inTotal
          );
          return Number(info.lastInsertRowid);
        };

        /**
         * A Service's Line: its name and Type, the measure it charges by and the amount it
         * bills per unit, with the Service's Photo copied into the quote's own store so the
         * invoice outlives the catalog row (ADR-0023).
         */
        const insertServiceLine = (quoteId: number, line: ValidatedServiceLine): number => {
          const snapshotImagePath = copyCatalogImageToQuoteSnapshot(line.service_image_path);
          const info = insertItem.run(
            quoteId,
            'service',
            null,
            null,
            line.source_service_id,
            line.service_type,
            // The Service's amount stands in its own column: the Product's price columns are the
            // Product's, and a Line that bills in Each is not per foot of anything (ADR-0023).
            line.price_cents,
            // The Charge it was sold at, named by its ceiling, and the range written out at
            // issue, so editing the catalog cannot rewrite an old invoice (ADR-0022).
            line.ceiling_qty,
            line.service_range,
            line.service_name,
            snapshotImagePath,
            null,
            null,
            null,
            null,
            '',
            '',
            0,
            0,
            0,
            line.unit,
            line.quantity,
            line.note,
            line.line_total_cents,
            null,
            1
          );
          return Number(info.lastInsertRowid);
        };

        // The kind the payload names is the builder that reads it, so a Service Quote is never
        // written with a Product's columns, and the reverse.
        const result =
          kind === 'service'
            ? (() => {
                const { items, totalCents } = validateAndBuildServiceQuoteLines(
                  itemsIn,
                  reading
                );
                return issue(totalCents, (quoteId) => {
                  for (const line of items) {
                    const serviceItemId = insertServiceLine(quoteId, line);
                    // The goods the work uses are written beneath the Service that uses them,
                    // and their own parts beneath them: the archive keeps the three tiers the
                    // document prints (ADR-0021).
                    for (const good of line.products) {
                      const goodItemId = insertLine(
                        quoteId,
                        good,
                        serviceItemId,
                        good.in_total ? 1 : 0
                      );
                      for (const component of good.components) {
                        insertLine(
                          quoteId,
                          component,
                          goodItemId,
                          component.in_total ? 1 : 0
                        );
                      }
                    }
                  }
                });
              })()
            : (() => {
                const { items, totalCents } = validateAndBuildQuoteLines(itemsIn, reading);
                return issue(totalCents, (quoteId) => {
                  for (const item of items) {
                    // A Product's Line always counts; its Components count only when Include
                    // in Price.
                    const itemId = insertLine(quoteId, item, null, 1);
                    for (const component of item.components) {
                      insertLine(
                        quoteId,
                        component,
                        itemId,
                        component.in_total ? 1 : 0
                      );
                    }
                  }
                });
              })();

        res.status(201).json(result);
      } catch (err) {
        res.status(400).json({ error: errorMessageOrLog(err, 'Failed to issue quote.', 'Failed to issue quote:') });
      }
    }
  );

  router.post(
    '/quotes/:id/copy',
    requireAuth,
    requirePermission('issued_quotes_manage', 'customer_quote'),
    (req: Request, res: Response) => {
      const id = parsePositiveInt(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid quote ID.' });
        return;
      }
      const db = getDb();
      const quote = db.prepare('SELECT * FROM issued_quotes WHERE id = ?').get(id) as
        | IssuedQuoteRow
        | undefined;
      if (!quote) {
        res.status(404).json({ error: 'Issued quote not found.' });
        return;
      }

      // A copy restores the agreed terms, so a stored percentage the whitelist would
      // have refused is surfaced instead of being carried into the new draft.
      let downPaymentPct: number | null;
      let seniorDiscountPct: number | null;
      try {
        downPaymentPct = parseOptionalPct(quote.down_payment_pct, DOWN_PAYMENT_PCTS, 'Down Payment');
        seniorDiscountPct = parseOptionalPct(
          quote.senior_discount_pct,
          SENIOR_DISCOUNT_PCTS,
          'Senior Discount'
        );
      } catch (err) {
        res.status(400).json({ error: errorMessageOrLog(err, 'Failed to copy quote.', 'Failed to copy quote:') });
        return;
      }

      const oldItems = db
        .prepare('SELECT * FROM issued_quote_items WHERE quote_id = ? ORDER BY id ASC')
        .all(id) as IssuedQuoteItemRow[];

      // A quote holds one kind of row, so the archive itself says which kind of draft this copy
      // hands back (ADR-0021): a Service Quote stays one, and is never handed to the Product
      // table. An archive written before kinds existed reads as a Product Quote.
      const kind: QuoteKind = oldItems.some((row) => row.kind === 'service')
        ? 'service'
        : 'product';

      const getProd = db.prepare('SELECT * FROM metal_products WHERE id = ?');
      const getColor = db.prepare('SELECT * FROM metal_colors WHERE id = ?');
      // What a Product declares today: the copy reads it before it carries a part over.
      const getDeclaredComponents = db.prepare(
        'SELECT component_product_id FROM product_components WHERE parent_product_id = ? ORDER BY sort_order ASC, id ASC'
      );
      const materialsByProduct = getMaterialsByProductId(db);
      // Colors are the Product's own (ADR-0009): a copied Line comes back with one only when
      // its Product still offers it, and a Product offering none comes back with none.
      const catalogColors = db
        .prepare('SELECT * FROM metal_colors ORDER BY sort_order ASC, id ASC')
        .all() as MetalColorRow[];
      const colorIdsByProduct = getColorIdsByProductId(db);

      /** Re-reads one archived Line against the catalog as it stands now. */
      const resolveArchived = (old: IssuedQuoteItemRow) => {
        const prod = old.source_product_id
          ? (getProd.get(old.source_product_id) as MetalProductRow | undefined)
          : undefined;
        const color = old.source_color_id
          ? (getColor.get(old.source_color_id) as MetalColorRow | undefined)
          : undefined;

        const materials = prod ? (materialsByProduct.get(prod.id) ?? []) : [];
        // The copy asks the same question the Line pricer does: a Product with no Material Types
        // is a Preview, and a Preview cannot be quoted however much stock it has (ADR-0002).
        // Calling it ok here handed the draft a Line the issue endpoint then refused.
        const status = prod ? productStatus(materials, prod.is_available === 1) : null;
        const productOk = status === 'available';
        const colorChoice = prod
          ? { all_colors: prod.all_colors, color_ids: colorIdsByProduct.get(prod.id) ?? [] }
          : null;
        const offered = colorChoice ? offeredColors(colorChoice, catalogColors) : [];
        // A Product that offers Colors and has none Available sells nothing a Line could carry,
        // so a Line that still names it comes back flagged rather than looking ready: the
        // Product is Available itself, which is why the catalog filter alone says "ok".
        const noAvailableColors = Boolean(
          colorChoice &&
            offered.length > 0 &&
            quotableColors(colorChoice, catalogColors).length === 0
        );
        // A Product that offers no Colors carries none, so its Line has nothing to re-resolve;
        // one that offers Colors keeps only a Color still on offer and still sold.
        const colorOk =
          offered.length === 0
            ? color === undefined
            : Boolean(color && color.is_available === 1 && offered.some((o) => o.id === color.id));

        // Re-resolve the line's Size against the Material Type's current Sizes: the
        // matching Size where it still exists, otherwise a `deleted` flag carrying the
        // old label so the draft asks for a replacement.
        const materialTypeName = (old.material_type ?? '').trim();
        const material = materials.find((m) => m.name === materialTypeName) ?? null;
        const size = resolveCopiedSize(material, {
          gauge: old.gauge,
          width_in: old.width_in,
          length_ft: old.length_ft,
        });

        return {
          // The draft keeps the link while the catalog still holds the Product: a Preview is
          // incomplete rather than gone, and the row must name it to say why it cannot be priced.
          product_id: prod && status !== 'unavailable' ? prod.id : null,
          material_type: old.material_type ?? '',
          sizeResolution: size,
          color_id: colorOk && color ? color.id : null,
          // The quantity travels, but no Unit does: a draft Line bills in the Unit its Product
          // sells in today, so a Product that changed how it sells is not grandfathered into
          // the measure it was issued in (ADR-0011). A Product that has since become Fixed
          // Price has no quantity to carry, so the Line comes back without one.
          quantity: prod && productUnit(prod) === null ? null : old.quantity,
          note: old.note ?? '',
          productIssue: !prod
            ? 'deleted'
            : !productOk
              ? 'unavailable'
              : noAvailableColors
                ? 'no-colors'
                : null,
          // A Product with no Color to sell leaves nothing to re-resolve, so the Line is not
          // also told to pick one: the Product's own sentence is the whole answer (ADR-0013).
          colorIssue: noAvailableColors ? null : colorOk ? null : color ? 'unavailable' : 'deleted',
          fallbackProductName: old.product_name,
          fallbackColorName: old.color_name,
          fallbackColorHex: old.color_hex,
        };
      };

      /** The parts the copy left out, by the name they were sold under. */
      const droppedComponents: string[] = [];

      /**
       * One Component of a copied Line: its own choices, and whether it was charged — or null
       * when the catalog could sell it but the Product it is copied under has stopped declaring
       * it. A part is a part because the catalog declares it (ADR-0005), so a copy leaves such
       * a one out and names it. A part with a problem of its own — gone, withheld, a Preview,
       * or offered in no sellable Color — is kept and flagged instead: the seller has to know
       * what the customer bought, and what to replace.
       */
      const draftComponent = (old: IssuedQuoteItemRow, declared: ReadonlySet<number>) => {
        const resolved = resolveArchived(old);
        if (resolved.productIssue === null && !declared.has(old.source_product_id ?? -1)) {
          droppedComponents.push(old.product_name);
          return null;
        }
        return {
          product_id: resolved.product_id,
          material_type: resolved.material_type,
          // A Component's row chooses its Size outright rather than resolving a flag, so it
          // keeps the id the catalog still sells; one it has dropped leaves the row asking.
          size_id: resolved.sizeResolution.size_id,
          color_id: resolved.color_id,
          quantity: resolved.quantity,
          // Whether the Component was charged travels: one supplied free comes back free.
          in_total: old.in_total === 1,
          // What the catalog said at copy time, so a part withheld rather than deleted still
          // reads as Unavailable in the draft instead of gone.
          productIssue: resolved.productIssue,
          fallbackProductName: resolved.fallbackProductName,
          fallbackColorName: resolved.fallbackColorName,
        };
      };

      type DraftComponent = NonNullable<ReturnType<typeof draftComponent>>;

      /** What a Product declares today, read for the Product a row stands beneath. */
      const declaredComponents = (productId: number | null): ReadonlySet<number> =>
        new Set(
          (
            getDeclaredComponents.all(productId) as Array<{
              component_product_id: number;
            }>
          ).map((declaration) => declaration.component_product_id)
        );

      /**
       * The draft is rebuilt in the archive's own shape: a kit never comes back as loose Lines.
       * A Component its Product still declares travels, and so does one whose Product is gone,
       * withdrawn or emptied into a Preview — the draft flags those for replacement rather than
       * quietly shrinking what the customer has. One the catalog has stopped declaring for a
       * Product it still sells is left out instead, and named in `dropped_components`.
       */
      const draftProductItem = (item: IssuedQuoteItemRow, components: IssuedQuoteItemRow[]) => {
        const declared = declaredComponents(item.source_product_id);
        return {
          kind: 'product' as const,
          ...resolveArchived(item),
          components: components
            .map((component) => draftComponent(component, declared))
            .filter((component): component is DraftComponent => component !== null),
        };
      };

      /** The rows written beneath one row of the archive: a Service's goods, or a good's parts. */
      const childrenByParent = new Map<number, IssuedQuoteItemRow[]>();
      for (const row of oldItems) {
        if (row.parent_item_id === null) continue;
        const siblings = childrenByParent.get(row.parent_item_id);
        if (siblings) siblings.push(row);
        else childrenByParent.set(row.parent_item_id, [row]);
      }
      const childrenOf = (id: number): IssuedQuoteItemRow[] => childrenByParent.get(id) ?? [];

      // The Services as the catalog holds them now, and the Charges each bills by: what a
      // Service Line is re-read against, exactly as a Product Line is (ADR-0003).
      const getService = db.prepare('SELECT * FROM services WHERE id = ?');
      const getServiceCharges = db.prepare(
        'SELECT ceiling_qty, price_cents FROM service_charges WHERE service_id = ? ORDER BY sort_order ASC, id ASC'
      );
      const catalogService = (serviceId: number | null): CopiedServiceCatalog | null => {
        if (serviceId === null) return null;
        const service = getService.get(serviceId) as ServiceRow | undefined;
        if (!service) return null;
        return {
          unit: service.unit,
          price_cents: service.price_cents,
          charges: getServiceCharges.all(service.id) as ChargeInput[],
          is_available: service.is_available === 1,
        };
      };

      /**
       * One good beneath a Service: a Product Line's own choices, re-read from the catalog as a
       * Product Quote's row is, and the one thing a Line of its own never states — whether its
       * cost sits inside the Service's amount (GLOSSARY: Include in Price). A Service declares
       * no goods, so any good the archive holds travels; only its parts can be left out.
       */
      const draftGood = (old: IssuedQuoteItemRow) => {
        const declared = declaredComponents(old.source_product_id);
        // A good carries no note of its own, so none travels into the row the window edits.
        const { note: _note, ...resolved } = resolveArchived(old);
        return {
          ...resolved,
          // Whether the good was charged travels: one carried inside the amount comes back so.
          in_total: old.in_total === 1,
          components: childrenOf(old.id)
            .map((component) => draftComponent(component, declared))
            .filter((component): component is DraftComponent => component !== null),
        };
      };

      /**
       * One archived Service Line read against the catalog as it stands: the Service by its own
       * identity and the Charge by its ceiling, so a repeat job costs what the catalog says
       * today rather than what the invoice said (ADR-0003, ADR-0022). What could not be re-read
       * is kept and flagged, never quietly dropped, so the seller fixes the row before the
       * customer reads it.
       */
      const draftServiceItem = (old: IssuedQuoteItemRow) => ({
        kind: 'service' as const,
        ...resolveCopiedServiceLine(old, catalogService(old.source_service_id)),
        note: old.note ?? '',
        // The name the row was sold under, for a Service the catalog has since lost.
        fallbackServiceName: old.product_name,
        // The goods the work uses, each with the parts its own Product declares beneath it, so
        // the three tiers the archive kept come back as the tree they were built as.
        products: childrenOf(old.id).map(draftGood),
      });

      // The archive rebuilt as the draft it came from: every top row read by its own kind, with
      // whatever hung beneath it — the Services a job was quoted as, or the Products it sold.
      const draftItems = issuedQuoteLines(oldItems).map(({ item, components }) =>
        item.kind === 'service' ? draftServiceItem(item) : draftProductItem(item, components)
      );

      res.json({
        // The copy is the same kind as the quote it came from: a Service Quote stays one.
        kind,
        customer_name: quote.customer_name ?? '',
        customer_address: quote.customer_address ?? '',
        seller_name: quote.seller_name ?? '',
        down_payment_pct: downPaymentPct,
        senior_discount_pct: seniorDiscountPct,
        // A copy is a new quote, so it carries the day it was started on — the workstation's.
        quote_date: todayIsoDate(),
        source_quote_number: quote.quote_number,
        items: draftItems,
        // What the copy left out, so a part never disappears without the seller being told.
        dropped_components: droppedComponents,
      });
    }
  );

  // The outcome the seller records as the customer answers, written on the quote's own row:
  // the snapshot beneath it never changes, so an issued quote stays the record of what was
  // offered while its Status says what became of it.
  router.patch(
    '/quotes/:id/status',
    requireAuth,
    requirePermission('issued_quotes_manage'),
    (req: Request, res: Response) => {
      const id = parsePositiveInt(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid quote ID.' });
        return;
      }
      // Read strictly, as the availability switch is: a body that states something a Status
      // cannot carry is refused rather than coerced, so a near-miss can never write a state
      // the table cannot show.
      const status = parseQuoteStatus(req.body?.status);
      if (status === null) {
        res.status(400).json({
          error: `status must be one of: ${QUOTE_STATUSES.join(', ')}.`,
        });
        return;
      }
      const db = getDb();
      const existing = db
        .prepare('SELECT id, status, finished_date FROM issued_quotes WHERE id = ?')
        .get(id) as Pick<IssuedQuoteRow, 'id' | 'status' | 'finished_date'> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Issued quote not found.' });
        return;
      }
      // The Completed Date follows the Status. Marking a quote Finished writes the day the
      // work was done — today, the moment the seller records it — and any other Status takes
      // the date back out, a quote not Finished having no day the work was done. Re-marking a
      // quote already Finished leaves its date alone, so a date the seller corrected by hand
      // is never clobbered by the same answer written twice.
      const finishedDate =
        status === FINISHED_QUOTE_STATUS
          ? existing.status === FINISHED_QUOTE_STATUS
            ? existing.finished_date
            : todayIsoDate()
          : null;
      db.prepare('UPDATE issued_quotes SET status = ?, finished_date = ? WHERE id = ?').run(
        status,
        finishedDate,
        id
      );
      // The row answers whole, as the availability switch does, so the table takes it as-is.
      res.json(db.prepare('SELECT * FROM issued_quotes WHERE id = ?').get(id));
    }
  );

  // The day the work was done, corrected by hand: the seller marks a quote Finished and the
  // Status writes today's date, but the work may have ended on another day, so the date is
  // editable in place from the Issued Quotes table. It belongs to the Finished Status alone —
  // a quote still awaiting an answer has no day the work was done — and is read strictly, so
  // a near-miss can never write a day the table cannot show.
  router.patch(
    '/quotes/:id/finished-date',
    requireAuth,
    requirePermission('issued_quotes_manage'),
    (req: Request, res: Response) => {
      const id = parsePositiveInt(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid quote ID.' });
        return;
      }
      let finishedDate: string;
      try {
        finishedDate = parseStrictIsoDate(req.body?.finished_date, 'Completed date');
      } catch (err) {
        res
          .status(400)
          .json({ error: errorMessageOrLog(err, 'Invalid completed date.', 'Completed date write failed:') });
        return;
      }
      const db = getDb();
      const existing = db
        .prepare('SELECT id, status FROM issued_quotes WHERE id = ?')
        .get(id) as Pick<IssuedQuoteRow, 'id' | 'status'> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Issued quote not found.' });
        return;
      }
      if (existing.status !== FINISHED_QUOTE_STATUS) {
        res.status(400).json({
          error: 'A completed date can be set only on a quote whose status is Finished.',
        });
        return;
      }
      db.prepare('UPDATE issued_quotes SET finished_date = ? WHERE id = ?').run(finishedDate, id);
      // The row answers whole, as the status write does, so the table takes it as-is.
      res.json(db.prepare('SELECT * FROM issued_quotes WHERE id = ?').get(id));
    }
  );

  router.delete(
    '/quotes/:id',
    requireAuth,
    requirePermission('issued_quotes_manage'),
    (req: Request, res: Response) => {
      const id = parsePositiveInt(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid quote ID.' });
        return;
      }
      const db = getDb();
      const existing = db.prepare('SELECT * FROM issued_quotes WHERE id = ?').get(id);
      if (!existing) {
        res.status(404).json({ error: 'Issued quote not found.' });
        return;
      }

      // The quote's row and its Lines (taken by the cascade) go in one transaction: a failure
      // partway through leaves the quote exactly as it was. The photo paths are read before the
      // delete so the cleanup after the commit knows what to sweep; the cleanup itself is
      // best-effort — a file that cannot be removed is housekeeping, not a reason to undo.
      const items = db
        .prepare('SELECT product_image_path FROM issued_quote_items WHERE quote_id = ?')
        .all(id) as Array<{ product_image_path: string | null }>;

      db.transaction(() => {
        db.prepare('DELETE FROM issued_quotes WHERE id = ?').run(id);
      })();
      for (const item of items) {
        removeImageFileIfUnused(item.product_image_path);
      }

      res.json({ deleted: true });
    }
  );

  router.get(
    '/quotes/:id/export/pdf',
    requireAuth,
    requirePermission('issued_quotes_view', 'exports'),
    (req: Request, res: Response) => {
      const id = parsePositiveInt(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid quote ID.' });
        return;
      }
      const found = getQuoteWithItems(id);
      if (!found) {
        res.status(404).json({ error: 'Quote not found.' });
        return;
      }
      const { quote, items } = found;
      // One kind of row per quote, and each kind has a document of its own (ADR-0021): the
      // archive names the kind, so the door that prints one knows which table to lay out.
      const payloadHeader = {
        quote_number: quote.quote_number,
        quote_date: quote.quote_date,
        customer_name: quote.customer_name,
        customer_address: quote.customer_address,
        seller_name: quote.seller_name,
        down_payment_pct: quote.down_payment_pct ?? null,
        senior_discount_pct: quote.senior_discount_pct ?? null,
        total_cents: quote.total_cents,
      };
      if (items.some((row) => row.kind === 'service')) {
        // The archive says which row hangs off which, and a good's level depends on what it
        // hangs from: a Product beneath a Service, or a Component beneath that Product.
        const itemById = new Map(items.map((row) => [row.id, row]));
        const parentOf = (row: (typeof items)[number]) =>
          row.parent_item_id === null ? null : itemById.get(row.parent_item_id) ?? null;
        const payload: ExportServiceQuotePayload = {
          ...payloadHeader,
          // Every row the archive kept, at the level its own kind and parent link put it: the
          // Services it opened, and the goods they carried. Nothing is dropped, so a good whose
          // Service is gone still prints where it was sold. An Each Service's amount is its
          // Price and holds no Charges, so no range prints for it.
          items: items.map((row) => {
            const depth = archivedLineLevel(row, parentOf(row));
            return {
              product_name: row.product_name,
              product_image_path: row.product_image_path,
              service_type: row.service_type,
              unit: row.unit,
              service_range: row.service_range,
              // A Service Line prints the amount it bills per unit under its Type where the
              // count multiplies it (ADR-0028); a good's row leaves the Service's columns null.
              service_price_cents: depth === 0 ? row.service_price_cents : null,
              quantity: row.quantity,
              note: row.note,
              line_total_cents: row.line_total_cents,
              depth,
              in_total: row.in_total,
              material_type: row.material_type,
              width_in: row.width_in,
              gauge: row.gauge,
              length_ft: row.length_ft,
              color_name: row.color_name,
              color_hex: row.color_hex,
              // A nested good prints its Price per Unit under its spec; a Service Line prints
              // its own amount per unit from `service_price_cents` above.
              product_price_per_lf_cents: depth > 0 ? row.product_price_per_lf_cents : null,
            };
          }),
        };
        void sendExport(res, 'application/pdf', `AdelCo-Quote-${quote.quote_number}.pdf`, () =>
          buildServiceQuotePdf(payload)
        );
        return;
      }
      const productItems = items.filter(
        (row): row is IssuedQuoteProductItemRow => row.kind === 'product'
      );
      const payload: ExportQuotePayload = {
        ...payloadHeader,
        // The snapshot keeps every Component beneath the Line that carried it, charged or not;
        // the document prints the tree it stored (ADR-0006).
        items: productItems.map((row) => ({ ...row, component: row.parent_item_id !== null })),
      };
      void sendExport(res, 'application/pdf', `AdelCo-Quote-${quote.quote_number}.pdf`, () =>
        buildSingleQuotePdf(payload)
      );
    }
  );

  return router;
}
