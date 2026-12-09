# A Line is its quantity times its Price

_Amended by [ADR-0011](./0011-a-product-declares-its-unit.md): the rebuild of `issued_quote_items` copies a fixed list of columns, and the retired cost columns are not on it, so an archive that still held them loses the columns and their figures the next time that table is rebuilt. Nothing else below changes._

Every **Line** could carry a second amount beside its **Price**: **Additional Costs**, a figure typed on the quote next to a free-text description, added to the **Line** total and printed in a column of its own. It is gone. A **Line** total is `quantity × Price` and nothing else, the Customer Quote loses the column and its two input fields, and the printed document loses it too.

The amount was never derived from anything: it was a number a seller typed, in a place that looked like catalog data and behaved like the **Price**. Whatever a job costs beyond its footage or pieces — a delivery, a cut charge, a minimum — belongs in the **Price** of the **Material Type** or **Size** that causes it, or in a **Line** note. Keeping a second money field per **Line** meant every total had two sources, every document had a column for a number that was usually `$0.00`, and the **Component** rules had to say a part could never have one.

The issued rows keep their columns and their old figures; nothing is rewritten and no issued document changes. New rows simply no longer write them, so they read back through the same path as zero.

The printed quote's table had seven columns. The retired column's room is not left to the proportional fill: two thirds of it widens **Notes** — the one column with prose to spend width on, and the one that used to ellipsise first — and the last third is divided evenly between the six that remain. The table still ends on the right margin.

## Considered Options

- **Keep the column and let it be zero** — rejected: a column of `$0.00` teaches the reader to skip a column, and the seller still reaches for a second place to type money.
- **Move the amount onto the catalog Price as an "upcharge per Size"** — postponed, not refused: it is a different feature (a price that varies by Size already exists), and nobody asked for a second one beside it.
- **Drop the columns from the database as well** — rejected: `DROP COLUMN` rewrites a `NOT NULL` table to delete a number nobody reads, and history is what an **Issued Quote** is for.
- **Let the freed width fall where the fit puts it** — rejected: the proportional fill would hand a slice to every column, including the thumbnail and the number, which have nothing to do with it.

## Consequences

- `shared/lineTotal.ts` no longer takes an amount: one expression prices a **Line**, and the quote view, the validation and the PDF cannot disagree about it.
- The Customer Quote, the issued quote window and the printed document lose the column together. The styled **Line** note token loses the size that only a cost description used.
- A **Component**'s **Line** still carries no note, and the rule now says only that: one refusal instead of two.
- An **Additional Costs** amount typed into an older build is still in the archive and still printed by no document, since no document has a place for it.
