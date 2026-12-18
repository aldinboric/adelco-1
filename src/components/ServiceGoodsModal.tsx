// The window a Service Line's goods are added in (ADR-0021).
//
// It is the Product table a seller already quotes with — the same columns, the same pickers,
// the same components window behind each row — drawn inside a window instead of the card, so
// choosing the goods a job uses feels like quoting goods. What the window holds is a draft of
// its own: nothing reaches the quote until it is confirmed, and Cancel leaves the Line as it
// was.
//
// Two rules belong to the goods and not to a Product Quote's own rows, and both come from
// `shared/serviceGoods.ts`: a good starts out of the price beneath an All-inclusive amount and in
// it beneath a Labor one, and a Component of a good that is out of the price is locked out of it,
// since a cost can sit inside only one amount at a time. Every surface that edits a part reads
// the good's own answer — the table's rows through `rowInTotal`, the Components window through
// `productInTotal` — so the control that would move a part into the price is closed rather than
// left to be refused. What the window confirms follows the same rule, so the draft it hands back
// never disagrees with the rows the card draws.

import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  includeInPriceByDefault,
  withComponentsFollowingPrice,
} from '../../shared/serviceGoods.ts';
import type { ServiceType } from '../../shared/service.ts';
import { noSizeResolution } from '../../shared/size.ts';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import type { MetalColor, MetalProduct, QuoteDraftComponent, QuoteDraftServiceGood } from '../types';
import { computeProductRows, productRowRefusal } from '../utils/productRows';
import type { PickerWidthFloors } from '../utils/quotePickerWidths';
import { ProductLineTable, productTableColumnCount } from './ProductLineTable';
import { QuoteComponentsModal } from './QuoteComponentsModal';

let nextRowKey = 0;
function newRowKey(): string {
  nextRowKey += 1;
  return `good-row-${nextRowKey}`;
}

/** A good the seller has just added: a Product Line, and the billing state it starts in. */
function emptyGood(inTotal: boolean): QuoteDraftServiceGood {
  return {
    kind: 'product',
    rowKey: newRowKey(),
    product_id: null,
    material_type: '',
    sizeResolution: noSizeResolution(),
    color_id: null,
    quantity_input: '',
    note_input: '',
    components: [],
    in_total: inTotal,
  };
}

export interface ServiceGoodsModalProps {
  /** The Service whose goods these are, for the window's title. */
  serviceName: string;
  /** The Service Type they sit beneath, which decides what Include in Price starts as. */
  serviceType: ServiceType | null;
  /** What the Line already carries, so reopening the window shows it to adjust or remove. */
  existing: readonly QuoteDraftServiceGood[];
  productById: ReadonlyMap<number, MetalProduct>;
  quotableProducts: MetalProduct[];
  colors: readonly MetalColor[];
  widthFloors: PickerWidthFloors;
  /** Whether the quote records a quantity at all; the card's own two switches, handed down. */
  showsMoneyColumns: boolean;
  showsNotesColumn: boolean;
  onConfirm: (goods: QuoteDraftServiceGood[]) => void;
  onCancel: () => void;
}

