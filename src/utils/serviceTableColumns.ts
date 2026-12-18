// The Service table's columns, in the order the card draws them. They are declared here once
// because the footer's spans and the rows beneath a Service are counted from them (ADR-0021).
//
// A column's width is not declared here: the table sizes its columns from their content, the way
// the Product table does, and holds only its two pickers to the floor read from the catalog in
// `quotePickerWidths`. A row beneath a Service therefore carries a cell under each header its
// figures answer to — its name block spanning the Service and Type columns, up to the Products &
// Components column that holds the good's own control — so a figure lands under its header by
// standing in its column, not by mirroring a declared width.

/** One column of the Service table, named by the header it prints. */
export interface ServiceTableColumn {
  key: 'row' | 'service' | 'type' | 'price' | 'quantity' | 'notes' | 'goods' | 'total' | 'remove';
  /** The word over the column, or null where the column is named for a reader, not the eye. */
  label: string | null;
  align: 'left' | 'right' | 'center';
}

/** One column as the card draws it. */
function column(
  key: ServiceTableColumn['key'],
  label: string | null,
  align: ServiceTableColumn['align']
): ServiceTableColumn {
  return { key, label, align };
}

/** The Service table's columns, in the order they are drawn. */
export const SERVICE_TABLE_COLUMNS: readonly ServiceTableColumn[] = [
  column('row', '#', 'center'),
  column('service', 'Service', 'left'),
  column('type', 'Type', 'left'),
  // The one column below the first that holds a control rather than a caption: the goods a job
  // uses live inside the Service that uses them, and this is the door to them. It stands between
  // the Type and the Price, beside the Service's own name.
  column('goods', 'Products & Components', 'left'),
  column('price', 'Price', 'right'),
  column('quantity', 'Quantity', 'right'),
  column('notes', 'Notes', 'right'),
  column('total', 'Total Price', 'right'),
  column('remove', null, 'right'),
];

/** How many columns the table draws, which is what the footer's spans have to add up to. */
export const SERVICE_TABLE_COLUMN_COUNT = SERVICE_TABLE_COLUMNS.length;

/**
 * What a row beneath a Service has to skip, and how many columns its name block spans. The row
 * begins with the columns before the Service column — the row number — standing empty, and its
 * name block runs from the Service column up to the Products & Components column, which holds
 * the good's own Include in Price control and so needs a cell of its own; the Price column
 * stands empty beneath a good, which carries no price of its own — its amount answers to Total
 * Price. The row's figures then stand one per column, under the headers they answer to. The
 * columns are the ones the table actually drew, since a quote that records no quantity leaves
 * some out.
 */
export function serviceGoodsRowSpans(
  columns: readonly ServiceTableColumn[] = SERVICE_TABLE_COLUMNS
): { leading: number; nameSpan: number } {
  const leading = Math.max(
    0,
    columns.findIndex((entry) => entry.key === 'service')
  );
  const goods = columns.findIndex((entry) => entry.key === 'goods');
  // The Service and Products & Components columns stand in every switch state, so the name
  // block keeps its two columns; the guard only answers a column list that drew neither.
  const nameSpan = goods <= leading ? 1 : goods - leading;
  return { leading, nameSpan };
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
