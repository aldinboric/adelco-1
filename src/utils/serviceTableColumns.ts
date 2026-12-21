// The Service table's columns, in the order the card draws them. They are declared here once
// because the footer's spans and the rows beneath a Service are counted from them (ADR-0021).
//
// A column's width is not declared here: the table sizes its columns from their content, the way
// the Product table does, and holds only its two pickers to the floor read from the catalog in
// `quotePickerWidths`. A row beneath a Service therefore carries a cell under each header its
// figures answer to — its name block spanning the Service and Type columns, then its quantity
// under Quantity and its own control under Products & Components — so a figure lands under its
// header by standing in its column, not by mirroring a declared width.
//
// There is no Price column (ADR-0027): the Charge a job is priced at is picked in the Quantity
// column, as the range it covers and with no amount beside it, and the amount answers to Total
// Price alone.

/** One column of the Service table, named by the header it prints. */
export interface ServiceTableColumn {
  key: 'row' | 'service' | 'type' | 'quantity' | 'notes' | 'goods' | 'total' | 'remove';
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
  // The Charge a job is priced at is picked here, as the range it covers and with no amount
  // beside it (ADR-0027).
  column('quantity', 'Quantity', 'right'),
  // The one column below the first that holds a control rather than a caption: the goods a job
  // uses live inside the Service that uses them, and this is the door to them. It stands between
  // the Quantity and the Notes, and its header and content align right with the figures around
  // it.
  column('goods', 'Products & Components', 'right'),
  column('notes', 'Notes', 'right'),
  column('total', 'Total Price', 'right'),
  column('remove', null, 'right'),
];

/** How many columns the table draws, which is what the footer's spans have to add up to. */
export const SERVICE_TABLE_COLUMN_COUNT = SERVICE_TABLE_COLUMNS.length;

/**
 * What a row beneath a Service has to skip, and how many columns its name block spans. The row
 * begins with the columns before the Service column — the row number — standing empty, and its
 * name block runs from the Service column up to the first column that holds one of the good's
 * own cells — its quantity under Quantity, or the Include in Price control under Products &
 * Components, whichever of the two stands first — so every figure still stands under the header
 * it answers to; no column stands empty beneath a good for a price of its own — a good carries
 * no price column, and its amount answers to Total Price (ADR-0027). The columns are the ones
 * the table actually drew, since a quote that records no quantity leaves some out.
 */
export function serviceGoodsRowSpans(
  columns: readonly ServiceTableColumn[] = SERVICE_TABLE_COLUMNS
): { leading: number; nameSpan: number } {
  const leading = Math.max(
    0,
    columns.findIndex((entry) => entry.key === 'service')
  );
  const firstGoodCell = Math.min(
    ...(['quantity', 'goods'] as const).map((key) => {
      const index = columns.findIndex((entry) => entry.key === key);
      return index === -1 ? columns.length : index;
    })
  );
  // The Service, Quantity and Products & Components columns stand in every switch state, so the
  // name block keeps its two columns; the guard only answers a column list that drew neither.
  const nameSpan = firstGoodCell <= leading ? 1 : firstGoodCell - leading;
  return { leading, nameSpan };
}

/**
 * The columns the footer's `Without quantity and notes` switch turns off, hidden together. The
 * Quantity column is not among them (ADR-0027): it holds the Charge picker a measure-charged
 * Line is priced from, which the server asks for whether or not the quote records a quantity,
 * so the switch leaves the column standing and the row draws only its picker in it.
 */
export const SERVICE_QUANTITY_AND_NOTE_COLUMNS = ['notes', 'total'] as const;

/** Whether a column is drawn while the quote records no quantity and no note. */
export function serviceColumnShown(
  key: ServiceTableColumn['key'],
  withoutQuantityAndNotes: boolean
): boolean {
  if (!withoutQuantityAndNotes) return true;
  return !(SERVICE_QUANTITY_AND_NOTE_COLUMNS as readonly string[]).includes(key);
}
