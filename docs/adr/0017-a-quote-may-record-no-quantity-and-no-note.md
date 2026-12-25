# An Empty invoice records no quantity and no note, and then bills nothing

_Amended by [ADR-0027](./0027-a-service-line-picks-its-charge-in-the-quantity-column.md): on a Service Quote the switch hides `Notes` and `Total Price` and leaves the `Quantity` column standing with its Charge picker, which the server asks for whether or not the quote records a quantity. A Product Quote hides all three, as below._

A **Customer Quote** has always demanded a quantity on every **Line** and offered a note beside it, and both columns stood in the table and on the document. Some quotes are wanted before either is known: the seller names the **Products**, their **Material Types**, **Sizes**, **Colors** and **Components**, and the customer reads what is being quoted for without a figure against it. The footer therefore carries a switch, **Empty invoice**, leftmost of the shares it used to open on — ahead of the **Down Payment**.

Turned on, the **Empty invoice** records neither. The table stops showing the Quantity and Notes columns, and the Total Price column with them, since a **Line** with no quantity has no total to state; the footer's span and the Grand Total block follow the columns that remain, the block keeping its labels and leaving its amounts out. Every other column is filled by the rules that always applied to it, and the table's Line still prices nothing.

The draft document is the document it always was, column for column: the Quantity, Notes and Total Price cells print empty, and the totals bar keeps its labels — `GRAND TOTAL`, and `(-20%)` where a **Senior Discount** was agreed — with no billing figures after them. Because there are no billing figures to line up with, the block closes where the Total Price column opens: a block anchored on the figures' right edge would reach into a column that prints nothing. Nothing is billed, so the payload sends no quantity and no note, and the server reads the same switch to accept a **Line** without either. The quote's **Grand Total** is zero; its items and measures, and the existing catalog Price per Unit lines on nested **Products & Components**, are the figures it states.

An **Empty invoice** is exported, never issued: an **Issued Quote** snapshots a quantity and a **Price** per **Line**, and a **Line** that bills nothing has no invoice to be. The Issue Quote button is closed while the switch is on, and the server's issue route is untouched, so nothing but the draft export reads the switch.

## Considered Options

- **Let the issue route accept it too** — rejected: an issued **Line** is one the customer is charged for, and one with no quantity bills nothing. A zero-total **Invoice** is not a document the archive should hold.
- **Hide the three columns in the table only, and print the PDF whole** — rejected: the printed document would then bill a quantity nobody typed and a total nobody saw, which is the one thing a quote must not do.
- **Charge a Fixed Price Line once, as such a Line always does** — rejected: the column is turned off, not partially filled. A blank column with one figure in it reads as a mistake, and the bar beneath it would have to state a total the other rows do not carry.
- **Drop the totals bar altogether** — rejected: the bar names what the table above it sums, and the seller asked for the document to stay as it was. It keeps its labels and loses only the amounts, as the table's own block does.
- **Empty the typed quantities and notes when the switch is turned on** — rejected: the switch is a view of the quote, not an erasure. Turning it off again returns the seller to what they had typed.

## Consequences

- `QuoteDraftState` carries the switch as `empty_invoice`, and the draft export sends it with the payload; a quote started from scratch or from a copy begins with it off.
- On a Service Quote, nested **Products & Components** keep their existing Price per Unit lines; **Empty invoice** suppresses the Service Line's own per-unit price line along with quantities, notes and totals.
- `validateAndBuildQuoteLines` takes the switch as an option, and `createLinePricer` reads it: a **Line** demands no quantity, keeps no note, and bills nothing. Issuing calls the same function without it, so its rules are unchanged.
- The builder's totals bar accepts a line with no amount (`amountCents: null`), which prints the label and its colon alone, ending on the edge the document anchors them on — the Total Price column's own opening edge for an **Empty invoice**. No other document passes one.
- The three columns the table hides are the three the document blanks: one switch, read once on the screen and once on the server, so the two cannot disagree about which quote this is.
