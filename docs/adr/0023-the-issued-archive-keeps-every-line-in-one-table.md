# The issued archive keeps every Line in one table, and a column names its kind

`issued_quote_items` holds one row per row of the printed invoice, and a **Component** points at its **Product** through `parent_item_id`. A **Service Quote** adds a depth above that — a **Service**, the **Product** under it, the **Component** under that — and a set of facts none of those rows carries: the **Type**, the **Unit**, the **Charge** that was chosen, the workers who took the job. The only question is where those rows live.

They live in the same table, behind a `kind` column reading `product` or `service`, with the service's columns left null on a product row and the reverse. The table is already built that way: a **Component** sold by the piece carries no `width_in`, `gauge` or `length_ft`, and nothing has to say so. `parent_item_id` is a reference to a row in the same table, so a third depth costs no mechanism — only a reader that walks one step further, which is the reader the window and the document already share.

ADR-0018 refused a `kind` column for the catalog, and this looks like the same move. It is not, and the difference is what each table is for. A catalog row is read and written at every call site the catalog has, so a flag there becomes an `unless it is a service` branch in each of them, permanently. An issued row is written once inside one transaction and read in two places: the window that shows an **Issued Quote** and the document that prints it. Two branches, in two files, over data that never changes again.

The **Charge** a line was given is stored as its range written out as text, beside its ceiling and its amount. A figure alone would make an old invoice print today's wording of a range whose bounds the customer never agreed to, and the bounds are prose the customer reads: `1000 – 1500 sf` is half of what was bought.

## Considered Options

- **A second table, `issued_quote_services`** — rejected: the products under a **Service** hang off it, so one tree would cross two tables and both readers would join before they could draw a row.
- **Two parallel structures, one per kind** — rejected: the issue, copy, read and print paths twice, and two places to keep the **Grand Total** rule in step.
- **A `kind` column, the shape the catalog refused (ADR-0018)** — accepted here, on the ground above: two readers over frozen rows, not every call site over live ones.
- **Storing a Charge by its ceiling and amount alone** — rejected: an old invoice would print the range's wording as it stands today, and the range is half of what the customer was sold.
- **Promoting an orphaned row to the top of the tree** — kept, unchanged: a row whose parent is missing still prints (ADR-0005), and a third depth gives it more ways to be orphaned, not fewer.

## Consequences

- `ISSUED_QUOTE_ITEM_COLUMNS` grows a `kind` and the service's columns, and `rebuildIssuedQuoteItems` copies the longer list, so an archive written before this reads back with every row a **Product** — the same reading a missing column already gets.
- `shared/issuedQuoteLines.ts` walks three depths: a **Service** with its products, each with its components, and a row whose parent is missing is still promoted rather than dropped.
- A **Service**'s **Photo** is copied into `data/images/quotes/` at issue, as a **Product**'s already is, so deleting the **Service** from the catalog leaves the old invoice looking as it did.
- The copy route re-resolves a **Charge** by its ceiling and a **Service** by its existence, and it names what it dropped, as it already names a **Component** the catalog stopped declaring.
