// The goods a Service Line carries, drawn beneath it (ADR-0021).
//
// No level below the first has a column of its own: a Product's name begins in the Service
// column and its figures run to the right edge of the table, each level indented and set a step
// smaller than the one it hangs from. A row carries no caption of its own — the headers above it
// already name the columns its figures fall under — so what marks the hierarchy is the indent
// and the size, and nothing else.
//
// Each figure stands in the column whose header it answers to, the way `ProductLineTable` draws
// a Component's row: the name block spans the Service and Type columns together — up to the
// Products & Components column, which holds the good's own control — and the Include in Price
// control, the quantity and the amount stand under Products & Components, Quantity and Total
// Price. The Price column stands empty beneath a good, which carries no price of its own. The
// table sizes its columns from content, as the Product table does, so no width is declared
// anywhere for these rows to mirror.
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
  /** How many columns the name block spans: the Service and Type columns together. */
  nameColSpan: number;
  /** Whether the quote states a quantity, a note and a total at all — the footer's switch. */
  showsFigures: boolean;
  /** Moves one good into or out of the price, and with it every part it carries. */
  onToggleInTotal: (rowKey: string) => void;
}

/**
 * The goods beneath a Service: one row per Product, its Components one level smaller again. A
 * good that is out of the price prints its amount grey — it is listed and not charged, its cost
 * already inside the Service's amount — and one in the price prints it in the green the Grand
 * Total is written in, because that figure is what the Grand Total adds.
 */
export function ServiceGoodsRows({
  rows,
  leadingColumns,
  nameColSpan,
  showsFigures,
  onToggleInTotal,
}: ServiceGoodsRowsProps) {
  // The columns before the Service one stand empty on a nested row, so the name block begins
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
            {/* The name block takes the room the Service's own name and Type take: the columns
                before the Products & Components column, which holds the good's own control. */}
            <td
              colSpan={nameColSpan}
              className="border-l-[3px] border-l-[#084091]/35 px-4 py-2 align-middle"
            >
              <NestedName
                name={goodName(row)}
                specLine={specLineOf(row)}
                colorName={row.color?.name ?? ''}
                colorHex={row.color?.hex_code ?? ''}
                level={1}
              />
            </td>
            {/* The Include in Price control stands under Products & Components, the column that
                opened the goods. A good carries no Price of its own, so that column stands empty
                beneath it — its amount answers to Total Price. */}
            <td className="px-4 py-2 align-middle">
              <IncludeInPricePill
                inTotal={row.item.in_total}
                ariaLabel={`Include in price for ${goodName(row)}`}
                title="Whether this Product is charged on top of the Service's amount"
                onToggle={() => onToggleInTotal(row.item.rowKey)}
              />
            </td>
            <td className="px-4 py-2 align-middle" />
            {showsFigures && (
              <td className="px-4 py-2 align-middle text-right">
                <NestedQuantity quantity={row.quantity} unit={row.unit} />
              </td>
            )}
            {/* A good carries no note of its own, so the Notes column stands empty beneath it. */}
            {showsFigures && <td className="px-4 py-2 align-middle" />}
            {showsFigures && (
              <td className="px-4 py-2 align-middle text-right">
                <NestedAmount cents={row.lineTotalCents} inTotal={row.item.in_total} />
              </td>
            )}
            <td className="px-4 py-2 align-middle" />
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
                  colSpan={nameColSpan}
                  className="border-l-[3px] border-l-[#084091]/20 px-4 py-1.5 align-middle"
                >
                  <NestedName
                    name={partName(component)}
                    specLine={partSpecLine(component)}
                    colorName={component.color?.name ?? ''}
                    colorHex={component.color?.hex_code ?? ''}
                    level={2}
                  />
                </td>
                {/* A part carries no Include in Price control on the card: whether it bills
                    follows the good above it, and is edited in the goods window (GLOSSARY). The
                    Products & Components column and the Price column stand empty beneath it. */}
                <td className="px-4 py-1.5 align-middle" />
                <td className="px-4 py-1.5 align-middle" />
                {showsFigures && (
                  <td className="px-4 py-1.5 align-middle text-right">
                    <NestedQuantity quantity={component.quantity} unit={component.unit} />
                  </td>
                )}
                {showsFigures && <td className="px-4 py-1.5 align-middle" />}
                {showsFigures && (
                  <td className="px-4 py-1.5 align-middle text-right">
                    <NestedAmount cents={component.totalCents} inTotal={billed} />
                  </td>
                )}
                <td className="px-4 py-1.5 align-middle" />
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
