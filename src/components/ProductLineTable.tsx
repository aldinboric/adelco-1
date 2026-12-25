// The Product table: the columns a Product Line is chosen in, the rows a quote holds, and the
// Components each Product supplies beneath it.
//
// Nothing here reads a draft, a quote's kind or a catalog it was not handed: the rows arrive
// already priced, and every edit leaves as a patch against the row it was made on. That is what
// lets the card and the window a Service opens for its goods draw one table, the same way.

import { Pencil, Plus, Trash2 } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { soleMaterialTypeName } from '../../shared/materialType.ts';
import { noAvailableColorsReason } from '../../shared/productColor.ts';
import { productStatusLabel, type ProductStatus } from '../../shared/preview.ts';
import { withComponentMaterialType } from '../../shared/quoteComponents.ts';
import { componentsLockedOutOfPrice, goodComponentBills } from '../../shared/serviceGoods.ts';
import { formatSizeLabel, noSizeResolution } from '../../shared/size.ts';
import { NO_QUANTITY, priceWords, UNIT_WORDS, type ProductUnit } from '../../shared/unit.ts';
import type {
  MetalColor,
  MetalProduct,
  ProductMaterial,
  ProductMaterialSize,
  QuoteDraftComponent,
  QuoteDraftProductLine,
} from '../types';
import {
  componentCountLabel,
  componentNameLabel,
  quoteComponentsColumnState,
} from '../utils/components';
import { formatCAD } from '../utils/format';
import { productPickerLabel, type PickerWidthFloors } from '../utils/quotePickerWidths';
import { SECOND_LINE } from '../utils/secondLine';
import { IncludeInPricePill } from './IncludeInPricePill';
import { ProductThumbnail } from './ProductThumbnail';

/**
 * Where a Component row stands: its Product's Status, an offer it can be sold in nothing from,
 * or why it cannot be used at all.
 */
export type ComponentRowStatus = ProductStatus | 'deleted' | 'undeclared' | 'no-colors';

/**
 * One Component as the row beneath a Product states it: the choices the quote records, the
 * catalog the row reads them against, and what the part bills. Every one of them is answered
 * before the table draws it, so a row is a caption over figures rather than a calculation.
 */
export interface ProductLineComponentRow {
  component: QuoteDraftComponent;
  /** The Component's own Product, or null once the catalog has lost it. */
  product: MetalProduct | null;
  color: MetalColor | null;
  /** The Material Type the row's choices name, or null where the catalog no longer offers it. */
  material: ProductMaterial | null;
  size: ProductMaterialSize | null;
  /** Where the part stands: sellable, withheld, gone, or no longer declared. */
  status: ComponentRowStatus;
  /** The Colors the part's own Product offers — the only ones it may be sold in (ADR-0009). */
  colorOptions: MetalColor[];
  colorRequired: boolean;
  /** The Unit the part's own Product sells in, or null where it is Fixed Price (ADR-0011). */
  unit: ProductUnit;
  /** What the part prices at per Unit, or null while it has nothing to price itself from. */
  basePriceCents: number | null;
  quantity: number | null;
  /** Whether the part is charged on top of its Product, or already inside its amount. */
  inTotal: boolean;
  /** Whether nothing stands in the way of pricing it — a Status, a Color, a Size. */
  priceable: boolean;
  totalCents: number;
}

/**
 * One Product Line as the table draws it: the choices the quote records, the catalog the row
 * reads them against, and what the row and its parts bill — all answered before the draw, so
 * the table states figures it was handed rather than ones it works out.
 */
export interface ProductLineRow {
  item: QuoteDraftProductLine;
  product: MetalProduct | null;
  color: MetalColor | null;
  productMaterials: ProductMaterial[];
  selectedMaterial: ProductMaterial | null;
  materialSizes: ProductMaterialSize[];
  selectedSize: ProductMaterialSize | null;
  hasSizeIssue: boolean;
  /** Whether the chosen Material Type states Sizes, one of which the row has to name. */
  sizeRequired: boolean;
  /** What the row prices at per Unit, or null while it has nothing to price itself from. */
  basePriceCents: number | null;
  hasMaterialIssue: boolean;
  productAvailable: boolean;
  productIsPreview: boolean;
  /** Whether the Product can be quoted at all: in stock, complete, and with a Color to sell. */
  productUsable: boolean;
  colorsAllUnavailable: boolean;
  colorAvailable: boolean;
  colorOptions: MetalColor[];
  colorRequired: boolean;
  hasProductIssue: boolean;
  hasColorIssue: boolean;
  unit: ProductUnit;
  quantity: number | null;
  lineTotalCents: number;
  components: ProductLineComponentRow[];
  /** What the parts carried inside the price add up to. */
  componentsTotalCents: number;
}

