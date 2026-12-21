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
// first column that holds one of the good's own cells — and the quantity, the Include in Price
// control and the amount stand under Quantity, Products & Components and Total Price. There is
// no Price column (ADR-0027): a good's own Price rides in its name block, and its amount answers
// to Total Price. The Quantity column stands in every switch state — it holds the Service's own
// Charge picker — so a good's cell under it is drawn whether or not the quote records figures,
// and stands empty when none are recorded. The table sizes its columns from content, as the
// Product table does, so no width is declared anywhere for these rows to mirror.
//
// A good's name block reads the way the Products table reads a Product: its Photo tile on the
// left, and to the right of it one above the other — the name with its Color after a middle
// dot, the Material Type and Size, and the Price per Unit. The Color carries no swatch of its
// own; it rides in the one title with the name, the dot the only thing between them.
//
// The rows are handed in already priced, and every edit leaves as the row key it was made on, so
// this draws a Service's goods the way `ProductLineTable` draws a quote's Lines.

import { Fragment } from 'react';
import { formatMaterialSizeLine } from '../../shared/size.ts';
import {
  formatLineQuantity,
  NO_QUANTITY,
  priceWords,
  type QuoteLineUnit,
} from '../../shared/unit.ts';
import { goodComponentBills } from '../../shared/serviceGoods.ts';
import type { QuoteDraftServiceGood } from '../types';
import { componentNameLabel } from '../utils/components';
import { formatCAD } from '../utils/format';
import { IncludeInPricePill } from './IncludeInPricePill';
import { ProductThumbnail } from './ProductThumbnail';
import type { ProductLineRow } from './ProductLineTable';

/** One good as the card priced it: a Product Line, with its billing state. */
export type ServiceGoodRow = Omit<ProductLineRow, 'item'> & { item: QuoteDraftServiceGood };

/**
 * How far a level indents. The three tiers' sizes are the document's own — `documentNestedLevels`
 * scales 100%, 90% and 80% — so a row reads on the screen at the size it prints at on paper.
 */
const LEVEL_INDENT: Record<1 | 2, string> = { 1: 'pl-6', 2: 'pl-12' };

/** The Photo tile a level draws, stepped down with its content from the Service row's own. */
const LEVEL_TILE: Record<1 | 2, string> = { 1: 'h-8 w-8', 2: 'h-7 w-7' };

export interface ServiceGoodsRowsProps {
  /** The goods beneath one Service, each already priced against the catalog as it stands. */
  rows: readonly ServiceGoodRow[];
  /** How many columns stand before the Service column — the row number, for the table as drawn. */
  leadingColumns: number;
  /** How many columns the name block spans: the Service and Type columns together. */
  nameColSpan: number;
  /**
   * Whether the quote states a quantity, a note and a total at all — the footer's switch. The
   * Quantity column itself stands in every switch state (ADR-0027); this gates the figures
   * drawn in its cells, and the Notes and Total Price cells altogether.
   */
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
          <tr className="ui-table-subrow bg-white text-[0.9em]">
            {leading}
            {/* The name block takes the room the Service's own name and Type take: the columns
                up to the first that holds one of the good's own cells — its quantity under
                Quantity, or its control under Products & Components. */}
            <td
              colSpan={nameColSpan}
              className="border-l-[3px] border-l-[#084091]/35 px-4 py-2 align-middle"
            >
              <NestedName
                name={goodName(row)}
                imagePath={row.product?.image_path}
                specLine={specLineOf(row)}
                priceLine={priceLineOf(row.basePriceCents, row.unit)}
                colorName={row.color?.name ?? ''}
                level={1}
              />
            </td>
            {/* The Quantity column stands in every switch state — it holds the Service's own
                Charge picker — so the good's cell under it is drawn whether or not the quote
                records figures; a quote that records none states no quantity for the good
                either, and the cell stands empty. */}
            <td className="px-4 py-2 align-middle text-right">
              {showsFigures && <NestedQuantity quantity={row.quantity} unit={row.unit} />}
            </td>
            {/* The Include in Price control stands under Products & Components, the column that
                opened the goods, right-aligned with the column's header and content. */}
            <td className="px-4 py-2 align-middle text-right">
              <IncludeInPricePill
                inTotal={row.item.in_total}
                ariaLabel={`Include in price for ${goodName(row)}`}
                title="Whether this Product is charged on top of the Service's amount"
                onToggle={() => onToggleInTotal(row.item.rowKey)}
              />
            </td>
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
                className="ui-table-subrow bg-slate-50/60 text-[0.8em]"
              >
                {leading}
                <td
                  colSpan={nameColSpan}
                  className="border-l-[3px] border-l-[#084091]/20 px-4 py-1.5 align-middle"
                >
                  <NestedName
                    name={partName(component)}
                    imagePath={component.product?.image_path}
                    specLine={partSpecLine(component)}
                    priceLine={priceLineOf(component.basePriceCents, component.unit)}
                    colorName={component.color?.name ?? ''}
                    level={2}
                  />
                </td>
                <td className="px-4 py-1.5 align-middle text-right">
                  {showsFigures && (
                    <NestedQuantity quantity={component.quantity} unit={component.unit} />
                  )}
                </td>
                {/* A part carries no Include in Price control on the card: whether it bills
                    follows the good above it, and is edited in the goods window (GLOSSARY). The
                    Products & Components column stands empty beneath it. */}
                <td className="px-4 py-1.5 align-middle" />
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
 * A good's Price per Unit, written as the Products table writes it beside a Product's name —
 * `($5.00/lf)`, with no suffix at all on a Fixed Price good. Null while the catalog offers no
 * price to read, so the line is left off rather than stated empty.
 */
function priceLineOf(cents: number | null, unit: QuoteLineUnit): string | null {
  return cents === null ? null : `(${formatCAD(cents)}${priceWords(unit).suffix})`;
}

/**
 * What a nested row states about itself, in the room the Service's name occupies: the Photo
 * tile, and to its right one above the other — the name with its Color after a middle dot (the
 * Color carries no swatch of its own), the Material Type and Size on a muted line, and the Price
 * per Unit beneath that. The two levels read alike; only the indent and the size say them apart.
 */
function NestedName({
  name,
  imagePath,
  specLine,
  priceLine,
  colorName,
  level,
}: {
  name: string;
  imagePath: string | null | undefined;
  specLine: string | null;
  priceLine: string | null;
  colorName: string;
  level: 1 | 2;
}) {
  return (
    <div className={`flex min-w-0 items-center gap-2.5 ${LEVEL_INDENT[level]}`}>
      <ProductThumbnail imagePath={imagePath} alt={name} sizeClass={LEVEL_TILE[level]} />
      <div className="min-w-0">
        <div className="truncate font-medium text-slate-800">
          <span>{name}</span>
          {colorName !== '' && <span>{` · ${colorName}`}</span>}
        </div>
        {specLine && <div className="mt-0.5 truncate text-slate-500">{specLine}</div>}
        {priceLine && (
          <div className="mt-0.5 truncate font-mono text-slate-500">{priceLine}</div>
        )}
      </div>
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
