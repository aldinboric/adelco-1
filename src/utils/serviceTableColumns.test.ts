import { describe, expect, it } from 'vitest';
import {
  SERVICE_TABLE_COLUMNS,
  SERVICE_TABLE_COLUMN_COUNT,
  serviceColumnShown,
  serviceGoodsRowSpans,
} from './serviceTableColumns';

describe("the Service table's columns", () => {
  it('names every column that carries a header, and leaves only the remove control unnamed', () => {
    // A column the eye reads is named by its header; the last one is a control a screen reader
    // has to be told about, which is what its null label means.
    const unnamed = SERVICE_TABLE_COLUMNS.filter((column) => column.label === null);
    expect(unnamed.map((column) => column.key)).toEqual(['remove']);
  });

  it('declares no width of its own: the table sizes its columns from content, as the Product table does', () => {
    // A declared width would have to be mirrored by every row beneath a Service to keep its
    // figures under their headers; standing each figure in its own column needs none (ADR-0021).
    // A column carries only what names it and how its figures align.
    expect(
      SERVICE_TABLE_COLUMNS.every(
        (column) => Object.keys(column).sort().join(',') === 'align,key,label'
      )
    ).toBe(true);
  });

  it('stands the Products & Components column between the Type and the Quantity', () => {
    expect(SERVICE_TABLE_COLUMNS.map((column) => column.key)).toEqual([
      'row',
      'service',
      'type',
      'goods',
      'quantity',
      'notes',
      'total',
      'remove',
    ]);
  });

  it('gives the row beneath a Service an empty lead and a name block over Service and Type', () => {
    const { leading, nameSpan } = serviceGoodsRowSpans();
    // The row number stands alone, and the name block begins where the Service's own name begins
    // and runs up to the Products & Components column, which holds the good's own control.
    expect(leading).toBe(1);
    expect(nameSpan).toBe(2);
    // The lead, the name block and one cell per remaining column — goods, quantity, note,
    // total, remove — cover the table exactly.
    expect(leading + nameSpan + 5).toBe(SERVICE_TABLE_COLUMN_COUNT);
  });

  it('turns the note and the total off together, with the footer switch, and leaves Quantity its Charge picker', () => {
    // The Quantity column stands in every switch state: it holds the Charge picker a
    // measure-charged Line is priced from, which the server asks for whether or not the quote
    // records a quantity (ADR-0027).
    expect(SERVICE_TABLE_COLUMNS.filter((column) => serviceColumnShown(column.key, true))).toEqual(
      SERVICE_TABLE_COLUMNS.filter((column) =>
        ['row', 'service', 'type', 'goods', 'quantity', 'remove'].includes(column.key)
      )
    );
    // Every column is drawn while the quote records a quantity and a note.
    expect(SERVICE_TABLE_COLUMNS.every((column) => serviceColumnShown(column.key, false))).toBe(
      true
    );
  });

  it('spans the row beneath a Service across the columns the table actually drew', () => {
    // The switch leaves some columns out, and the row still has to reach the right edge: under
    // it the remaining cells are the goods control, the good's Quantity cell and the remove
    // column.
    const shown = SERVICE_TABLE_COLUMNS.filter((column) => serviceColumnShown(column.key, true));
    const { leading, nameSpan } = serviceGoodsRowSpans(shown);
    expect(leading).toBe(1);
    expect(nameSpan).toBe(2);
    expect(leading + nameSpan + 3).toBe(shown.length);
  });
});
