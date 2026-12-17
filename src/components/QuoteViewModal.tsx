import { Copy, FileText, X } from 'lucide-react';
import { Fragment } from 'react';
import { formatDownPaymentPct } from '../../shared/downPayment.ts';
import { issuedQuoteLines } from '../../shared/issuedQuoteLines.ts';
import { serviceLinePriceText, serviceTypeLabel } from '../../shared/service.ts';
import { serviceLineCountText } from '../../shared/serviceLine.ts';
import { seniorDiscountLines } from '../../shared/seniorDiscount.ts';
import { formatMaterialSizeLine } from '../../shared/size.ts';
import { formatLineQuantity, type QuoteLineUnit } from '../../shared/unit.ts';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import type { IssuedQuoteDetail, IssuedQuoteItem } from '../types';
import { downloadProtectedFile } from '../utils/api';
import { inTotalPillLabel } from '../utils/components';
import { formatCAD, splitCAD } from '../utils/format';
import { ProductThumbnail } from './ProductThumbnail';

/**
 * One good beneath a Service, or one of its parts: a row merged from the Service column to the
 * right edge, indented and set a level smaller than the row above it — 85% for a Product, 70%
 * for its Component. Its amount prints grey where it came inside the Service's amount and in
 * the document's green where it was charged (GLOSSARY: Include in Price).
 */
function ArchivedNestedRow({
  row,
  level,
}: {
  row: { item: IssuedQuoteItem; detailLine: string | null };
  level: 1 | 2;
}) {
  const { item, detailLine } = row;
  return (
    <tr className="bg-slate-50/60">
      <td
        colSpan={7}
        className={`px-4 py-2 ${
          level === 1
            ? 'border-l-[3px] border-l-[#084091]/35 text-[0.85em]'
            : 'border-l-[3px] border-l-[#084091]/20 text-[0.7em]'
        }`}
      >
        <div
          className="grid items-center gap-3"
          style={{ gridTemplateColumns: 'minmax(0, 1fr) 8rem 6rem 8rem' }}
        >
          <div className={`flex min-w-0 items-center gap-3 ${level === 1 ? 'pl-4' : 'pl-10'}`}>
            <div className="min-w-0">
              <div className="truncate font-medium text-slate-800">{item.product_name}</div>
              {detailLine && <div className="mt-0.5 truncate text-slate-500">{detailLine}</div>}
            </div>
            {item.color_name && (
              <div className="ml-auto flex shrink-0 items-center gap-1.5">
                <span
                  className="inline-block h-3 w-4 shrink-0 rounded border border-slate-300/70"
                  style={{ backgroundColor: item.color_hex }}
                />
                <span className="text-slate-600">{item.color_name}</span>
              </div>
            )}
          </div>
          <div className="text-right font-mono tabular-nums text-slate-700">
            {formatLineQuantity(item.quantity, item.unit)}
          </div>
          <div />
          <div className="text-right">
            {item.in_total === 1 ? (
              <span className="font-mono tabular-nums text-[#2a6f3b]">
                {formatCAD(item.line_total_cents)}
              </span>
            ) : (
              <span className="font-mono tabular-nums text-slate-400" title="Inside the amount above it">
                {formatCAD(item.line_total_cents)}
              </span>
            )}
          </div>
        </div>
      </td>
    </tr>
  );
}

interface QuoteViewModalProps {
  detail: IssuedQuoteDetail | null;
  onClose: () => void;
  onCopyToNewQuote: (quoteId: number) => void;
  onNotify?: (type: 'success' | 'error', text: string) => void;
  canExport?: boolean;
  canCopy?: boolean;
}

