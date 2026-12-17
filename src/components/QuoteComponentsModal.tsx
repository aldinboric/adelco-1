import { Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { lineTotalCents } from '../../shared/lineTotal.ts';
import { soleMaterialTypeName } from '../../shared/materialType.ts';
import { offeredColors, offersNoAvailableColors } from '../../shared/productColor.ts';
import { productStatus, type ProductStatus } from '../../shared/preview.ts';
import {
  componentRowName,
  componentRowProblem,
  repeatedComponentMessage,
  repeatedComponentRowIndex,
} from '../../shared/quoteComponents.ts';
import {
  componentsLockedOutOfPrice,
  goodComponentBills,
} from '../../shared/serviceGoods.ts';
import { formatSizeLabel, resolvePricePerLfCents } from '../../shared/size.ts';
import { NO_QUANTITY, productUnit, UNIT_WORDS } from '../../shared/unit.ts';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { COMPONENTS_LOCKED_OUT_OF_PRICE_TITLE } from './IncludeInPricePill';
import type { MetalColor, MetalProduct, QuoteDraftComponent } from '../types';
import { componentNameLabel } from '../utils/components';
import { formatCAD } from '../utils/format';

/**
 * The window that adds a Product's Components to its Line. It opens with exactly what the
 * Line already carries — nothing is pre-filled from the declaration, so no part is attached
 * to the Product without being chosen — and the Product's declared Components (ADR-0005) are
 * offered through the add control. Every row it confirms is a Component priced from its own
 * Material Type and Size, and billed in its own Product's Unit (ADR-0011); until it is
 * confirmed, the row says what it would bill — grey while it is out of the total, green once
 * it is in — so the figure can be read before the window closes. A declared part
 * that has gone Unavailable, become a Preview, or offers no Color it can still be sold in
 * stays in the list, disabled with its reason: hiding it would make an incomplete kit look
 * complete.
 */

/** One row of the window, as it is edited: choices before they become a quote Line. */
interface ComponentRowDraft {
  key: string;
  /** The Component's own Product, or null when a Copied Quote kept a part the catalog lost. */
  productId: number | null;
  /** The name that part was sold under, so a row the catalog has lost is still nameable. */
  fallbackProductName: string;
  materialType: string;
  sizeId: number | null;
  colorId: number | null;
  quantityInput: string;
  inTotal: boolean;
}

export interface QuoteComponentsModalProps {
  /** The Product whose Components these are, for the window's title and its refusals. */
  productName: string;
  /** The Products the catalog declares as this one's Components, offered by the add control. */
  declared: readonly MetalProduct[];
  /** What the Line already carries, so reopening the window shows it to adjust or remove. */
  existing: readonly QuoteDraftComponent[];
  colors: readonly MetalColor[];
  /**
   * Whether the Product these parts belong to is itself in the price, read from `serviceGoods`:
   * false for the goods a Service's amount already covers. Nothing inside a row that is out of
   * the price may be in it (GLOSSARY: Include in Price), so every row states that it is out of it
   * and the control that would move one in is closed.
   */
  productInTotal?: boolean;
  onConfirm: (components: QuoteDraftComponent[]) => void;
  onCancel: () => void;
}

let nextRowKey = 0;
function newRowKey(): string {
  nextRowKey += 1;
  return `component-row-${nextRowKey}`;
}

function emptyRow(productId: number): ComponentRowDraft {
  return {
    key: newRowKey(),
    productId,
    fallbackProductName: '',
    materialType: '',
    sizeId: null,
    colorId: null,
    quantityInput: '',
    // Every Component starts out of the total, so attaching parts never raises a price.
    inTotal: false,
  };
}

function rowFromDraft(component: QuoteDraftComponent): ComponentRowDraft {
  return {
    key: newRowKey(),
    productId: component.product_id,
    fallbackProductName: component.fallbackProductName ?? '',
    materialType: component.material_type,
    sizeId: component.size_id,
    colorId: component.color_id,
    quantityInput: component.quantity_input,
    inTotal: component.in_total,
  };
}

/**
 * A row that names its part, and so can become a Component of the Line. The gate that refuses
 * a row naming no Product refuses it by name, so this predicate takes no decision of its own:
 * it carries that proof into the type, which a row's own shape cannot state. A row with no
 * Color is a different question, and the answer runs the other way round — it is whole
 * whenever its own Product offers no Color it can be sold in (ADR-0009), and it travels with
 * `color_id: null` exactly as the server stores it.
 */
interface CompleteComponentRow extends ComponentRowDraft {
  productId: number;
}

function isCompleteComponentRow(row: ComponentRowDraft): row is CompleteComponentRow {
  return row.productId !== null;
}

/**
 * Where a row's part stands; `undeclared` when the catalog no longer offers it to this Product,
 * and `no-colors` when it offers Colors it can be sold in none of (ADR-0013).
 */
type ComponentRowStatus = ProductStatus | 'undeclared' | 'no-colors';

function rowStatus(
  row: ComponentRowDraft,
  productById: Map<number, MetalProduct>,
  colors: readonly MetalColor[]
): ComponentRowStatus {
  const product = row.productId === null ? undefined : productById.get(row.productId);
  if (!product) return 'undeclared';
  const status = productStatus(product.materials, product.is_available === 1);
  if (status !== 'available') return status;
  return offersNoAvailableColors(product, colors) ? 'no-colors' : 'available';
}

/** What the row's part is called, however the catalog still knows it. */
function componentName(row: ComponentRowDraft, productById: Map<number, MetalProduct>): string {
  const product = row.productId === null ? null : productById.get(row.productId) ?? null;
  return componentNameLabel(product, row.fallbackProductName, row.productId);
}

/** How each state reads on the row itself; null where nothing is wrong. */
const ROW_STATUS_REASON: Record<ComponentRowStatus, string | null> = {
  undeclared: 'No longer declared - remove it, or declare it again in Products',
  preview: 'Preview - no Material Types, so nothing to price it from',
  unavailable: 'Unavailable - not sold right now',
  'no-colors': 'No available colors - every Color it offers is withheld',
  available: null,
};

export function QuoteComponentsModal({
  productName,
  declared,
  existing,
  colors,
  productInTotal = true,
  onConfirm,
  onCancel,
}: QuoteComponentsModalProps) {
  const [rows, setRows] = useState<ComponentRowDraft[]>(() =>
    // What is already on the Line is what the window shows. A Line carrying none opens empty:
    // the declared Components are proposed by the add control below, never pre-filled, so no
    // part rides onto the Product without being chosen.
    existing.map(rowFromDraft)
  );
  const [error, setError] = useState<string | null>(null);

  // Escape dismisses the window with whatever the Line already carried.
  useEscapeToClose(true, onCancel);

  const productById = useMemo(
    () => new Map(declared.map((product) => [product.id, product])),
    [declared]
  );
  const availableColors = colors.filter((color) => color.is_available === 1);
  // The Colors a row may choose from are its own Product's (ADR-0009).
  const rowColorOptions = (row: ComponentRowDraft): typeof availableColors => {
    const product = row.productId === null ? null : productById.get(row.productId) ?? null;
    return product ? offeredColors(product, availableColors) : [];
  };
  /** Whether the row is held to a Color at all: false when its part offers none it could sell. */
  const rowColorRequired = (row: ComponentRowDraft): boolean => rowColorOptions(row).length > 0;

  /** The Unit the row bills in: its own Product's, and nothing the row can choose. */
  const rowUnit = (row: ComponentRowDraft) =>
    productUnit(row.productId === null ? null : productById.get(row.productId) ?? null);

  const updateRow = (key: string, patch: Partial<ComponentRowDraft>) => {
    setError(null);
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  };

  const removeRow = (key: string) => {
    setError(null);
    setRows((current) => current.filter((row) => row.key !== key));
  };

  const addRow = (productId: number) => {
    setError(null);
    const product = productById.get(productId) ?? null;
    // A Component whose Product offers one Material Type gets it chosen, like the quote's own
    // Product picker: the row opens one answer away from complete instead of two.
    setRows((current) => [
      ...current,
      { ...emptyRow(productId), materialType: product ? soleMaterialTypeName(product.materials) : '' },
    ]);
  };

  /** Why the catalog says this part cannot be added, or null when it can. */
  const disabledReasonFor = (row: ComponentRowDraft, index: number): string | null => {
    const rowName = componentRowName(index + 1, componentName(row, productById));
    switch (rowStatus(row, productById, colors)) {
      case 'undeclared':
        return `${rowName}: no longer declared as a component of this product, so it cannot be added. Remove it.`;
      case 'preview':
        return `${rowName}: a Preview has no Material Types to price it from, so it cannot be added. Remove it, or complete it in Products first.`;
      case 'unavailable':
        return `${rowName}: Unavailable, so it cannot be added. Remove it from the window, or make it available again.`;
      case 'no-colors':
        return `${rowName}: offers no available colors, so it cannot be added. Remove it from the window, or make one of its Colors available again.`;
      case 'available':
        return null;
    }
  };

  /** Why a row cannot be confirmed, or null when it can. Names the row, so it can be found. */
  const problemForRow = (row: ComponentRowDraft, index: number): string | null => {
    const disabled = disabledReasonFor(row, index);
    if (disabled !== null) return disabled;

    const material =
      (row.productId === null ? undefined : productById.get(row.productId))?.materials.find(
        (m) => m.name === row.materialType.trim()
      ) ?? null;
    return componentRowProblem({
      rowNumber: index + 1,
      componentName: componentName(row, productById),
      // A Material Type that is no longer offered reads as unchosen, so the row asks for it.
      materialType: material ? row.materialType : '',
      sizeCount: material?.sizes.length ?? 0,
      sizeId: row.sizeId,
      colorId:
        row.colorId !== null && rowColorOptions(row).some((color) => color.id === row.colorId)
          ? row.colorId
          : null,
      colorRequired: rowColorRequired(row),
      quantity: Number(row.quantityInput),
      unit: rowUnit(row),
    });
  };

  /**
   * What the row would bill once confirmed: its own Size's Price, else its Material Type's, at
   * the quantity typed in the Unit the part is sold in — the same shared arithmetic the quote
   * and the server use, so the figure here and the one under the Product cannot disagree
   * (ADR-0010, ADR-0011). Null while the row is still missing a choice: what has not been
   * chosen cannot be priced, and a figure that guessed would be worse than none.
   */
  const totalForRow = (row: ComponentRowDraft, index: number): number | null => {
    if (problemForRow(row, index) !== null) return null;

    const product = row.productId === null ? null : productById.get(row.productId) ?? null;
    const material = product?.materials.find((m) => m.name === row.materialType.trim()) ?? null;
    const size =
      row.sizeId === null ? null : material?.sizes.find((s) => s.id === row.sizeId) ?? null;
    const pricePerUnitCents = resolvePricePerLfCents({
      size,
      materialType: material,
      product,
      materialTypes: product?.materials ?? [],
    });
    const unit = rowUnit(row);
    return lineTotalCents({
      quantity: unit === null ? null : Number(row.quantityInput),
      pricePerUnitCents,
    });
  };

  const handleConfirm = () => {
    const problems = rows
      .map((row, index) => problemForRow(row, index))
      .filter((problem): problem is string => problem !== null);
    if (problems.length > 0) {
      setError(problems[0]);
      return;
    }

    // The same part may appear twice only as another variant; an identical row would bill it
    // twice, which is the accident this window exists to prevent. Whether a Color is required
    // is part of the variant: a part whose Product offers none is complete without one, and
    // two such rows name the same part all the same.
    const repeated = repeatedComponentRowIndex(
      rows.map((row) => ({
        productId: row.productId,
        materialType: row.materialType,
        sizeId: row.sizeId,
        colorId: row.colorId,
        colorRequired: rowColorRequired(row),
      }))
    );
    if (repeated !== null) {
      const name = componentName(rows[repeated], productById);
      setError(repeatedComponentMessage(repeated + 1, name));
      return;
    }

    // No row is dropped here: the gate above has already refused every row that could not be
    // a Component, naming it. What this carries is the proof rather than a decision — a row
    // without a Color is whole when its own Product offers none (ADR-0009), and travels with
    // `color_id: null` instead of vanishing.
    const components: QuoteDraftComponent[] = rows.filter(isCompleteComponentRow).map((row) => ({
      product_id: row.productId,
      material_type: row.materialType.trim(),
      size_id: row.sizeId,
      color_id: row.colorId,
      quantity_input: rowUnit(row) === null ? '' : String(Number(row.quantityInput)),
      // A part of a Product that is out of the price is stored out of it too, whatever the
      // window was opened on: one cost cannot sit inside two amounts.
      in_total: goodComponentBills(productInTotal, row.inTotal),
    }));
    onConfirm(components);
  };

  return (
    <div className="ui-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="components-title">
      <div className="flex min-h-full items-center justify-center p-4">
        <div className="ui-modal-panel flex max-h-[85vh] max-w-5xl flex-col overflow-hidden">
          <div className="ui-modal-header shrink-0">
            <div className="min-w-0">
              <h3 id="components-title" className="text-base font-semibold text-slate-900">
                Components for {productName}
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Parts supplied with this Product. Each is priced from its own Material Type and
                Size, and counted in the Grand Total only when Include in price is on.
              </p>
            </div>
            <button type="button" onClick={onCancel} className="ui-icon-btn" aria-label="Close">
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto px-6 py-5">
            {error && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                {error}
              </div>
            )}

            <div className="overflow-x-auto rounded-xl border border-slate-200/90">
              {/* The window's table wears the quote's own grid: the same header, the same rules
                  between the columns, and the same cells — so a Component reads here the way it
                  reads under its Product once the window closes. Its own two columns stand last:
                  what a part would bill — grey while it is out of the total, green once it is in
                  — and, after it, the switch that decides whether the Grand Total carries it. */}
              <table className="ui-table-grid w-full min-w-max border-collapse text-left text-sm">
                <thead>
                  <tr className="ui-table-head">
                    <th className="px-4 py-3 min-w-[9rem] text-left">Component</th>
                    <th className="px-4 py-3 min-w-[8rem] text-left">Material Type</th>
                    <th className="px-4 py-3 min-w-[8rem] text-left">Size</th>
                    <th className="px-4 py-3 min-w-[8rem] text-left">Color</th>
                    <th className="px-4 py-3 w-44 text-right">Quantity</th>
                    <th className="px-4 py-3 w-24 text-right">Total Price</th>
                    <th className="px-4 py-3 w-[7rem] text-center">Include in price</th>
                    <th className="px-4 py-3 w-12 text-right" aria-label="Remove component" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => {
                    const product =
                      row.productId === null ? undefined : productById.get(row.productId);
                    const name = componentName(row, productById);
                    const status = rowStatus(row, productById, colors);
                    const disabled = status !== 'available';
                    const materials = product?.materials ?? [];
                    const material = materials.find((m) => m.name === row.materialType.trim()) ?? null;
                    const sizes = material?.sizes ?? [];
                    const unit = rowUnit(row);
                    const unitWords = unit === null ? null : UNIT_WORDS[unit];
                    const totalCents = totalForRow(row, index);
                    // Whether this part is charged: only inside a Product that is itself in the
                    // price, so a part of one that is out of it reads carried whatever its own
                    // switch still says (GLOSSARY: Include in Price).
                    const billed = goodComponentBills(productInTotal, row.inTotal);

                    return (
                      <tr
                        key={row.key}
                        className={`transition-colors ${
                          disabled ? 'bg-slate-50/80' : 'bg-white hover:bg-slate-50/60'
                        }`}
                      >
                        <td className="px-4 py-3 align-top text-left">
                          <div className="space-y-1">
                            <span className="block text-xs font-medium text-slate-800">{name}</span>
                            {disabled && (
                              <span className="block text-[11px] font-semibold text-red-700">
                                {ROW_STATUS_REASON[status]}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="px-4 py-3 align-top text-left">
                          <select
                            value={material ? row.materialType : ''}
                            disabled={disabled}
                            onChange={(e) =>
                              updateRow(row.key, {
                                materialType: e.target.value,
                                // A Size belongs to one Material Type, so it does not travel.
                                sizeId: null,
                              })
                            }
                            aria-label={`Material Type for ${name}`}
                            className="w-full rounded-lg border border-slate-300/90 bg-white px-2.5 py-2 text-left text-xs font-medium text-slate-900 transition-colors focus:border-[#084091] focus:outline-none focus:ring-3 focus:ring-[#084091]/12 disabled:bg-slate-100 disabled:text-slate-400"
                          >
                            <option value="">-- Select material type --</option>
                            {materials.map((m) => (
                              <option key={m.id} value={m.name}>
                                {m.name}
                              </option>
                            ))}
                          </select>
                        </td>

                        <td className="px-4 py-3 align-top text-left">
                          {material && sizes.length > 0 ? (
                            <select
                              value={row.sizeId ?? ''}
                              disabled={disabled}
                              onChange={(e) =>
                                updateRow(row.key, {
                                  sizeId: e.target.value ? Number(e.target.value) : null,
                                })
                              }
                              aria-label={`Size for ${name}`}
                              className="w-full rounded-lg border border-slate-300/90 bg-white px-2.5 py-2 text-left text-xs font-medium text-slate-900 transition-colors focus:border-[#084091] focus:outline-none focus:ring-3 focus:ring-[#084091]/12 disabled:bg-slate-100 disabled:text-slate-400"
                            >
                              <option value="">-- Select size --</option>
                              {sizes.map((size) => (
                                <option key={size.id} value={size.id}>
                                  {formatSizeLabel(size) ?? `#${size.id}`}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="block text-xs text-slate-400">
                              {material ? 'No sizes' : 'Select material type first'}
                            </span>
                          )}
                        </td>

                        <td className="px-4 py-3 align-top text-left">
                          {rowColorOptions(row).length === 0 ? (
                            <span className="block text-xs text-slate-400">
                              {/* Offering Colors with none of them sold is not the same as
                                  offering none: the row says which (ADR-0013). */}
                              {status === 'no-colors' ? 'No available colors' : 'No colors defined'}
                            </span>
                          ) : (
                            <select
                              value={row.colorId ?? ''}
                              disabled={disabled}
                              onChange={(e) =>
                                updateRow(row.key, {
                                  colorId: e.target.value ? Number(e.target.value) : null,
                                })
                              }
                              aria-label={`Color for ${name}`}
                              className="w-full rounded-lg border border-slate-300/90 bg-white px-2.5 py-2 text-left text-xs font-medium text-slate-900 transition-colors focus:border-[#084091] focus:outline-none focus:ring-3 focus:ring-[#084091]/12 disabled:bg-slate-100 disabled:text-slate-400"
                            >
                              <option value="">-- Select color --</option>
                              {rowColorOptions(row).map((color) => (
                                <option key={color.id} value={color.id}>
                                  {color.name}
                                </option>
                              ))}
                            </select>
                          )}
                        </td>

                        <td className="px-4 py-3 align-top text-right">
                          {unitWords === null ? (
                            // A Fixed Price part has no quantity to type: its Price is charged
                            // once, so the cell says so and takes nothing (ADR-0011).
                            <span
                              className="block text-xs text-slate-300"
                              title="This component is sold at a fixed price"
                            >
                              {NO_QUANTITY}
                            </span>
                          ) : (
                            // Said, then typed: the Unit stands where the quote's own rows put
                            // it, ahead of the figure and against the right edge of the column.
                            <div className="ml-auto flex w-fit items-center justify-end gap-1.5">
                              <span
                                className={`text-[11px] font-medium ${
                                  disabled ? 'text-slate-400' : 'text-slate-600'
                                }`}
                                title={`This component is sold in ${unitWords.choice}`}
                              >
                                {unitWords.quantityEntryLabel}
                              </span>
                              <input
                                type="number"
                                step={unitWords.whole ? '1' : '0.01'}
                                min={unitWords.whole ? '1' : '0.01'}
                                value={row.quantityInput}
                                disabled={disabled}
                                onChange={(e) => updateRow(row.key, { quantityInput: e.target.value })}
                                placeholder={unitWords.whole ? '0' : '0.00'}
                                aria-label={`Quantity for ${name}`}
                                className="block w-24 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-right font-mono text-xs tabular-nums text-slate-900 focus:border-[#084091] focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                              />
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3 align-top text-right">
                          {totalCents === null ? (
                            <span
                              className="block text-xs text-slate-300"
                              title="Nothing chosen to price it from yet"
                            >
                              —
                            </span>
                          ) : (
                            // The brand green is the figure that counts toward the Grand Total;
                            // a part left out of the price keeps its amount, in the grey of one
                            // the quote carries but does not charge.
                            <span
                              className={`font-mono text-xs tabular-nums ${
                                billed ? 'text-[#2a6f3b]' : 'text-slate-400'
                              }`}
                              title={
                                billed
                                  ? 'Counted in the Grand Total'
                                  : 'Not counted in the Grand Total'
                              }
                            >
                              {formatCAD(totalCents)}
                            </span>
                          )}
                        </td>

                        <td className="px-4 py-3 align-top text-center">
                          <input
                            type="checkbox"
                            checked={billed}
                            disabled={disabled || componentsLockedOutOfPrice(productInTotal)}
                            onChange={(e) => updateRow(row.key, { inTotal: e.target.checked })}
                            aria-label={`Include in price for ${name}`}
                            title={
                              componentsLockedOutOfPrice(productInTotal)
                                ? COMPONENTS_LOCKED_OUT_OF_PRICE_TITLE
                                : 'Whether this part is charged on top of its Product'
                            }
                            className="h-4 w-4 accent-[#084091]"
                          />
                        </td>

                        <td className="px-4 py-3 align-top text-right">
                          <button
                            type="button"
                            onClick={() => removeRow(row.key)}
                            className="inline-flex cursor-pointer items-center rounded-lg border border-red-200/80 bg-white p-1.5 text-red-600 transition-colors hover:bg-red-50"
                            title="Remove this Component"
                            aria-label={`Remove ${name}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}

                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-4 py-6 text-center text-xs text-slate-500">
                        No Components on this Line - add one, or cancel to leave the quote as it is.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <select
                value=""
                onChange={(e) => addRow(Number(e.target.value))}
                disabled={declared.length === 0}
                aria-label="Add a Component"
                className="ui-input-sm max-w-[18rem] text-xs"
              >
                <option value="" disabled>
                  {declared.length === 0
                    ? 'This product declares no components'
                    : '+ Add component…'}
                </option>
                {declared.map((product) => {
                  // A part the catalog cannot sell right now is named with its reason and
                  // refused here, rather than added and refused by the row beneath (ADR-0013).
                  const noColors = offersNoAvailableColors(product, colors);
                  return (
                    <option key={product.id} value={product.id} disabled={noColors}>
                      {noColors ? `${product.name} - no available colors` : product.name}
                    </option>
                  );
                })}
              </select>
              <p className="text-[11px] text-slate-500">
                The same part may appear twice only with a different Material Type, Size or Color.
              </p>
            </div>
          </div>

          <div className="ui-modal-footer shrink-0">
            <button type="button" onClick={onCancel} className="ui-btn-secondary">
              Cancel
            </button>
            <button type="button" onClick={handleConfirm} className="ui-btn-primary">
              Confirm
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
