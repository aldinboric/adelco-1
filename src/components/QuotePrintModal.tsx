import { Copy, FileSpreadsheet, FileText, Printer, X } from 'lucide-react';
import { Fragment } from 'react';
import { formatDownPaymentPct } from '../../shared/downPayment.ts';
import { seniorDiscountLines } from '../../shared/seniorDiscount.ts';
import { formatMaterialSizeLine } from '../../shared/size.ts';
import type { IssuedQuoteDetail } from '../types';
import { downloadProtectedFile } from '../utils/api';
import { formatCAD, splitCAD } from '../utils/format';
import { ProductThumbnail } from './ProductThumbnail';

interface QuotePrintModalProps {
  detail: IssuedQuoteDetail | null;
  onClose: () => void;
  onCopyToNewQuote: (quoteId: number) => void;
  onNotify?: (type: 'success' | 'error', text: string) => void;
  canExport?: boolean;
  canCopy?: boolean;
}

export function QuotePrintModal({
  detail,
  onClose,
  onCopyToNewQuote,
  onNotify,
  canExport = true,
  canCopy = true,
}: QuotePrintModalProps) {
  if (!detail) return null;
  const { quote, items } = detail;

  // The same detail line the quote PDF prints under the Product name: the Material Type
  // with the Size's shared label beside it in the same line.
  const lines = items.map((item) => ({
    item,
    detailLine: formatMaterialSizeLine(item.material_type, item),
  }));

  // Seller and Down Payment join the metadata row only when the Issued Quote carries
  // them, so a quote without either keeps today's three cells.
  const sellerName = quote.seller_name?.trim() ?? '';
  const downPaymentPct = quote.down_payment_pct ?? null;
  const metaCells: Array<{ label: string; value: string; mono?: boolean; strong?: boolean }> = [
    { label: 'Customer', value: quote.customer_name || 'Walk-in / General Quote', strong: true },
    { label: 'Quote Date', value: quote.quote_date, mono: true },
    { label: 'Currency', value: 'CAD', mono: true, strong: true },
    ...(sellerName ? [{ label: 'Seller', value: sellerName, strong: true }] : []),
    ...(downPaymentPct !== null
      ? [{ label: 'Down Payment', value: formatDownPaymentPct(downPaymentPct), mono: true, strong: true }]
      : []),
  ];
  const metaGridClass =
    metaCells.length <= 3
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
    <div className="ui-modal-backdrop" role="dialog" aria-modal="true">
      <div className="flex min-h-full items-center justify-center p-4">
        <div className="ui-modal-panel max-w-4xl">
          {/* Modal Action Bar (hidden when printing) — sticky so it stays reachable on long quotes */}
          <div className="no-print sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-t-2xl border-b border-slate-200/80 bg-slate-50/95 px-6 py-3.5 backdrop-blur-sm">
            <div className="text-sm font-semibold text-slate-900">
              Issued Quote <span className="font-mono text-[#084091]">{quote.quote_number}</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canExport && (
                <>
                  <button type="button" onClick={() => window.print()} className="ui-btn-primary">
                    <Printer className="h-3.5 w-3.5" />
                    Print
                  </button>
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
                  <button
                    type="button"
                    onClick={() =>
                      downloadProtectedFile(
                        `/api/quotes/${quote.id}/export/excel`,
                        `${quote.quote_number}.xlsx`
                      ).catch((err) =>
                        onNotify?.('error', err instanceof Error ? err.message : 'Export failed.')
                      )
                    }
                    className="ui-btn-secondary"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 text-[#2a6f3b]" />
                    Export Excel
                  </button>
                </>
              )}
              {canCopy && (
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

          {/* Printable Document Sheet */}
          <div id="printable-quote-sheet" className="p-8">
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
                  <th className="px-4 py-3 text-left">Product</th>
                  <th className="px-4 py-3 text-left">Color</th>
                  <th className="px-4 py-3 text-right">Product/LF + Color</th>
                  <th className="px-4 py-3 text-right">Linear ft</th>
                  <th className="px-4 py-3 text-right">Additional Costs</th>
                  <th className="px-4 py-3 text-right">Total Price</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lines.map(({ item, detailLine }) => (
                  <tr key={item.id}>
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
                      {item.linear_feet}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-900">
                      {item.additional_costs_description && (
                        <div className="mb-0.5 text-[11px] leading-tight text-slate-500">
                          {item.additional_costs_description}
                        </div>
                      )}
                      <div className="font-mono">{formatCAD(item.additional_costs_cents ?? 0)}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                      {formatCAD(item.line_total_cents)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Grand Total Footer */}
          <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
            <p className="text-[11px] text-slate-500">
              Immutable snapshot issued on {quote.created_at.slice(0, 10)}. Prices quoted in Canadian Dollars (CAD).
            </p>
            {hasSeniorDiscount ? (
              // One row per printed line, four columns shared by both rows: the labels
              // right-aligned as a fixed-width prefix, the colon, the currency symbol, and
              // the digits left-aligned in tabular numerals — so the colons, the symbols and
              // the leading digits of the two amounts line up without padded spaces.
              <div className="grid grid-cols-[auto_auto_auto_auto] items-baseline rounded-md bg-[#2a6f3b] px-5 py-3 text-white">
                {grandTotalLines.map((line, idx) => {
                  const { symbol, digits } = splitCAD(formatCAD(line.amountCents));
                  const labelText = idx === 0 ? 'text-xs' : 'text-[11px]';
                  const amountText = idx === 0 ? 'text-lg font-bold' : 'text-sm font-bold';
                  return (
                    <Fragment key={line.label}>
                      <span
                        className={`pr-1.5 text-right font-semibold uppercase tracking-wide ${labelText}`}
                      >
                        {line.label}
                      </span>
                      <span className={`pr-1.5 ${labelText}`}>:</span>
                      <span className={amountText}>{symbol}</span>
                      <span className={`font-mono tabular-nums ${amountText}`}>{digits}</span>
                    </Fragment>
                  );
                })}
              </div>
            ) : (
              <div className="flex items-center gap-5 rounded-md bg-[#2a6f3b] px-5 py-3 text-white">
                <span className="text-xs font-semibold uppercase tracking-wide">
                  {grandTotalLines[0].label}
                </span>
                <span className="font-mono text-lg font-bold tabular-nums">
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
