// The goods a Service Line carries, drawn beneath it (ADR-0021).
//
// No level below the first has a column of its own: a Product's name begins in the Service
// column and its figures run to the right edge of the table, each level indented and set a step
// smaller than the one it hangs from. A row carries no caption of its own — the headers above it
// already name the columns its figures fall under — so what marks the hierarchy is the indent
// and the size, and nothing else.
//
// The rows are handed in already priced, and every edit leaves as the row key it was made on, so
// this draws a Service's goods the way `ProductLineTable` draws a quote's Lines.

import { Fragment } from 'react';
import { formatMaterialSizeLine } from '../../shared/size.ts';
import { formatLineQuantity, NO_QUANTITY, type QuoteLineUnit } from '../../shared/unit.ts';
import { goodComponentBills } from '../../shared/serviceGoods.ts';
import type { QuoteDraftServiceGood } from '../types';
import { componentNameLabel } from '../utils/components';
import { formatCAD } from '../utils/format';
import { IncludeInPricePill } from './IncludeInPricePill';
import type { ProductLineRow } from './ProductLineTable';

/** One good as the card priced it: a Product Line, with its billing state. */
export type ServiceGoodRow = Omit<ProductLineRow, 'item'> & { item: QuoteDraftServiceGood };

/**
 * How far a level indents and how small it is set. The three tiers are the document's own —
 * `documentNestedLevels` scales 100%, 85% and 70% — so a row reads on the screen at the size it
 * prints at on paper.
 */
const LEVEL_INDENT: Record<1 | 2, string> = { 1: 'pl-6', 2: 'pl-12' };

export interface ServiceGoodsRowsProps {
  /** The goods beneath one Service, each already priced against the catalog as it stands. */
  rows: readonly ServiceGoodRow[];
  /** How many columns stand before the Service column — the row number, for the table as drawn. */
  leadingColumns: number;
  /** How many columns the merged row spans, from the Service column to the right edge. */
  colSpan: number;
  /**
   * The grid its figures are laid out on, read from `mergedServiceRowGrid` — the table's own
   * widths, so a figure lands under the header it answers to.
   */
  gridTemplateColumns: string;
  /** Whether the quote states a quantity, a note and a total at all — the footer's switch. */
  showsFigures: boolean;
  /** Moves one good into or out of the price, and with it every part it carries. */
  onToggleInTotal: (rowKey: string) => void;
}

/**
 * The goods beneath a Service: one merged row per Product, its Components one level smaller
 * again. A good that is out of the price prints its amount grey — it is listed and not charged,
 * its cost already inside the Service's amount — and one in the price prints it in the green the
 * Grand Total is written in, because that figure is what the Grand Total adds.
 */
export function ServiceGoodsRows({
  rows,
  leadingColumns,
  colSpan,
  gridTemplateColumns,
  showsFigures,
  onToggleInTotal,
}: ServiceGoodsRowsProps) {
  // The columns before the Service one stand empty on a nested row, so the merged cell begins
  // where the Service's own name does rather than under the row number.
  const leading = Array.from({ length: leadingColumns }, (_, index) => (
    <td key={`leading-${index}`} className="px-4 py-2 align-middle" />
  ));

  return (
    <>
      {rows.map((row) => (
        <Fragment key={row.item.rowKey}>
          <tr className="ui-table-subrow bg-white text-[0.85em]">
            {leading}
            <td
              colSpan={colSpan}
              className="border-l-[3px] border-l-[#084091]/35 px-4 py-2 align-middle"
            >
              <div className="grid items-center gap-3" style={{ gridTemplateColumns }}>
                <NestedName
                  name={goodName(row)}
                  specLine={specLineOf(row)}
                  colorName={row.color?.name ?? ''}
                  colorHex={row.color?.hex_code ?? ''}
                  level={1}
                />
                {showsFigures && (
                  <div className="text-right">
                    <NestedQuantity quantity={row.quantity} unit={row.unit} />
                  </div>
                )}
                {showsFigures && <div />}
                <div>
                  <IncludeInPricePill
                    inTotal={row.item.in_total}
                    ariaLabel={`Include in price for ${goodName(row)}`}
                    title="Whether this Product is charged on top of the Service's amount"
                    onToggle={() => onToggleInTotal(row.item.rowKey)}
                  />
                </div>
                {showsFigures && (
                  <div className="text-right">
                    <NestedAmount cents={row.lineTotalCents} inTotal={row.item.in_total} />
                  </div>
                )}
                <div />
              </div>
            </td>
          </tr>

          {row.components.map((component, index) => {
            // A cost can sit inside only one amount at a time, so a part of a good that is out
            // of the price is out of it too, whatever its own flag still says (GLOSSARY).
            const billed = goodComponentBills(row.item.in_total, component.inTotal);
            return (
              <tr
                key={`${row.item.rowKey}-part-${index}`}
                className="ui-table-subrow bg-slate-50/60 text-[0.7em]"
              >
                {leading}
                <td
                  colSpan={colSpan}
                  className="border-l-[3px] border-l-[#084091]/20 px-4 py-1.5 align-middle"
                >
                  <div className="grid items-center gap-3" style={{ gridTemplateColumns }}>
                    <NestedName
                      name={partName(component)}
                      specLine={partSpecLine(component)}
                      colorName={component.color?.name ?? ''}
                      colorHex={component.color?.hex_code ?? ''}
                      level={2}
                    />
                    {showsFigures && (
                      <div className="text-right">
                        <NestedQuantity quantity={component.quantity} unit={component.unit} />
                      </div>
                    )}
                    {showsFigures && <div />}
                    <div />
                    {showsFigures && (
                      <div className="text-right">
                        <NestedAmount cents={component.totalCents} inTotal={billed} />
                      </div>
                    )}
                    <div />
                  </div>
                </td>
              </tr>
            );
          })}
        </Fragment>
      ))}
    </>
  );
}