/**
 * A picker's column is never narrower than the longest choice that picker offers. The floor is
 * reserved by laying that choice out here, invisibly and with no height, in the picker's own
 * font and horizontal padding — plus the room its arrow takes on the right — so a chosen value
 * sits inside its box rather than under the arrow. A table cell's width follows this text, which
 * is the one thing a `<select>` cannot be trusted to contribute while it is `w-full`.
 *
 * This is a floor, not a cap: a row whose thumbnail, price or warning needs more room widens its
 * column, as it always could. Both quote tables hang it in their picker's header cell — the
 * Product table's four pickers, and the Service table's Service and Charge pickers.
 */
export function PickerWidthFloor({ label }: { label: string }) {
  if (label === '') return null;
  return (
    <span
      aria-hidden="true"
      className="invisible block h-0 overflow-hidden whitespace-nowrap pl-2.5 pr-7 text-xs font-medium normal-case tracking-normal"
    >
      {label}
    </span>
  );
}

export interface ProductLineTableProps {
  /** The rows to draw, each already priced against the catalog as it stands. */
  rows: ProductLineRow[];
  /**
   * Every Product the catalog holds, by id. The rows name their own Products already, but a row
   * whose picker is changed has to answer for the Product just chosen — including one the picker
   * no longer offers, which is how a broken Line is replaced.
   */
  productById: ReadonlyMap<number, MetalProduct>;
  /** The Products the Product picker offers: in stock, complete and with a Color to sell. */
  quotableProducts: MetalProduct[];
  /** What each of the four pickers holds its column to, read from the catalog. */
  widthFloors: PickerWidthFloors;
  /** Whether the Quantity and Total Price columns are drawn — the rows have reached pricing. */
  showsMoneyColumns: boolean;
  /** Whether the Notes column is drawn. A quote that records no note turns all three off. */
  showsNotesColumn: boolean;
  /** One row's own columns changed, as the patch the row states. */
  onUpdateRow: (rowKey: string, patch: Partial<QuoteDraftProductLine>) => void;
  /** One Component of one row changed, named by the row carrying it and its place beneath it. */
  onUpdateComponent: (rowKey: string, index: number, patch: Partial<QuoteDraftComponent>) => void;
  onRemoveRow: (rowKey: string) => void;
  /** Asks for the Components window to open on the row whose control was pressed. */
  onOpenComponents: (rowKey: string) => void;
  /**
   * Whether one row is itself in the price, asked once per row: a good beneath a Service answers
   * with its own Include in Price, and a Product Quote's Line — never out of the price — answers
   * nothing at all. What its Components then may do is read from `serviceGoods`, so the row and
   * the window that edits it answer from one rule (GLOSSARY: Include in Price).
   */
  rowInTotal?: (rowKey: string) => boolean;
  /**
   * Whether the table draws its own outer edge. The grid's rules leave that edge open because
   * the card draws it around itself, so the card's table stays open; a window draws the edge
   * around the table instead, the way the Components window draws its own table's edge.
   */
  framed?: boolean;
  /**
   * The closing bar a table ends with, as a `<tfoot>` the card writes. It is the quote's, not
   * the table's — the shares of the Grand Total, the switch and the button that adds a Line all
   * belong to the card — so it is handed in and the table only holds it in place (ADR-0015).
   */
  footer: ReactNode;
}

/**
 * How many columns the table draws for the switches it is handed: the row number, the Product,
 * its Material Type, its Size, its Color, its Components and the remove control, plus the two
 * the money columns take and the one a note does. A footer written by the caller spans them, so
 * the count is read here rather than guessed there.
 */
export function productTableColumnCount(options: {
  showsMoneyColumns: boolean;
  showsNotesColumn: boolean;
}): number {
  return 7 + (options.showsMoneyColumns ? 2 : 0) + (options.showsNotesColumn ? 1 : 0);
}

/**
 * The Product table a quote is built on: its columns, the rows they hold, and the Components
 * nested beneath each row. It renders entirely from these props, so the same table serves the
 * card and the window a Service's goods are added in.
 */
