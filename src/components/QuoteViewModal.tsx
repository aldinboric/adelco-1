import { Copy, FileText, X } from 'lucide-react';
import { Fragment } from 'react';
import { nestedLevelScale } from '../../shared/documentStyle.ts';
import { formatDownPaymentPct } from '../../shared/downPayment.ts';
import { issuedQuoteLines } from '../../shared/issuedQuoteLines.ts';
import { serviceTypeLabel } from '../../shared/service.ts';
import { serviceLineCountKind, serviceLineCountText } from '../../shared/serviceLine.ts';
import { seniorDiscountLines } from '../../shared/seniorDiscount.ts';
import { formatMaterialSizeLine } from '../../shared/size.ts';
import { formatLineQuantity, NO_QUANTITY, priceWords } from '../../shared/unit.ts';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import type { IssuedQuoteDetail, IssuedQuoteItem } from '../types';
import { downloadProtectedFile } from '../utils/api';
import { inTotalPillLabel } from '../utils/components';
import { formatCAD, splitCAD } from '../utils/format';
import { ProductThumbnail } from './ProductThumbnail';

/**
 * Products View's screen type roles: `text-sm` is 14px for names and money, and its detail
 * line is `text-[11px]`. Services keeps those roles and applies the PDF's 90%/80% level scale
 * only to the nested Product and Component rows.
 */
const PRODUCT_VIEW_FONT_SIZE = { name: 14, detail: 11, money: 14 } as const;
const scaledFontSize = (basePx: number, level: 1 | 2) => ({
  fontSize: `${basePx * nestedLevelScale(level)}px`,
});

/**
 * A Service Line's Price per Unit as the document prints it (ADR-0028) — `($250.00/ea)`,
 * `($340.00/wh)` — stated under the Service's name only where the Line's count multiplies its
 * amount: a count of work in Each, a crew in Worker-hour. A measure-charged Line bills its
 * picked Charge whole, with no count to multiply, so it states no price line; a row whose
 * archive entry carries no per-unit amount states none either; and a Line whose amount is
 * $0.00 states none too — a zero rate is left off rather than printed.
 */
function servicePriceLine(item: IssuedQuoteItem): string | null {
  if (serviceLineCountKind(item.unit) === 'none') return null;
  const cents = item.service_price_cents;
  return cents === null || cents === undefined || cents === 0
    ? null
    : `(${formatCAD(cents)}${priceWords(item.unit).suffix})`;
}

/**
 * The Price per Unit line beneath a Service Line's name, where the count multiplies the
 * amount (ADR-0028); nothing where the Line bills whole or carries no per-unit amount.
 */
function ServicePriceLine({ item }: { item: IssuedQuoteItem }) {
  const line = servicePriceLine(item);
  if (line === null) return null;
  return (
    <div className="mt-0.5 text-[11px] font-normal font-mono tabular-nums text-slate-500">
      {line}
    </div>
  );
}

/** The Photo tile and vertical padding a nested archived row takes at each level. */
const ARCHIVED_LEVEL_TILE: Record<1 | 2, string> = { 1: 'h-8 w-8', 2: 'h-7 w-7' };
const ARCHIVED_LEVEL_PADDING: Record<1 | 2, string> = { 1: 'py-2', 2: 'py-1.5' };

/**
 * One good beneath a Service, or one of its parts. Its Photo occupies the same Preview column
 * and left edge as the Service's Photo, and its name starts in the Service column where the
 * Service's name starts — the PDF's shared tile edge and text axis, without an extra indent.
 * The blue Product accent and lighter Component accent stay on the table's left edge. Type roles
 * are those of Products View, scaled by the PDF's 90%/80% levels; no gray grid separators return.
 */