/** What a good is called on its row: its Product's name, or the one it was sold under. */
function goodName(row: ServiceGoodRow): string {
  return componentNameLabel(
    row.product,
    row.item.fallbackProductName,
    row.item.product_id,
    'A product no longer in the catalog'
  );
}

/** What a part is called: its own Product's name, or the one it was sold under. */
function partName(component: ServiceGoodRow['components'][number]): string {
  return componentNameLabel(
    component.product,
    component.component.fallbackProductName,
    component.component.product_id
  );
}

/** A good's Material Type with its Size beside it, on the one muted line under its name. */
function specLineOf(row: ServiceGoodRow): string | null {
  return formatMaterialSizeLine(
    row.selectedMaterial?.name ?? row.item.material_type,
    row.selectedSize ?? {}
  );
}

/** A part's Material Type with its Size beside it, read exactly as its good's is. */
function partSpecLine(component: ServiceGoodRow['components'][number]): string | null {
  return formatMaterialSizeLine(
    component.material?.name ?? component.component.material_type,
    component.size ?? {}
  );
}

/**
 * What a nested row states about itself, in the room the Service's name occupies: the name, its
 * Material Type and Size on a muted line beneath, and the Color it is sold in beside it.
 */
function NestedName({
  name,
  specLine,
  colorName,
  colorHex,
  level,
}: {
  name: string;
  specLine: string | null;
  colorName: string;
  colorHex: string;
  level: 1 | 2;
}) {
  return (
    <div className={`flex min-w-0 items-center gap-3 ${LEVEL_INDENT[level]}`}>
      <div className="min-w-0">
        <div className="truncate font-medium text-slate-800">{name}</div>
        {specLine && <div className="mt-0.5 truncate text-slate-500">{specLine}</div>}
      </div>
      {colorName !== '' && (
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <span
            className="inline-block h-3 w-4 shrink-0 rounded border border-slate-300/70"
            style={{ backgroundColor: colorHex }}
          />
          <span className="text-slate-600">{colorName}</span>
        </div>
      )}
    </div>
  );
}

/** The amount a row states, grey while it is out of the price and green once it is in it. */
function NestedAmount({ cents, inTotal }: { cents: number; inTotal: boolean }) {
  return (
    <span
      className={`font-mono tabular-nums ${inTotal ? 'text-[#2a6f3b]' : 'text-slate-400'}`}
      title={
        inTotal ? 'Charged on top of the amount above it' : 'Already inside the amount above it'
      }
    >
      {formatCAD(cents)}
    </span>
  );
}

/** The quantity a row states, in its own Unit — or the dash a Fixed Price row shows. */
function NestedQuantity({ quantity, unit }: { quantity: number | null; unit: QuoteLineUnit }) {
  if (unit === null || quantity === null || quantity <= 0) {
    return <span className="text-slate-300">{NO_QUANTITY}</span>;
  }
  return (
    <span className="font-mono tabular-nums text-slate-700">{formatLineQuantity(quantity, unit)}</span>
  );
}