export function QuoteViewModal({
  detail,
  onClose,
  onCopyToNewQuote,
  onNotify,
  canExport = true,
  canCopy = true,
}: QuoteViewModalProps) {
  // Escape closes the quote window, but only while there is a quote on screen to close.
  useEscapeToClose(Boolean(detail), onClose);

  if (!detail) return null;
  const { quote, items } = detail;

  // The archive reads as a tree: each Component beneath the Product that carried it, in the
  // order it was built (ADR-0006). The detail line under a name is the same one the quote PDF
  // prints — the Material Type with the Size's shared label beside it.
  // What kind of quote this is: every row of one quote is one kind (ADR-0021), so one reading of
  // any row says which columns the window draws.
  const isServiceQuote = items.some((item) => item.kind === 'service');

  const lines = issuedQuoteLines(items).map(({ item, components }) => ({
    item,
    detailLine: formatMaterialSizeLine(item.material_type, item),
    components: components.map((component) => ({
      item: component,
      detailLine: formatMaterialSizeLine(component.material_type, component),
    })),
  }));

  // The goods a Service Line carried, read as its own tree: each Product beneath it, and each
  // Product's parts beneath that (ADR-0021). The archive links them by parent, so the rows are
  // grouped the way they were written, in the order they were built.
  const goodsOf = (serviceId: number) =>
    items
      .filter((row) => row.parent_item_id === serviceId)
      .map((good) => ({
        item: good,
        detailLine: formatMaterialSizeLine(good.material_type, good),
        components: items
          .filter((row) => row.parent_item_id === good.id)
          .map((component) => ({
            item: component,
            detailLine: formatMaterialSizeLine(component.material_type, component),
          })),
      }));

  // The address, the Seller and the Down Payment join the metadata row only when the Issued
  // Quote carries them, so a quote without them keeps today's two cells.
  const customerAddress = quote.customer_address?.trim() ?? '';
  const sellerName = quote.seller_name?.trim() ?? '';
  const downPaymentPct = quote.down_payment_pct ?? null;
  const metaCells: Array<{ label: string; value: string; mono?: boolean; strong?: boolean }> = [
    { label: 'Customer', value: quote.customer_name || 'Walk-in / General Quote', strong: true },
    { label: 'Quote Date', value: quote.quote_date, mono: true },
    ...(customerAddress ? [{ label: 'Customer Address', value: customerAddress }] : []),
    ...(sellerName ? [{ label: 'Seller', value: sellerName, strong: true }] : []),
    ...(downPaymentPct !== null
      ? [{ label: 'Down Payment', value: formatDownPaymentPct(downPaymentPct), mono: true, strong: true }]
      : []),
  ];
  const metaGridClass =
    metaCells.length <= 2
      ? 'grid-cols-2'
      : metaCells.length === 3
        ? 'grid-cols-3'
        : metaCells.length === 4
          ? 'grid-cols-2 sm:grid-cols-4'
          : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5';

  // The green block prints the same lines as the PDF, from the same shared module: the
  // Grand Total alone, or with the discount percentage and the reduced amount beneath it.
  const grandTotalLines = seniorDiscountLines(quote.total_cents, quote.senior_discount_pct ?? null);
  const hasSeniorDiscount = grandTotalLines.length > 1;

  return (
    // The overlay is the scroll container; the inner wrapper uses min-h-full so the
    // modal stays vertically centered when short, but grows with content when the
    // quote has many items — avoiding the flex-centering overflow that clipped the
    // top of tall reports and made them impossible to scroll.
    <div
      className="ui-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quote-modal-title"
    >
      <div className="flex min-h-full items-center justify-center p-4">
        <div className="ui-modal-panel max-w-4xl">
          {/* Modal Action Bar — sticky so it stays reachable on long quotes */}
          <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-t-2xl border-b border-slate-200/80 bg-slate-50/95 px-6 py-3.5 backdrop-blur-sm">
            <h3 id="quote-modal-title" className="text-sm font-semibold text-slate-900">
              Issued Quote <span className="font-mono text-[#084091]">{quote.quote_number}</span>
            </h3>

            <div className="flex flex-wrap items-center gap-2">
              {canExport && (
                <button
                  type="button"
                  onClick={() =>
                    downloadProtectedFile(`/api/quotes/${quote.id}/export/pdf`, `${quote.quote_number}.pdf`).catch(
                      (err) => onNotify?.('error', err instanceof Error ? err.message : 'Export failed.')
                    )
                  }
                  className="ui-btn-secondary"
                >
                  <FileText className="h-3.5 w-3.5 text-[#084091]" />
                  Export PDF
                </button>
              )}
              {canCopy && !isServiceQuote && (
                <button
                  type="button"
                  onClick={() => onCopyToNewQuote(quote.id)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#2a6f3b] bg-white px-3.5 py-2 text-xs font-semibold text-[#2a6f3b] hover:bg-[#2a6f3b] hover:text-white whitespace-nowrap shrink-0 transition-colors"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy to New Quote
                </button>
              )}
              <button type="button" onClick={onClose} className="ui-icon-btn ml-1" aria-label="Close">
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Quote Document Sheet */}
          <div className="p-8">
            {/* Brand Header */}
            <div className="flex items-start justify-between border-b-2 border-[#084091] pb-5">
              <div className="flex items-center gap-3.5">
                <img
                  src="/assets/logo/Company_logo_1.0__Clean__no_black_shadow__bfc97f74.svg"
                  alt="AdelCo Inc."
                  className="h-12 w-12 object-contain"
                />
                <div>
                  <h2 className="text-xl font-bold tracking-tight text-[#084091]">AdelCo Inc.</h2>
                  <p className="text-center text-[12.5px] font-medium uppercase tracking-wider text-slate-400">Home Services</p>
                </div>
              </div>

              <div className="text-right">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Quote Number
                </div>
                <div className="mt-0.5 font-mono text-lg font-bold text-[#084091]">
                  {quote.quote_number}
                </div>
              </div>
            </div>

            {/* Quote Metadata */}
            <div
              className={`mt-5 grid ${metaGridClass} gap-4 rounded-xl border border-slate-200/80 bg-slate-50/80 px-5 py-3.5 text-xs`}
            >
              {metaCells.map((cell, idx) => (
                <div
                  key={cell.label}
                  className={idx === metaCells.length - 1 ? 'text-right' : undefined}
                >
                  <div className="font-semibold text-slate-500">{cell.label}</div>
                  <div
                    className={`mt-0.5 text-sm text-slate-900 ${cell.mono ? 'font-mono' : ''} ${
                      cell.strong ? 'font-semibold' : ''
                    }`}
                  >
                    {cell.value}
                  </div>
                </div>
              ))}
            </div>

          {/* Snapshot Items Table */}
          <div className="mt-6 overflow-x-auto rounded-xl border border-slate-200/90">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="ui-table-head">
                  <th className="px-4 py-3 w-14 text-left">Preview</th>
                  <th className="px-4 py-3 text-left">{isServiceQuote ? 'Service' : 'Product'}</th>
                  {isServiceQuote ? (
                    <>
                      <th className="px-4 py-3 text-left">Type</th>
                      <th className="px-4 py-3 text-right">Price</th>
                      <th className="px-4 py-3 text-right">Quantity</th>
                      <th className="px-4 py-3 text-right">Notes</th>
                    </>
                  ) : (
                    <>
                      <th className="px-4 py-3 text-left">Color</th>
                      <th className="px-4 py-3 text-right">Price</th>
                      <th className="px-4 py-3 text-right">Quantity</th>
                      {/* The document prints a Line's note between its quantity and its
                          figure (Col 4: Notes), and this window reads the same way left to
                          right, so the seller sees the note the customer was handed. */}
                      <th className="px-4 py-3 text-right">Notes</th>
                    </>
                  )}
                  <th className="px-4 py-3 text-right">Total Price</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lines.map(({ item, detailLine, components }) =>
                  item.kind === 'service' ? (
                    <Fragment key={item.id}>
                    <tr>
                      <td className="px-4 py-3 text-left">
                        <div className="flex items-center">
                          <ProductThumbnail
                            imagePath={item.product_image_path}
                            alt={item.product_name}
                            sizeClass="h-9 w-9"
                          />
                        </div>
                      </td>
                      <td className="px-4 py-3 text-left font-medium text-slate-900">
                        {item.product_name}
                      </td>
                      <td className="px-4 py-3 text-left text-slate-800">
                        {item.service_type ? serviceTypeLabel(item.service_type) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900">
                        {/* One reading with the document: the figure a customer is handed on
                            paper is the figure this window states, with the range the Charge
                            covered beneath it, as it was written at issue (ADR-0022). */}
                        {serviceLinePriceText(item.service_price_cents ?? 0, item.unit)}
                        {item.service_range && (
                          <div className="text-[11px] font-normal text-slate-500">
                            {item.service_range}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900">
                        {serviceLineCountText(item.quantity, item.unit)}
                      </td>
                      <td className="px-4 py-3 text-left text-xs text-slate-600">
                        {item.note || '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#2a6f3b]">
                        {formatCAD(item.line_total_cents)}
                      </td>
                    </tr>

                    {/* The goods this Service carried, and their own parts beneath them: the
                        archive keeps the three tiers, and this window draws them as the
                        document does — no columns of its own, a level smaller each step. */}
                    {goodsOf(item.id).map((good) => (
                      <Fragment key={good.item.id}>
                        <ArchivedNestedRow row={good} level={1} />
                        {good.components.map((component) => (
                          <ArchivedNestedRow key={component.item.id} row={component} level={2} />
                        ))}
                      </Fragment>
                    ))}
                    </Fragment>
                  ) : (
                  <Fragment key={item.id}>
                    <tr>
                      <td className="px-4 py-3 text-left">
                        <div className="flex items-center">
                          <ProductThumbnail
                            imagePath={item.product_image_path}
                            alt={item.product_name}
                            sizeClass="h-9 w-9"
                          />
                        </div>
                      </td>
                      <td className="px-4 py-3 text-left font-medium text-slate-900">
                        <div>{item.product_name}</div>
                        {detailLine && (
                          <div className="mt-0.5 text-[11px] font-normal text-[#084091]">{detailLine}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-left">
                        <div className="flex items-center gap-2">
                          <span
                            className="inline-block h-4 w-5 shrink-0 rounded"
                            style={{ backgroundColor: item.color_hex }}
                          />
                          <span className="text-slate-800">{item.color_name}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900">
                        {formatCAD(item.combined_price_per_lf_cents)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900">
                        {formatLineQuantity(item.quantity, item.unit)}
                      </td>
                      {/* The note as it was written at issue, in the column the document
                          prints it in. A Line nobody wrote a note on keeps the cell empty:
                          the archive states the note it holds and adds no mark of its own. */}
                      <td className="px-4 py-3 text-left text-xs text-slate-600">{item.note}</td>
                      {/* The Product's figure in the brand green, as on the Customer Quote
                          table and in the PDF: the one number a row adds to the Grand Total. */}
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#2a6f3b]">
                        {formatCAD(item.line_total_cents)}
                      </td>
                    </tr>

                    {/* The Components supplied with this Product, in the order they were built
                        and at the figures they were sold at — the archive says what came with the
                        job, including the Components nobody was charged for. Numbered nowhere:
                        the rows belong to the Product above them, and a Component carries no
                        note (GLOSSARY). */}
                    {components.map(({ item: component, detailLine: componentDetailLine }) => (
                      <tr key={component.id} className="bg-slate-50/80 text-slate-600">
                        <td className="border-l-[3px] border-l-[#084091]/35 px-4 py-2 text-left" />
                        <td className="px-4 py-2 pl-8 text-left">
                          <div className="text-xs font-medium text-slate-800">
                            {component.product_name}
                          </div>
                          {componentDetailLine && (
                            <div className="mt-0.5 text-[11px] text-[#084091]">
                              {componentDetailLine}
                            </div>
                          )}
                          <span
                            title="Whether this part was charged on top of its Product"
                            className={`mt-1 inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                              component.in_total === 1
                                ? 'border-[#2a6f3b]/40 bg-[#edf6f0] text-[#2a6f3b]'
                                : 'border-slate-300 bg-white text-slate-500'
                            }`}
                          >
                            {inTotalPillLabel(component.in_total === 1)}
                          </span>
                        </td>
                        <td className="px-4 py-2 text-left">
                          <div className="flex items-center gap-2">
                            <span
                              className="inline-block h-4 w-5 shrink-0 rounded"
                              style={{ backgroundColor: component.color_hex }}
                            />
                            <span className="text-xs text-slate-800">{component.color_name}</span>
                          </div>
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-xs tabular-nums text-slate-900">
                          {formatCAD(component.combined_price_per_lf_cents)}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-xs tabular-nums text-slate-900">
                          {formatLineQuantity(component.quantity, component.unit)}
                        </td>
                        {/* A Component carries no note, and the Product's columns are drawn
                            once each per row: the cell stands empty so the figures beneath
                            stay in their own columns. */}
                        <td className="px-4 py-2" />
                        <td
                          className={`px-4 py-2 text-right font-mono text-xs tabular-nums ${
                            component.in_total === 1 ? 'text-[#2a6f3b]' : 'text-slate-400'
                          }`}
                        >
                          {formatCAD(component.line_total_cents)}
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                  )
                )}
              </tbody>
            </table>
          </div>

          {/* Grand Total Footer */}
          <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
            <p className="text-[11px] text-slate-500">
              Immutable snapshot issued on {quote.quote_date}.
            </p>
            {hasSeniorDiscount ? (
              // One row per printed line, four columns shared by both rows: the labels
              // right-aligned as a fixed-width prefix, the colon, the currency symbol, and
              // the digits left-aligned in tabular numerals — so the colons, the symbols and
              // the leading digits of the two amounts line up without padded spaces. The box
              // wears the sheet's own dress: the table's rule, the metadata strip's fill. Both
              // amounts print at one size, the reduced figure reading as a line of the total
              // rather than a footnote under a larger number.
              <div className="grid grid-cols-[auto_auto_auto_auto] items-baseline rounded-xl border border-slate-200/90 bg-slate-50/80 px-5 py-3">
                {grandTotalLines.map((line, idx) => {
                  const { symbol, digits } = splitCAD(formatCAD(line.amountCents));
                  const labelText = idx === 0 ? 'text-xs' : 'text-[11px]';
                  return (
                    <Fragment key={line.label}>
                      <span
                        className={`pr-1.5 text-right font-semibold uppercase tracking-wide text-slate-500 ${labelText}`}
                      >
                        {line.label}
                      </span>
                      <span className={`pr-1.5 text-slate-500 ${labelText}`}>:</span>
                      <span className="text-sm font-bold text-[#2a6f3b]">{symbol}</span>
                      <span className="font-mono text-sm font-bold tabular-nums text-[#2a6f3b]">
                        {digits}
                      </span>
                    </Fragment>
                  );
                })}
              </div>
            ) : (
              <div className="flex items-center gap-5 rounded-xl border border-slate-200/90 bg-slate-50/80 px-5 py-3">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {grandTotalLines[0].label}
                </span>
                <span className="font-mono text-sm font-bold tabular-nums text-[#2a6f3b]">
                  {formatCAD(grandTotalLines[0].amountCents)}
                </span>
              </div>
            )}
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}
