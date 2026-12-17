// The Service table's columns, in the order the card draws them, with the width each one is
// held to. They are declared here once because a row beneath a Service carries no column of its
// own: it is merged across the table from the Service column to the right edge, so its figures
// land under the headers they answer to (ADR-0021).
//
// A width is stated twice in effect — as the class the column's `<col>` carries, which sizes the
// column, and as rems in the grid a merged row lays its figures out on — so the two are written
// together in one table and read from there. Neither is derived from the other: Tailwind reads
// class names as literals, and a grid template needs the number.

/** One column of the Service table, named by the header it prints. */
export interface ServiceTableColumn {
  key: 'row' | 'service' | 'type' | 'price' | 'quantity' | 'notes' | 'goods' | 'total' | 'remove';
  /** The word over the column, or null where the column is named for a reader, not the eye. */
  label: string | null;
  /** How wide the column is held: the class its `<col>` carries, which sizes the whole column. */
  width: string;
  /** The same width in rem, for the grid a merged row's figures are laid out on. */
  widthRem: number;
  align: 'left' | 'right' | 'center';
}

/**
 * The widths, one entry per column: the row number and the remove control take as little as
 * they can, the Service its name and Photo, the goods the one button that opens them, and the
 * figures exactly the room a figure needs.
 */
const WIDTHS: Record<
  ServiceTableColumn['key'],
  { readonly className: string; readonly rem: number }
> = {
  row: { className: 'w-12', rem: 3 },
  service: { className: 'w-[24rem]', rem: 24 },
  type: { className: 'w-[9.5rem]', rem: 9.5 },
  price: { className: 'w-[9rem]', rem: 9 },
  quantity: { className: 'w-[11rem]', rem: 11 },
  notes: { className: 'w-[16rem]', rem: 16 },
  goods: { className: 'w-[13rem]', rem: 13 },
  total: { className: 'w-[8rem]', rem: 8 },
  remove: { className: 'w-12', rem: 3 },
} as const;

/** One column as the card draws it, its width read from the table above. */
function column(
  key: ServiceTableColumn['key'],
  label: string | null,
  align: ServiceTableColumn['align']
): ServiceTableColumn {
  return { key, label, width: WIDTHS[key].className, widthRem: WIDTHS[key].rem, align };
}

/** The Service table's columns, in the order they are drawn. */
export const SERVICE_TABLE_COLUMNS: readonly ServiceTableColumn[] = [
  column('row', '#', 'center'),
  column('service', 'Service', 'left'),
  column('type', 'Type', 'left'),
  column('price', 'Price', 'right'),
  column('quantity', 'Quantity', 'right'),
  column('notes', 'Notes', 'right'),
  // The one column below the first that holds a control rather than a caption: the goods a job
  // uses live inside the Service that uses them, and this is the door to them.
  column('goods', 'Products & Components', 'left'),
  column('total', 'Total Price', 'right'),
  column('remove', null, 'right'),
];

/** How many columns the table draws, which is what the footer's spans have to add up to. */
export const SERVICE_TABLE_COLUMN_COUNT = SERVICE_TABLE_COLUMNS.length;

/**
 * What a row merged across the table has to skip, and how many columns it spans. It begins in
 * the Service column — the name of the Service, or of the good supplied beneath it — and runs
 * to the right edge, so nothing it states sits under a caption of its own. The columns are the
 * ones the table actually drew, since a quote that records no quantity leaves some out.
 */
export function mergedServiceRowSpan(
  columns: readonly ServiceTableColumn[] = SERVICE_TABLE_COLUMNS
): { leading: number; span: number } {
  const leading = Math.max(
    0,
    columns.findIndex((entry) => entry.key === 'service')
  );
  return { leading, span: columns.length - leading };
}

/** The columns the footer's `Without quantity and notes` switch turns off, hidden together. */
export const SERVICE_QUANTITY_AND_NOTE_COLUMNS = ['quantity', 'notes', 'total'] as const;

/** Whether a column is drawn while the quote records no quantity and no note. */
export function serviceColumnShown(
  key: ServiceTableColumn['key'],
  withoutQuantityAndNotes: boolean
): boolean {
  if (!withoutQuantityAndNotes) return true;
  return !(SERVICE_QUANTITY_AND_NOTE_COLUMNS as readonly string[]).includes(key);
}

/**
 * The grid a row merged across the table lays its figures out in, counted from the Service
 * column: the name and its Color take the room Service, Type and Price hold, then the quantity
 * stands under `Quantity`, the Include in Price control under `Products & Components`, the amount
 * at the right edge of `Total Price`, and the last cell under the remove control. The `Notes`
 * cell is left empty, since a good beneath a Service carries no note of its own.
 *
 * The name's column is the one that gives: a long name is cut rather than allowed to push the
 * figures off the edges they align to. A quote that records no quantity draws none of those
 * figures, so the grid keeps only the control and the remove column.
 */
export function mergedServiceRowGrid(options: { showsFigures: boolean }): string {
  const rem = (key: ServiceTableColumn['key']) =>
    `${SERVICE_TABLE_COLUMNS.find((entry) => entry.key === key)?.widthRem ?? 0}rem`;
  return options.showsFigures
    ? `minmax(0, 1fr) ${rem('quantity')} ${rem('notes')} ${rem('goods')} ${rem('total')} ${rem('remove')}`
    : `minmax(0, 1fr) ${rem('goods')} ${rem('remove')}`;
}
