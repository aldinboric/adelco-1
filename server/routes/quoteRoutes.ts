import { type Request, type Response, Router } from 'express';
import { DOWN_PAYMENT_PCTS } from '../../shared/downPayment.ts';
import { todayIsoDate } from '../../shared/format.ts';
import { SENIOR_DISCOUNT_PCTS } from '../../shared/seniorDiscount.ts';
import { issuedQuoteLines } from '../../shared/issuedQuoteLines.ts';
import { offeredColors, quotableColors } from '../../shared/productColor.ts';
import { productStatus } from '../../shared/preview.ts';
import { resolveCopiedSize } from '../../shared/size.ts';
import { productUnit } from '../../shared/unit.ts';
import { type AuthenticatedRequest, requireAuth, requirePermission } from '../auth.ts';
import {
  copyProductImageToQuoteSnapshot,
  getColorIdsByProductId,
  getDb,
  getMaterialsByProductId,
  getNextQuoteNumber,
  type IssuedQuoteItemRow,
  type IssuedQuoteRow,
  type MetalColorRow,
  type MetalProductRow,
  removeImageFileIfUnused,
} from '../db.ts';
import { buildSingleQuotePdf, type ExportQuotePayload } from '../exports.ts';
import {
  parseIsoDate,
  parseOptionalCustomerAddress,
  parseOptionalCustomerName,
  parseOptionalPct,
  parseOptionalSellerName,
  parsePositiveInt,
  sendBufferDownload,
  validateAndBuildQuoteLines,
  type ValidatedComponentLine,
  type ValidatedQuoteLine,
  ValidationError,
} from '../validation.ts';

// Returns a user-safe message for validation errors; logs and hides anything unexpected.
function errorMessageOrLog(err: unknown, fallback: string, logContext: string): string {
  if (err instanceof ValidationError) return err.message;
  console.error(logContext, err);
  return fallback;
}

/** Runs an async export builder and converts failures into a clean 500 JSON. */
async function sendExport(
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

function buildDraftPayloadForExport(body: Record<string, unknown>): ExportQuotePayload {
  const quoteDate = parseIsoDate(body.quote_date);
  const customerName = parseOptionalCustomerName(body.customer_name);
  const customerAddress = parseOptionalCustomerAddress(body.customer_address);
  const sellerName = parseOptionalSellerName(body.seller_name);
  const downPaymentPct = parseOptionalPct(body.down_payment_pct, DOWN_PAYMENT_PCTS, 'Down Payment');
  const seniorDiscountPct = parseOptionalPct(
    body.senior_discount_pct,
    SENIOR_DISCOUNT_PCTS,
    'Senior Discount'
  );
  // A quote that records no quantity and no note is exported as one: nothing on its Lines is
  // priced, and the document prints its Quantity, Notes and Total Price columns empty.
  const withoutQuantityAndNotes =
    body.without_quantity_and_notes === true || body.without_quantity_and_notes === 'true';
  const { items, totalCents } = validateAndBuildQuoteLines(body.items, {
    requireAvailable: false,
    withoutQuantityAndNotes,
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
    quote_date: quoteDate,
    customer_name: customerName,
    customer_address: customerAddress,
    seller_name: sellerName,
    down_payment_pct: downPaymentPct,
    senior_discount_pct: seniorDiscountPct,
    without_quantity_and_notes: withoutQuantityAndNotes,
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
        const payload = buildDraftPayloadForExport(req.body ?? {});
        const buf = await buildSingleQuotePdf(payload);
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
        const { items: validatedItems, totalCents } = validateAndBuildQuoteLines(req.body?.items, {
          requireAvailable: true,
        });

        const db = getDb();
        const result = db.transaction(() => {
          const quoteNumber = getNextQuoteNumber(db, quoteDate);
          const now = new Date().toISOString();

          const quoteInfo = db
            .prepare(
              'INSERT INTO issued_quotes (quote_number, quote_date, customer_name, customer_address, seller_name, down_payment_pct, senior_discount_pct, total_cents, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            )
            .run(
              quoteNumber,
              quoteDate,
              customerName,
              customerAddress,
              sellerName,
              downPaymentPct,
              seniorDiscountPct,
              totalCents,
              req.authUser?.username ?? null,
              now
            );

          const quoteId = Number(quoteInfo.lastInsertRowid);
          const insertItem = db.prepare(`
            INSERT INTO issued_quote_items (
              quote_id, source_product_id, source_color_id,
              product_name, product_image_path, material_type, width_in, gauge, length_ft,
              color_name, color_hex,
              product_price_per_lf_cents, color_price_per_lf_cents, combined_price_per_lf_cents,
              unit, quantity, note, line_total_cents,
              parent_item_id, in_total
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);

          // A Component is written beneath the Line that carries it, in the order it was
          // built, with the Unit it was sold in and whether it was charged — so the archive
          // says what was supplied, including the parts nobody paid for (ADR-0006).
          const insertLine = (
            line: ValidatedQuoteLine | ValidatedComponentLine,
            parentItemId: number | null,
            inTotal: number
          ): number => {
            const snapshotImagePath = copyProductImageToQuoteSnapshot(line.product_image_path);
            const info = insertItem.run(
              quoteId,
              line.source_product_id,
              line.source_color_id,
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

          for (const item of validatedItems) {
            // A Product's Line always counts; its Components count only when Include in Price.
            const itemId = insertLine(item, null, 1);
            for (const component of item.components) {
              insertLine(component, itemId, component.in_total ? 1 : 0);
            }
          }

          return getQuoteWithItems(quoteId)!;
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

      // The draft is rebuilt in the archive's own shape: a kit never comes back as loose Lines.
      // A Component its Product still declares travels, and so does one whose Product is gone,
      // withdrawn or emptied into a Preview — the draft flags those for replacement rather than
      // quietly shrinking what the customer has. One the catalog has stopped declaring for a
      // Product it still sells is left out instead, and named in `dropped_components`.
      const draftItems = issuedQuoteLines(oldItems).map(({ item, components }) => {
        const declared = new Set(
          (
            getDeclaredComponents.all(item.source_product_id) as Array<{
              component_product_id: number;
            }>
          ).map((declaration) => declaration.component_product_id)
        );
        return {
          ...resolveArchived(item),
          components: components
            .map((component) => draftComponent(component, declared))
            .filter((component): component is DraftComponent => component !== null),
        };
      });

      res.json({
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

      const items = db
        .prepare('SELECT product_image_path FROM issued_quote_items WHERE quote_id = ?')
        .all(id) as Array<{ product_image_path: string | null }>;

      db.prepare('DELETE FROM issued_quotes WHERE id = ?').run(id);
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
      const payload: ExportQuotePayload = {
        quote_number: quote.quote_number,
        quote_date: quote.quote_date,
        customer_name: quote.customer_name,
        customer_address: quote.customer_address,
        seller_name: quote.seller_name,
        down_payment_pct: quote.down_payment_pct ?? null,
        senior_discount_pct: quote.senior_discount_pct ?? null,
        total_cents: quote.total_cents,
        // The snapshot keeps every Component beneath the Line that carried it, charged or not;
        // the document prints the tree it stored (ADR-0006).
        items: items.map((row) => ({ ...row, component: row.parent_item_id !== null })),
      };
      void sendExport(res, 'application/pdf', `AdelCo-Quote-${quote.quote_number}.pdf`, () =>
        buildSingleQuotePdf(payload)
      );
    }
  );

  return router;
}