function ArchivedNestedRow({
  row,
  level,
}: {
  row: { item: IssuedQuoteItem; detailLine: string | null };
  level: 1 | 2;
}) {
  const { item, detailLine } = row;
  const colorName = item.color_name?.trim() ?? '';
  const priceCents: number | null | undefined = item.product_price_per_lf_cents;
  // A good priced at $0.00 states no price line: the zero rate is left off rather than printed.
  const priceLine =
    priceCents === null || priceCents === undefined || priceCents === 0
      ? null
      : `(${formatCAD(priceCents)}${priceWords(item.unit).suffix})`;
  const quantityText =
    item.unit === null || item.quantity === null || item.quantity <= 0
      ? NO_QUANTITY
      : formatLineQuantity(item.quantity, item.unit);
  const billed = item.in_total === 1;
  const nameStyle = scaledFontSize(PRODUCT_VIEW_FONT_SIZE.name, level);
  const detailStyle = scaledFontSize(PRODUCT_VIEW_FONT_SIZE.detail, level);
  const moneyStyle = scaledFontSize(PRODUCT_VIEW_FONT_SIZE.money, level);

  return (
    <tr className={level === 1 ? 'bg-white' : 'bg-slate-50/60'}>
      <td
        className={`border-l-[3px] pl-[13px] pr-4 ${ARCHIVED_LEVEL_PADDING[level]} align-middle text-left ${
          level === 1 ? 'border-l-[#084091]/35' : 'border-l-[#084091]/20'
        }`}
      >
        {/* The 3px accent plus this 13px inset equals the Service cell's 16px left inset. */}
        <div className="flex items-center">
          <ProductThumbnail
            imagePath={item.product_image_path}
            alt={item.product_name}
            sizeClass={ARCHIVED_LEVEL_TILE[level]}
          />
        </div>
      </td>
      <td
        colSpan={2}
        className={`px-4 ${ARCHIVED_LEVEL_PADDING[level]} align-middle text-left`}
      >
        <div className="min-w-0">
          <div className="truncate font-medium text-slate-900" style={nameStyle}>
            <span>{item.product_name}</span>
            {colorName !== '' && <span>{` · ${colorName}`}</span>}
          </div>
          {detailLine && (
            <div
              className="mt-0.5 truncate font-normal text-[#084091]"
              style={detailStyle}
            >
              {detailLine}
            </div>
          )}
          {priceLine && (
            <div
              className="mt-0.5 truncate font-mono tabular-nums text-slate-900"
              style={moneyStyle}
            >
              {priceLine}
            </div>
          )}
        </div>
      </td>
      <td className={`px-4 ${ARCHIVED_LEVEL_PADDING[level]} align-middle text-right`}>
        <span
          className={`font-mono tabular-nums ${
            quantityText === NO_QUANTITY ? 'text-slate-300' : 'text-slate-900'
          }`}
          style={moneyStyle}
        >
          {quantityText}
        </span>
      </td>
      {/* A good carries no note of its own, so the Notes column stands empty beneath it. */}
      <td className={`px-4 ${ARCHIVED_LEVEL_PADDING[level]} align-middle`} />
      <td className={`px-4 ${ARCHIVED_LEVEL_PADDING[level]} align-middle text-right`}>
        <span
          className={`font-mono tabular-nums ${billed ? 'text-[#2a6f3b]' : 'text-slate-400'}`}
          style={moneyStyle}
          title={
            billed ? 'Charged on top of the amount above it' : 'Already inside the amount above it'
          }
        >
          {formatCAD(item.line_total_cents)}
        </span>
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
      <div className="ui-modal-center">
        <div className="ui-modal-panel max-w-4xl">
          {/* Modal Action Bar — sticky so it stays reachable on long quotes */}
          <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-t-2xl border-b border-[#084091]/10 bg-gradient-to-r from-[#eef4fc]/90 via-white/95 to-white/95 px-6 py-4 backdrop-blur-md">
            <h3 id="quote-modal-title" className="ui-modal-title">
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
                  className="ui-btn-outline-green"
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
            <table
              className={`w-full border-collapse text-left text-sm ${
                isServiceQuote ? 'min-w-max' : ''
              }`}
            >
              <thead>
                <tr className={`ui-table-head ${isServiceQuote ? 'border-b-0' : ''}`}>
                  <th className="px-4 py-3 w-14 text-left">Preview</th>
                  <th className="px-4 py-3 text-left">{isServiceQuote ? 'Service' : 'Product'}</th>
                  {isServiceQuote ? (
                    <>
                      <th className="px-4 py-3 text-left">Type</th>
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
              <tbody className={isServiceQuote ? '' : 'divide-y divide-slate-100'}>
                {lines.map(({ item, detailLine, components }) =>
                  item.kind === 'service' ? (
                    <Fragment key={item.id}>
                      <tr className="bg-white transition-colors hover:bg-slate-50/60">
                        <td className="px-4 py-3 align-top text-left">
                          <div className="flex items-center">
                            <ProductThumbnail
                              imagePath={item.product_image_path}
                              alt={item.product_name}
                              sizeClass="h-9 w-9"
                            />
                          </div>
                        </td>
                        {/* The name, and beneath it the Price per Unit where the Line's count
                            multiplies its amount — the same line the document prints under the
                            Service's name and Type (ADR-0028), in the muted ink a good's price
                            line wears. */}
                        <td className="px-4 py-3 align-top text-left">
                          <div className="font-medium text-slate-900">{item.product_name}</div>
                          <ServicePriceLine item={item} />
                        </td>
                        <td className="px-4 py-3 align-top text-left text-[11px] font-normal text-[#084091]">
                          {item.service_type ? serviceTypeLabel(item.service_type) : '—'}
                        </td>
                        {/* One reading with the document: the Quantity column states the range the
                            Charge was picked for, with the count beneath it where the measure asks
                            for one — and no amount beside the range, which answers to Total Price
                            alone (ADR-0027). */}
                        <td className="px-4 py-3 align-top text-right tabular-nums text-slate-900">
                          {item.service_range && (
                            <div className="text-[11px] font-normal text-slate-500">
                              {item.service_range}
                            </div>
                          )}
                          {serviceLineCountKind(item.unit) !== 'none' && item.quantity !== null && (
                            <div
                              className={
                                serviceLineCountKind(item.unit) === 'crew'
                                  ? 'text-[11px] font-normal'
                                  : 'font-mono tabular-nums'
                              }
                            >
                              {serviceLineCountText(item.quantity, item.unit)}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 align-top text-right text-xs text-slate-600">
                          {item.note || '—'}
                        </td>
                        <td className="px-4 py-3 align-top text-right font-mono tabular-nums text-[#2a6f3b]">
                          {formatCAD(item.line_total_cents)}
                        </td>
                      </tr>

                    {/* The goods this Service carried, and their own parts beneath them: the
                        archive keeps the three tiers. Icons and names share the Service's own
                        column edges, Products View type roles step down by the PDF's 90%/80%
                        scales, and only the left-edge blue accents mark the nested block. */}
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
                      {/* A Line priced at $0.00 states no Price: the cell stands empty rather
                          than printing a zero rate, as the document leaves the price line off. */}
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900">
                        {item.combined_price_per_lf_cents === 0
                          ? ''
                          : formatCAD(item.combined_price_per_lf_cents)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900">
                        {formatLineQuantity(item.quantity, item.unit)}
                      </td>
                      {/* The note as it was written at issue, in the column the document
                          prints it in. A Line nobody wrote a note on keeps the cell empty:
                          the archive states the note it holds and adds no mark of its own. */}
                      <td className="px-4 py-3 text-right text-xs text-slate-600">{item.note}</td>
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
                        {/* A Component priced at $0.00 states no Price either: the cell stands
                            empty, the same rule its Product's row keeps. */}
                        <td className="px-4 py-2 text-right font-mono text-xs tabular-nums text-slate-900">
                          {component.combined_price_per_lf_cents === 0
                            ? ''
                            : formatCAD(component.combined_price_per_lf_cents)}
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
