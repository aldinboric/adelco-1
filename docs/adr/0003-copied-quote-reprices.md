# A Copied Quote re-prices from today's catalog, it does not inherit the snapshot

_Amended by [ADR-0024](./0024-a-copied-material-type-is-matched-by-name-and-flagged-when-lost.md): a **Material Type** the catalog no longer offers by name also arrives flagged, with the name it was sold under; the **Size** layer still says nothing, because the **Size** is not what went missing. Nothing else below changes._

`POST /quotes/:id/copy` turns an **Issued Quote** into a **Customer Quote** that carries the customer, seller, **Down Payment**, **Senior Discount**, quantities and notes across, but re-links every **Line** to the catalog as it stands now: each **Size** is matched by its **Dimensions** label (`resolveCopiedSize`), each **Price** is read fresh, and a **Product**, **Color** or **Size** that has since gone unavailable or been deleted comes across with an issue flag asking for a replacement. Copies exist to requote a customer at current prices — reusing the old figures would have produced a quote the catalog cannot honour, priced from rows that may no longer exist.

## Considered Options

- **Copy the snapshotted Prices verbatim** — rejected: a **Copied Quote** would print prices no **Size** in the catalog carries, and issuing it would snapshot those same figures again, quietly seeding a price that was never resolved from anything.
- **Refuse to copy when any Line changed** — rejected: the common case is a requote after a price rise, which is exactly when a copy is wanted.

## Consequences

- A **Copied Quote** can total more or less than the **Issued Quote** it came from. That is expected, not a bug.
- The draft must still show what could not be re-resolved, so a missing **Size** arrives flagged with its old label rather than silently dropped — a silent drop would change the customer's order without saying so.
- Removing the ambiguity is a UI job, not a pricing one: the draft names the source quote (`source_quote_number`) so the user can see they are working from a copy.
