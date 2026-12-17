import { describe, expect, it } from 'vitest';
import {
  SERVICE_TABLE_COLUMNS,
  SERVICE_TABLE_COLUMN_COUNT,
  mergedServiceRowGrid,
  mergedServiceRowSpan,
  serviceColumnShown,
} from './serviceTableColumns';

describe("the Service table's columns", () => {
  it('names every column that carries a header, and leaves only the remove control unnamed', () => {
    // A column the eye reads is named by its header; the last one is a control a screen reader
    // has to be told about, which is what its null label means.
    const unnamed = SERVICE_TABLE_COLUMNS.filter((column) => column.label === null);
    expect(unnamed.map((column) => column.key)).toEqual(['remove']);
  });

  it('holds each column to a width of its own, so a figure can be lined up to it', () => {
    // A column nobody declared a width for would take its width from whatever it happened to
    // hold, and a merged row would have nothing to align its figures to (ADR-0021).
    expect(SERVICE_TABLE_COLUMNS.every((column) => /^w-/.test(column.width))).toBe(true);

    // The columns a figure lands in are each their own width: two of them the same size would be
    // two figures the eye has to tell apart by something other than where they stand.
    const figured = SERVICE_TABLE_COLUMNS.filter((column) =>
      ['service', 'type', 'price', 'quantity', 'notes', 'total'].includes(column.key)
    ).map((column) => column.width);
    expect(new Set(figured).size).toBe(figured.length);
  });

  it('merges the row beneath a Service from its name to the right edge', () => {
    const { leading, span } = mergedServiceRowSpan();
    // The row number stands alone, and the goods begin where the Service's own name begins.
    expect(leading).toBe(1);
    expect(leading + span).toBe(SERVICE_TABLE_COLUMN_COUNT);
  });

  it('turns the quantity, the note and the total off together, with the footer switch', () => {
    expect(SERVICE_TABLE_COLUMNS.filter((column) => serviceColumnShown(column.key, true))).toEqual(
      SERVICE_TABLE_COLUMNS.filter((column) =>
        ['row', 'service', 'type', 'price', 'goods', 'remove'].includes(column.key)
      )
    );
    // Every column is drawn while the quote records a quantity and a note.
    expect(SERVICE_TABLE_COLUMNS.every((column) => serviceColumnShown(column.key, false))).toBe(
      true
    );
  });

  it('merges the row beneath a Service across the columns the table actually drew', () => {
    // The switch leaves some columns out, and the merged row still has to reach the right edge.
    const shown = SERVICE_TABLE_COLUMNS.filter((column) => serviceColumnShown(column.key, true));
    expect(mergedServiceRowSpan(shown)).toEqual({ leading: 1, span: shown.length - 1 });
  });

  it('lays a merged row’s figures out on the widths the columns are held to', () => {
    // Each column states its width once — the class the `<col>` takes, and the same figure in
    // rem for the grid — so a figure lands under the header it answers to.
    const rem = (key: string) =>
      `${SERVICE_TABLE_COLUMNS.find((column) => column.key === key)!.widthRem}rem`;

    expect(mergedServiceRowGrid({ showsFigures: true })).toBe(
      `minmax(0, 1fr) ${rem('quantity')} ${rem('notes')} ${rem('goods')} ${rem('total')} ${rem('remove')}`
    );
    // A quote that records no figures draws none of the money cells.
    expect(mergedServiceRowGrid({ showsFigures: false })).toBe(
      `minmax(0, 1fr) ${rem('goods')} ${rem('remove')}`
    );
    // Every column states both forms of its width, so neither can be widened alone.
    expect(
      SERVICE_TABLE_COLUMNS.every(
        (column) => /^w-/.test(column.width) && Number.isFinite(column.widthRem)
      )
    ).toBe(true);
  });
});