export function ServiceGoodsModal({
  serviceName,
  serviceType,
  existing,
  productById,
  quotableProducts,
  colors,
  widthFloors,
  showsMoneyColumns,
  showsNotesColumn,
  onConfirm,
  onCancel,
}: ServiceGoodsModalProps) {
  const [goods, setGoods] = useState<QuoteDraftServiceGood[]>(() =>
    existing.map((good) => ({ ...good }))
  );
  // The good whose Components window is open, by rowKey; null while it is closed.
  const [componentsRowKey, setComponentsRowKey] = useState<string | null>(null);
  // What the window last refused, in the sentence the seller reads.
  const [error, setError] = useState<string | null>(null);

  // Escape dismisses this window with whatever the Line already carried.
  useEscapeToClose(true, onCancel);

  // The goods priced the way the card prices a Product Quote's own rows: one walk, so the
  // figure watched in this window and the figure on the merged row beneath the Service agree.
  const catalog = useMemo(() => {
    const colorById = new Map(colors.map((color) => [color.id, color]));
    const availableColors = colors.filter((color) => color.is_available === 1);
    return { productById, colorById, colors, availableColors };
  }, [productById, colors]);
  const rows = useMemo(() => computeProductRows(goods, catalog), [goods, catalog]);

  // What a good's Include in Price starts as is a property of the Service Type, so a Service
  // nobody has picked yet has no answer to give: the goods wait for the work they belong to
  // rather than taking a default the seller never chose (GLOSSARY: Include in Price).
  const typeDecidesThePrice = serviceType !== null;

  const addGood = () => {
    if (!typeDecidesThePrice) {
      setError('Choose the Service on the quote first: its Type decides whether its goods start in the price.');
      return;
    }
    // A good starts where its Service Type puts it: out of the price beneath an All-inclusive
    // amount, in it beneath a Labor one (GLOSSARY: Include in Price).
    setError(null);
    setGoods((current) => [...current, emptyGood(includeInPriceByDefault(serviceType))]);
  };

  const updateGood = (rowKey: string, patch: Partial<QuoteDraftServiceGood>) => {
    setError(null);
    setGoods((current) => current.map((good) => (good.rowKey === rowKey ? { ...good, ...patch } : good)));
  };

  /** One Component of one good changed, named by the good carrying it and its place beneath it. */
  const updateComponent = (rowKey: string, index: number, patch: Partial<QuoteDraftComponent>) => {
    setError(null);
    setGoods((current) =>
      current.map((good) =>
        good.rowKey === rowKey
          ? {
              ...good,
              components: good.components.map((component, position) =>
                position === index ? { ...component, ...patch } : component
              ),
            }
          : good
      )
    );
  };

  const removeGood = (rowKey: string) => {
    setError(null);
    setGoods((current) => current.filter((good) => good.rowKey !== rowKey));
  };

  // The Components window, resolved from the good it was opened on: the Product's declared parts
  // and whatever the good already carries.
  const componentsTarget = useMemo(() => {
    if (componentsRowKey === null) return null;
    const row = rows.find((candidate) => candidate.item.rowKey === componentsRowKey);
    if (!row || !row.product) return null;
    const declared = (row.product.component_ids ?? [])
      .map((id) => productById.get(id))
      .filter((product): product is MetalProduct => Boolean(product));
    return { rowKey: componentsRowKey, product: row.product, declared, existing: row.item.components };
  }, [componentsRowKey, rows, productById]);

  /** Whether one good is itself in the price: what its parts' own state is read against. */
  const goodInTotal = (rowKey: string): boolean =>
    goods.find((good) => good.rowKey === rowKey)?.in_total ?? true;

  /**
   * What Confirm hands back, or the first reason it refuses. A good obeys every rule a Product
   * Line obeys, so each row is read by the same walk that refuses a row on the quote itself:
   * the Product, its Material Type, Size, Color and Quantity, and every Component beneath it,
   * must be filled in here before the good is added — the columns the Products table holds
   * mandatory (ADR-0021). The quantity is asked only while the window draws the money columns,
   * which is the card's own switch handed down. The refusal names the row the way the
   * Components window names its own, so it can be found in the table above.
   */
  const handleConfirm = () => {
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      const refusal = productRowRefusal(row, { withoutQuantityAndNotes: !showsMoneyColumns });
      if (refusal !== null) {
        const name = row.product?.name ?? row.item.fallbackProductName;
        setError(
          name
            ? `Product row ${index + 1} (${name}): ${refusal}`
            : `Product row ${index + 1}: ${refusal}`
        );
        return;
      }
    }
    onConfirm(goods.map(withComponentsFollowingPrice));
  };

  return (
    <div className="ui-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="goods-title">
      <div className="flex min-h-full items-center justify-center p-4">
        <div className="ui-modal-panel flex max-h-[85vh] max-w-7xl flex-col overflow-hidden">
          <div className="ui-modal-header shrink-0">
            <div className="min-w-0">
              <h3 id="goods-title" className="text-base font-semibold text-slate-900">
                Products &amp; components for {serviceName}
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                Pick the goods this job uses exactly as a product quote is picked. A Product of this
                Service starts out of its price beneath an All-inclusive amount and inside it
                beneath a Labor one; a Component of a Product that is out of the price stays out of
                it too.
              </p>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3">
            <ProductLineTable
              framed
              rows={rows}
              productById={productById}
              quotableProducts={quotableProducts}
              widthFloors={widthFloors}
              showsMoneyColumns={showsMoneyColumns}
              showsNotesColumn={showsNotesColumn}
              onUpdateRow={updateGood}
              onUpdateComponent={updateComponent}
              onRemoveRow={removeGood}
              onOpenComponents={setComponentsRowKey}
              rowInTotal={goodInTotal}
              footer={
                <tfoot>
                  <tr className="ui-table-footer">
                    <td
                      colSpan={productTableColumnCount({ showsMoneyColumns, showsNotesColumn })}
                      className="px-4 py-3 text-left"
                    >
                      <button
                        type="button"
                        onClick={addGood}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#084091] bg-white px-3.5 py-2 text-xs font-semibold text-[#084091] transition-colors hover:bg-[#084091] hover:text-white"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add product
                      </button>
                      {goods.length > 0 && (
                        <span className="ml-3 text-[11px] text-slate-500">
                          {goods.length === 1 ? '1 product' : `${goods.length} products`} beneath
                          this Service.
                        </span>
                      )}
                    </td>
                  </tr>
                </tfoot>
              }
            />
          </div>

          <div className="ui-modal-footer shrink-0">
            {/* What the window last refused, standing where the button that was refused stands,
                so the sentence is read without scrolling the table to find it. */}
            {error !== null && (
              <p className="mr-auto text-[11px] font-medium leading-snug text-red-700">{error}</p>
            )}
            <button type="button" onClick={onCancel} className="ui-btn-secondary">
              Cancel
            </button>
            <button type="button" onClick={handleConfirm} className="ui-btn-primary">
              Confirm
            </button>
          </div>
        </div>
      </div>

      {/* The Components of one good, opened from the row inside this window like any other. */}
      {componentsTarget && (
        <QuoteComponentsModal
          productName={componentsTarget.product.name}
          declared={componentsTarget.declared}
          existing={componentsTarget.existing}
          colors={[...colors]}
          productInTotal={goodInTotal(componentsTarget.rowKey)}
          onConfirm={(components) => {
            updateGood(componentsTarget.rowKey, { components });
            setComponentsRowKey(null);
          }}
          onCancel={() => setComponentsRowKey(null)}
        />
      )}
    </div>
  );
}