export function ProductLineTable({
  rows,
  productById,
  quotableProducts,
  widthFloors,
  showsMoneyColumns,
  showsNotesColumn,
  onUpdateRow,
  onUpdateComponent,
  onRemoveRow,
  onOpenComponents,
  rowInTotal = () => true,
  framed = false,
  footer,
}: ProductLineTableProps) {
  return (
    <div
      className={
        framed ? 'overflow-x-auto rounded-xl border border-slate-200/90' : 'overflow-x-auto'
      }
    >
      <table className="ui-table-grid w-full min-w-max border-collapse text-left text-sm">
        <thead>
          <tr className="ui-table-head">
            <th className="px-4 py-3 text-left">#</th>
            <th className="px-4 py-3 text-left">
              Product
              <PickerWidthFloor label={widthFloors.product} />
            </th>
            <th className="px-4 py-3 text-left">
              Material Type
              <PickerWidthFloor label={widthFloors.materialType} />
            </th>
            <th className="px-4 py-3 text-left">
              Size
              <PickerWidthFloor label={widthFloors.size} />
            </th>
            <th className="px-4 py-3 text-left">
              Color
              <PickerWidthFloor label={widthFloors.color} />
            </th>
            <th className="px-4 py-3 text-left">Components</th>
            {showsMoneyColumns && (
              <th className="px-4 py-3 text-right">Quantity</th>
            )}
            {showsNotesColumn && (
              <th className="px-4 py-3 text-right">Notes</th>
            )}
            {showsMoneyColumns && (
              <th className="px-4 py-3 text-right">Total Price</th>
            )}
            <th className="px-4 py-3 text-right" aria-label="Remove row" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row, idx) => {
            const { item, product, color, productMaterials, colorAvailable } = row;
            // Whether this row is itself charged, which is what its Components' own state is
            // read against: a Product Quote's Line always is, a good is when it says so.
            const rowBilled = rowInTotal(item.rowKey);
            const showProductDetails = Boolean(product && row.productUsable);
            const showColorStage = showProductDetails || row.hasProductIssue;
            // A Line reaches its quantity once nothing is left to choose: its Product
            // offers no Colors, or the one it offers has been chosen and is sold. A
            // Color issue still shows the column, so the row can say what to replace.
            const showPricingAndLfStage =
              (showProductDetails && (!row.colorRequired || colorAvailable)) ||
              row.hasColorIssue;
            // The Unit the Product sells in, as it is written on this row — or nothing at
            // all, because the Product is Fixed Price and its Line has no quantity.
            const unitWords = row.unit === null ? null : UNIT_WORDS[row.unit];
            const rowPrice = priceWords(row.unit);
            // What the catalog declares for this Product, and what the Line carries.
            const declaredIds = product?.component_ids ?? [];
            const componentsColumn = quoteComponentsColumnState(
              declaredIds.length,
              row.components.length
            );

            return (
              <Fragment key={item.rowKey}>
              <tr
                className="bg-white transition-colors hover:bg-slate-50/60"
              >
                <td className="px-4 py-3 text-center align-middle font-mono text-xs text-slate-500">
                  {idx + 1}
                </td>

                {/* Step 1: Product selection & info */}
                <td
                  className={`px-4 py-3 align-top text-left ${
                    row.hasProductIssue ? 'bg-red-50' : ''
                  }`}
                >
                  <div className="space-y-2">
                    <select
                      value={item.product_id ?? ''}
                      onChange={(e) => {
                        const val = e.target.value ? Number(e.target.value) : null;
                        const next = val === null ? null : productById.get(val) ?? null;
                        onUpdateRow(item.rowKey, {
                          product_id: val,
                          productIssue: null,
                          // A Product with one Material Type answers that question itself.
                          material_type: next ? soleMaterialTypeName(next.materials) : '',
                          sizeResolution: noSizeResolution(),
                          // Colors belong to the Product that was chosen, so the old
                          // one does not travel to another Product's offer (ADR-0009).
                          color_id: null,
                          // Components are the old Product's; another one declares its own.
                          components: [],
                        });
                      }}
                      className={`w-full rounded-lg border px-2.5 py-2 text-left text-xs font-medium transition-colors focus:outline-none ${
                        row.hasProductIssue
                          ? 'border-red-500 bg-white text-red-800'
                          : 'border-slate-300/90 bg-white text-slate-900 focus:border-[#084091] focus:ring-3 focus:ring-[#084091]/12'
                      }`}
                    >
                      <option value="">-- Select product --</option>
                      {quotableProducts.map((p) => (
                        // Every product here has Material Types: a Preview is never offered.
                        <option key={p.id} value={p.id}>
                          {productPickerLabel(p)}
                        </option>
                      ))}
                    </select>

                    {row.hasProductIssue && (
                      <div className="text-[11px] font-semibold text-red-700">
                        {row.productIsPreview ? (
                          <>
                            Product &ldquo;{product?.name ?? item.fallbackProductName}&rdquo; has
                            no material types - a Preview cannot be quoted. Please select a
                            replacement.
                          </>
                        ) : row.colorsAllUnavailable || item.productIssue === 'no-colors' ? (
                          // The server's own sentence, so the row says before the attempt
                          // what issuing the Line would say after it (ADR-0013).
                          <>{noAvailableColorsReason(product?.name ?? item.fallbackProductName ?? '')}</>
                        ) : (
                          <>
                            Product &ldquo;{item.fallbackProductName}&rdquo; is no longer
                            available - please select a replacement.
                          </>
                        )}
                      </div>
                    )}

                    {showProductDetails && product && (
                      <div className={`${SECOND_LINE} gap-2.5`}>
                        <ProductThumbnail
                          imagePath={product.image_path}
                          alt={product.name}
                          sizeClass="h-9 w-9"
                        />
                        <span className="text-xs font-medium text-slate-800">
                          {product.name}
                        </span>
                        {row.basePriceCents !== null && (
                          <span className="font-mono text-[11px] text-slate-500">
                            ({formatCAD(row.basePriceCents)}
                            {rowPrice.suffix})
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </td>

                {/* Step 1b: Material Type selection (options come from the selected product) */}
                <td className="px-4 py-3 align-top text-left">
                  {showProductDetails && product ? (
                    productMaterials.length > 0 ? (
                      <select
                        value={item.material_type}
                        onChange={(e) => {
                          onUpdateRow(item.rowKey, {
                            material_type: e.target.value,
                            sizeResolution: noSizeResolution(),
                          });
                        }}
                        className={`w-full rounded-lg border px-2.5 py-2 text-left text-xs font-medium transition-colors focus:outline-none ${
                          row.hasMaterialIssue
                            ? 'border-red-500 bg-white text-red-800'
                            : 'border-slate-300/90 bg-white text-slate-900 focus:border-[#084091] focus:ring-3 focus:ring-[#084091]/12'
                        }`}
                      >
                        <option value="">-- Select material type --</option>
                        {productMaterials.map((m) => (
                          <option key={m.id} value={m.name}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="block text-xs text-slate-400">
                        No materials defined for this product
                      </span>
                    )
                  ) : (
                    <span className="block text-xs text-slate-400">Select product first</span>
                  )}
                </td>

                {/* Step 1c: Size selection — exactly the sizes saved for the selected
                    material type. Required when the type has sizes; a type without
                    sizes says "No sizes defined" and quotes at its general price.
                    Sizes are added in the catalog, never from the quote. */}
                <td
                  className={`px-4 py-3 align-top text-left ${
                    row.hasSizeIssue ? 'bg-red-50' : ''
                  }`}
                >
                  {showColorStage ? (
                    row.selectedMaterial ? (
                      <div className="space-y-2">
                        {row.materialSizes.length > 0 ? (
                          <>
                            <select
                              value={item.sizeResolution.size_id ?? ''}
                              onChange={(e) => {
                                const val = e.target.value ? Number(e.target.value) : null;
                                const size =
                                  val !== null
                                    ? row.materialSizes.find((s) => s.id === val) ?? null
                                    : null;
                                onUpdateRow(item.rowKey, {
                                  sizeResolution: {
                                    size_id: val,
                                    sizeIssue: null,
                                    fallbackSizeLabel: size ? formatSizeLabel(size) : null,
                                  },
                                });
                              }}
                              className={`w-full rounded-lg border px-2.5 py-2 text-left text-xs font-medium transition-colors focus:outline-none ${
                                row.hasSizeIssue
                                  ? 'border-red-500 bg-white text-red-800'
                                  : 'border-slate-300/90 bg-white text-slate-900 focus:border-[#084091] focus:ring-3 focus:ring-[#084091]/12'
                              }`}
                            >
                              <option value="">-- Select size --</option>
                              {row.materialSizes.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {formatSizeLabel(s) ?? `#${s.id}`}
                                </option>
                              ))}
                            </select>

                            {row.hasSizeIssue && (
                              <div className="text-[11px] font-semibold text-red-700">
                                Size &ldquo;
                                {item.sizeResolution.fallbackSizeLabel ?? `#${item.sizeResolution.size_id}`}
                                &rdquo; no longer available, please select a new one.
                              </div>
                            )}

                            {row.selectedSize && !row.hasSizeIssue && (
                              <div className={`${SECOND_LINE} gap-2 pl-2.5`}>
                                <span className="text-xs font-medium text-slate-800">
                                  {formatSizeLabel(row.selectedSize)}
                                </span>
                                <span className="font-mono text-[11px] text-slate-500">
                                  ({formatCAD(row.selectedSize.price_per_lf_cents)}
                                  {rowPrice.suffix})
                                </span>
                              </div>
                            )}
                          </>
                        ) : (
                          <span className="block text-xs text-slate-400">
                            No sizes defined
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="block text-xs text-slate-400">
                        Select material type first
                      </span>
                    )
                  ) : (
                    <span className="block text-xs text-slate-400">Select product first</span>
                  )}
                </td>

                {/* Step 2: Color selection (hidden until product selected) */}
                <td
                  className={`px-4 py-3 align-top text-left ${
                    row.hasColorIssue ? 'bg-red-50' : ''
                  }`}
                >
                  {showColorStage ? (
                    !row.colorRequired && !row.hasColorIssue ? (
                      <span className="block text-xs text-slate-400">
                        {row.colorsAllUnavailable ? 'No available colors' : 'No colors defined'}
                      </span>
                    ) : (
                    <div className="space-y-2">
                      <select
                        value={item.color_id ?? ''}
                        onChange={(e) => {
                          const val = e.target.value ? Number(e.target.value) : null;
                          onUpdateRow(item.rowKey, {
                            color_id: val,
                            colorIssue: null,
                          });
                        }}
                        className={`w-full rounded-lg border px-2.5 py-2 text-left text-xs font-medium transition-colors focus:outline-none ${
                          row.hasColorIssue
                            ? 'border-red-500 bg-white text-red-800'
                            : 'border-slate-300/90 bg-white text-slate-900 focus:border-[#084091] focus:ring-3 focus:ring-[#084091]/12'
                        }`}
                      >
                        <option value="">-- Select color --</option>
                        {row.colorOptions.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>

                      {row.hasColorIssue && (
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-red-700">
                          {item.fallbackColorHex && (
                            <span
                              className="inline-block h-3 w-4 shrink-0 rounded border border-red-300"
                              style={{ backgroundColor: item.fallbackColorHex }}
                            />
                          )}
                          <span>
                            Color &ldquo;{item.fallbackColorName}&rdquo; no longer available, please select a new one.
                          </span>
                        </div>
                      )}

                      {colorAvailable && color && !row.hasColorIssue && (
                        <div className={`${SECOND_LINE} gap-2.5`}>
                          <span
                            className="inline-block h-4 w-6 shrink-0 rounded border border-slate-200"
                            style={{ backgroundColor: color.hex_code }}
                          />
                          <span className="text-xs font-medium text-slate-800">
                            {color.name}
                          </span>
                        </div>
                      )}
                    </div>
                    )
                  ) : (
                    <span className="block text-xs text-slate-400">
                      Select product first
                    </span>
                  )}
                </td>

                {/* Step 2b: the Components this Product declares, in the column after
                    Color. A Product whose catalog declaration is empty says so and offers
                    no window, so nothing opens onto nothing (ADR-0005). Once parts are added,
                    the smaller count sits below the Edit action, outside the button's name. */}
                <td className="px-4 py-3 align-top text-left">
                  {showProductDetails && product ? (
                    componentsColumn === 'none-declared' ? (
                      <span className="block text-xs text-slate-400">
                        No components defined
                      </span>
                    ) : (
                      <div className="flex flex-col items-start gap-1">
                        <button
                          type="button"
                          onClick={() => onOpenComponents(item.rowKey)}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors ${
                            componentsColumn === 'added'
                              ? 'border-yellow-300 bg-yellow-50 text-yellow-800 hover:border-yellow-500'
                              : 'border-[#084091] bg-white text-[#084091] hover:bg-[#084091] hover:text-white'
                          }`}
                          title="Add or adjust the components supplied with this product"
                        >
                          {componentsColumn === 'added' ? (
                            <>
                              <Pencil className="h-3 w-3" aria-hidden="true" />
                              Edit components
                            </>
                          ) : (
                            <>
                              <Plus className="h-3 w-3" />
                              Add components
                            </>
                          )}
                        </button>
                        {componentsColumn === 'added' && (
                          <span className="text-[10px] font-medium text-slate-500">
                            {`(${componentCountLabel(row.components.length)})`}
                          </span>
                        )}
                      </div>
                    )
                  ) : (
                    <span className="block text-xs text-slate-400">Select product first</span>
                  )}
                </td>

                {/* Step 3: Unit + quantity input — or neither, for a Fixed Price Line */}
                {showsMoneyColumns && (
                  <td className="px-4 py-3 align-top text-right">
                    {showPricingAndLfStage && unitWords ? (
                      <div className="ml-auto flex w-fit items-center justify-end gap-1.5">
                        {/* What the Product is sold in, said rather than offered:
                            a Line may not bill in a measure its Product does not. */}
                        <span
                          className="text-xs font-medium text-slate-600"
                          title={`This product is sold in ${unitWords.choice}`}
                        >
                          {unitWords.quantityEntryLabel}
                        </span>
                        <input
                          type="number"
                          step={unitWords.whole ? '1' : '0.01'}
                          min={unitWords.whole ? '1' : '0.01'}
                          value={item.quantity_input}
                          onChange={(e) =>
                            onUpdateRow(item.rowKey, { quantity_input: e.target.value })
                          }
                          placeholder={unitWords.whole ? '0' : '0.00'}
                          aria-label={`Quantity (${unitWords.symbol})`}
                          className="block w-24 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-right font-mono text-xs tabular-nums text-slate-900 focus:border-[#084091] focus:outline-none"
                        />
                      </div>
                    ) : (
                      // Nothing multiplies a Fixed Price Line, so it shows no quantity
                      // and invites none to be typed (ADR-0011).
                      <span
                        className="block text-xs text-slate-300"
                        title={
                          showPricingAndLfStage
                            ? 'This product is sold at a fixed price'
                            : undefined
                        }
                      >
                        {NO_QUANTITY}
                      </span>
                    )}
                  </td>
                )}

                {/* Step 3b: Notes — per-line note, printed as-is (empty stays empty) */}
                {showsNotesColumn && (
                  <td className="px-4 py-3 align-top text-left">
                    <textarea
                      rows={2}
                      maxLength={500}
                      value={item.note_input}
                      onChange={(e) =>
                        onUpdateRow(item.rowKey, { note_input: e.target.value })
                      }
                      placeholder="Optional"
                      aria-label="Additional note"
                      className="block w-full resize-y rounded-md border border-slate-300 bg-white px-2 py-1.5 text-left text-xs leading-snug text-slate-800 placeholder:text-slate-400 focus:border-[#084091] focus:outline-none"
                    />
                  </td>
                )}

                {/* Step 3c: Line Total */}
                {showsMoneyColumns && (
                  <td className="px-4 py-3 align-top text-right font-mono text-sm font-semibold tabular-nums text-[#2a6f3b]">
                    {showPricingAndLfStage && row.lineTotalCents > 0 ? (
                      <div>{formatCAD(row.lineTotalCents)}</div>
                    ) : (
                      <span className="block text-xs font-normal text-slate-300">
                        $0.00
                      </span>
                    )}
                  </td>
                )}

                <td className="px-4 py-3 align-top text-right">
                  <button
                    type="button"
                    onClick={() => onRemoveRow(item.rowKey)}
                    className="ui-btn-icon-danger"
                    title="Remove line item"
                    aria-label="Remove line item"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </td>
              </tr>

              {/* The Components this Product carries, one row each beneath it. A
                  Component reads as part of the Product above it: indented, tinted,
                  and marked with a left accent. It is adjusted on its own row — the
                  window is how Components are added and removed, not the only way to
                  change one — and it carries no note (GLOSSARY), so that cell shows a
                  muted dash and takes no typing. No cell here wraps a note, so every
                  column is centred on the row's own height: the word that says why a
                  part cannot be sold, set under the Color, deepens the row for the
                  name, the pickers and the amount alike. */}
              {row.components.map((component, index) => {
                const componentProduct = component.product;
                const componentMaterials = componentProduct?.materials ?? [];
                const componentMaterial = component.material;
                const componentSizes = componentMaterial?.sizes ?? [];
                const componentUnitWords =
                  component.unit === null ? null : UNIT_WORDS[component.unit];
                const componentName = componentNameLabel(
                  componentProduct,
                  component.component.fallbackProductName,
                  component.component.product_id
                );
                const canChooseMaterial =
                  componentProduct !== null && componentMaterials.length > 0;
                // A Component whose own Product cannot be sold — Unavailable, a Preview
                // or gone — offers no edit that could make it priceable, so its row
                // says why and closes, exactly as the window does with such a row.
                const editable = component.status === 'available';
                // A part of a row that is out of the price is out of it too, and says so on its
                // own row: the control is closed rather than left to be refused later.
                const billed = goodComponentBills(rowBilled, component.inTotal);

                return (
                  <tr
                    key={`${item.rowKey}-component-${index}`}
                    className="ui-table-subrow bg-slate-50/80 text-slate-600"
                  >
                    {/* Unnumbered: the first column counts Products, as the footer does. */}
                    <td className="border-l-[3px] border-l-[#084091]/35 px-4 py-2 align-middle text-left" />

                    <td className="px-4 py-2 pl-8 align-middle text-left">
                      <div className="space-y-1">
                        {/* The price state reads beside the name, so a Component keeps to
                            one line and leaves a reason, when it has one, beneath. */}
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-medium text-slate-800">
                            {componentName}
                          </span>
                          <IncludeInPricePill
                            inTotal={billed}
                            disabled={!editable}
                            title="Whether this Component is charged on top of its Product"
                            locked={componentsLockedOutOfPrice(rowBilled)}
                            onToggle={() =>
                              onUpdateComponent(item.rowKey, index, {
                                in_total: !component.inTotal,
                              })
                            }
                          />
                        </div>
                        {component.status !== 'available' && (
                          <span className="block text-[10px] font-semibold text-red-700">
                            {component.status === 'deleted'
                              ? 'No longer in the catalog'
                              : component.status === 'undeclared'
                                ? 'No longer declared for this Product'
                                : component.status === 'no-colors'
                                  ? 'No available colors - every Color it offers is withheld'
                                  : productStatusLabel(component.status)}
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="px-4 py-2 align-middle text-left">
                      {canChooseMaterial ? (
                        <select
                          value={componentMaterial ? component.component.material_type : ''}
                          disabled={!editable}
                          onChange={(e) =>
                            onUpdateComponent(
                              item.rowKey,
                              index,
                              withComponentMaterialType(component.component, e.target.value)
                            )
                          }
                          aria-label={`Material Type for ${componentName}`}
                          className="w-full rounded-md border border-slate-300/90 bg-white px-2 py-1 text-left text-xs font-medium text-slate-900 focus:border-[#084091] focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                        >
                          <option value="">-- Select material type --</option>
                          {componentMaterials.map((material) => (
                            <option key={material.id} value={material.name}>
                              {material.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="block text-xs text-slate-400">—</span>
                      )}
                    </td>

                    <td className="px-4 py-2 align-middle text-left">
                      {componentMaterial && componentSizes.length > 0 ? (
                        <select
                          value={component.component.size_id ?? ''}
                          disabled={!editable}
                          onChange={(e) =>
                            onUpdateComponent(item.rowKey, index, {
                              size_id: e.target.value ? Number(e.target.value) : null,
                            })
                          }
                          aria-label={`Size for ${componentName}`}
                          className="w-full rounded-md border border-slate-300/90 bg-white px-2 py-1 text-left text-xs font-medium text-slate-900 focus:border-[#084091] focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                        >
                          <option value="">-- Select size --</option>
                          {componentSizes.map((size) => (
                            <option key={size.id} value={size.id}>
                              {formatSizeLabel(size) ?? `#${size.id}`}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="block text-xs text-slate-400">
                          {componentMaterial ? 'No sizes' : '—'}
                        </span>
                      )}
                    </td>

                    <td className="px-4 py-2 align-middle text-left">
                      {componentProduct ? (
                        component.colorOptions.length === 0 ? (
                          // The part's own offer is empty: every Color it offers is
                          // withheld, which is not the same as offering none (ADR-0013).
                          <span className="block text-xs text-slate-400">
                            {component.status === 'no-colors'
                              ? 'No available colors'
                              : 'No colors defined'}
                          </span>
                        ) : (
                          <select
                            value={component.component.color_id ?? ''}
                            disabled={!editable}
                            onChange={(e) =>
                              onUpdateComponent(item.rowKey, index, {
                                color_id: e.target.value ? Number(e.target.value) : null,
                              })
                            }
                            aria-label={`Color for ${componentName}`}
                            className="w-full rounded-md border border-slate-300/90 bg-white px-2 py-1 text-left text-xs font-medium text-slate-900 focus:border-[#084091] focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                          >
                            <option value="">-- Select color --</option>
                            {component.colorOptions.map((color) => (
                              <option key={color.id} value={color.id}>
                                {color.name}
                              </option>
                            ))}
                          </select>
                        )
                      ) : (
                        <span className="block text-xs text-slate-400">—</span>
                      )}
                      {component.color && component.color.is_available !== 1 && (
                        <span className="mt-1 block text-[10px] font-semibold text-red-700">
                          {component.color.name} no longer available
                        </span>
                      )}
                      {/* A Color the catalog has lost: the copy kept the name it was
                          sold under, so the row says what to replace. */}
                      {!component.color && component.component.fallbackColorName && (
                        <span className="mt-1 block text-[10px] font-semibold text-red-700">
                          {component.component.fallbackColorName} no longer available
                        </span>
                      )}
                    </td>

                    {/* The Components column beneath a Component, after Color: a quote is
                        one level deep, so a part's own Components stay out of it. */}
                    <td
                      className="px-4 py-2 align-middle text-left text-xs text-slate-400"
                      title="A quote is one level deep: a Component's own Components stay out of it"
                    >
                      —
                    </td>

                    {showsMoneyColumns && (
                      <td className="px-4 py-2 align-middle text-right">
                        {componentUnitWords === null ? (
                          // A Fixed Price part has no quantity to type, and shows none.
                          <span
                            className="block text-xs text-slate-300"
                            title="This component is sold at a fixed price"
                          >
                            {NO_QUANTITY}
                          </span>
                        ) : (
                          <div className="ml-auto flex w-fit items-center justify-end gap-1.5">
                            {/* A Component is a Product: its own Unit, said the same way. */}
                            <span
                              className="text-[11px] font-medium text-slate-600"
                              title={`This component is sold in ${componentUnitWords.choice}`}
                            >
                              {componentUnitWords.quantityEntryLabel}
                            </span>
                            <input
                              type="number"
                              step={componentUnitWords.whole ? '1' : '0.01'}
                              min={componentUnitWords.whole ? '1' : '0.01'}
                              value={component.component.quantity_input}
                              disabled={!editable}
                              onChange={(e) =>
                                onUpdateComponent(item.rowKey, index, {
                                  quantity_input: e.target.value,
                                })
                              }
                              placeholder={componentUnitWords.whole ? '0' : '0.00'}
                              aria-label={`Quantity for ${componentName}`}
                              className="block w-20 rounded-md border border-slate-300 bg-white px-2 py-1 text-right font-mono text-xs tabular-nums text-slate-900 focus:border-[#084091] focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                            />
                          </div>
                        )}
                      </td>
                    )}

                    {/* The Notes column reads from the left edge, so a Component's dash
                        sits where its Product's note above it begins. */}
                    {showsNotesColumn && (
                      <td
                        className="px-4 py-2 align-middle text-left text-xs text-slate-400"
                        title="A Component carries no note"
                      >
                        —
                      </td>
                    )}

                    {showsMoneyColumns && (
                      <td className="px-4 py-2 align-middle text-right">
                        <span
                          className={`font-mono text-xs tabular-nums ${
                            billed ? 'text-[#2a6f3b]' : 'text-slate-400'
                          }`}
                        >
                          {formatCAD(component.totalCents)}
                        </span>
                      </td>
                    )}

                    <td className="px-4 py-2 align-middle text-right" />
                  </tr>
                );
              })}
              </Fragment>
            );
          })}
        </tbody>

        {footer}
      </table>
    </div>
  );
}
