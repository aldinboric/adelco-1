// The Service table's columns, in the order the card draws them, with the width each one is
// held to. They are declared here once because a row beneath a Service carries no column of its
// own: it is merged across the table from the Service column to the right edge, so its figures
// land under the headers they answer to (ADR-0021). The card states each width on the column
// itself — a `<col>` in the table's `colgroup` — so the column, its header and every cell
// beneath it take one width, and the row the next ticket merges across them has an edge to
// align to.

/** One column of the Service table, named by the header it prints. */
export interface ServiceTableColumn {
  key: 'row' | 'service' | 'type' | 'price' | 'quantity' | 'notes' | 'total' | 'remove';
  /** The word over the column, or null where the column is named for a reader, not the eye. */
  label: string | null;
  /** How wide the column is held: the class its `<col>` carries, which sizes the whole column. */
  width: string;
  align: 'left' | 'right' | 'center';
}

/**
 * The widths, one entry per column: the row number and the remove control take as little as
 * they can, the Service its name and Photo, and the figures exactly the room a figure needs.
 */
const WIDTHS: Record<ServiceTableColumn['key'], string> = {
  row: 'w-12',
  service: 'w-[24rem]',
  type: 'w-[9.5rem]',
  price: 'w-[9rem]',
  quantity: 'w-[11rem]',
  notes: 'w-[16rem]',
  total: 'w-[8rem]',
  remove: 'w-12',
} as const;

/** The Service table's columns, in the order they are drawn. */
export const SERVICE_TABLE_COLUMNS: readonly ServiceTableColumn[] = [
  { key: 'row', label: '#', width: WIDTHS.row, align: 'center' },
  { key: 'service', label: 'Service', width: WIDTHS.service, align: 'left' },
  { key: 'type', label: 'Type', width: WIDTHS.type, align: 'left' },
  { key: 'price', label: 'Price', width: WIDTHS.price, align: 'right' },
  { key: 'quantity', label: 'Quantity', width: WIDTHS.quantity, align: 'right' },
  { key: 'notes', label: 'Notes', width: WIDTHS.notes, align: 'right' },
  { key: 'total', label: 'Total Price', width: WIDTHS.total, align: 'right' },
  { key: 'remove', label: null, width: WIDTHS.remove, align: 'right' },
];

/** How many columns the table draws, which is what the footer's spans have to add up to. */
export const SERVICE_TABLE_COLUMN_COUNT = SERVICE_TABLE_COLUMNS.length;

/**
 * What a row merged across the table has to skip, and how many columns it spans. It begins in
 * the Service column — the name of the Service, or of the good supplied beneath it — and runs
 * to the right edge, so nothing it states sits under a caption of its own.
 */
export function mergedServiceRowSpan(): { leading: number; span: number } {
  const leading = SERVICE_TABLE_COLUMNS.findIndex((column) => column.key === 'service');
  return { leading, span: SERVICE_TABLE_COLUMN_COUNT - leading };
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
