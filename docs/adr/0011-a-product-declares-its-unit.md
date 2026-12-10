# A Product declares its Unit, and a Product without one is Fixed Price

_Superseded in part by [ADR-0016](./0016-a-product-may-be-sold-by-the-square-foot.md): square feet are a Unit beside linear feet, pieces and pounds, so the list of measures below is no longer the whole of them._

Every **Line** used to choose how it bills — linear feet or pieces — in the quote itself (ADR-0008), and the catalog had no say in it: the same **Product** could be sold by the foot on one quote and by the piece on the next. The **Unit** now belongs to the **Product**: chosen under its name in Add/Edit Product, one of linear feet, pieces or pounds, and inherited by every **Line** that quotes it. A **Product** that declares no **Unit** is **Fixed Price** — its **Line** carries no quantity at all, the quote prints `—` where the quantity would be, and the **Line** total is the catalog **Price** read once. ADR-0008 postponed this; it is the postponement coming due, not a reversal of its reasoning.

The catalog still holds one **Price** per **Size** or **Material Type**, and nothing about which of them wins changes (ADR-0001). A **Product** with a **Unit** reads that figure per unit and multiplies it by the quantity the seller types, as before. A **Fixed Price** **Product** reads the same figure as an amount, once.

## Considered Options

- **Keep the Unit on the Line, and let it default from the Product** — rejected: it leaves two answers to what a **Product** is sold in, and a quote can silently disagree with the catalog it came from.
- **Keep the Unit on the Line with a per-Product default, overriding allowed** — rejected: a per-**Line** override is exactly what ADR-0008 allowed, and nothing would make the catalog's declaration binding.
- **A fourth measure, "fixed", beside feet, pieces and pounds** — rejected: **Fixed Price** is the absence of a measure, not a fourth one. An empty choice says that without inventing a unit that multiplies nothing.
- **A nullable `bill_unit` beside the old `unit` column in the archive** — rejected: two columns for one fact, and a reader that must know which is authoritative. The table is rebuilt once instead, and its CHECK widens to take `'lbs'`.
- **A `'fixed'` sentinel in `issued_quote_items.unit`** — rejected: a **Line** without a **Unit** should read as one; a sentinel makes every reader translate.

## Consequences

- Every **Product** that predates this carries `'lf'`: no existing quote changes, and no **Product** becomes **Fixed Price** without someone choosing it.
- The Unit select disappears from the quote, taking its default and its per-**Line** override with it. A draft **Line** reads its **Product**'s **Unit** and **Price** at the moment it is drawn, the way it already read the **Price**; an **Issued Quote** keeps what it snapshotted.
- The price input's label follows the **Unit** — "Price per lf", "per pc", "per lb", or plain "Price" for a **Fixed Price** **Product** — and the printed catalog's `Price / lf` column becomes `Price`, each figure carrying its own suffix.
- `metal_products.price_per_lf_cents` keeps its name and its role as the **Material Type** and legacy **Product** price, and is no longer read as "per foot" by anything: the name is old, the number is the **Price**.
- The footer's unit totals gain pounds, count a **Component** alongside its **Product** ([ADR-0015](./0015-the-footer-totals-take-a-component-like-any-other-line.md)), and leave **Fixed Price** **Lines** out of all of them; a **Fixed Price** **Line** shows up only in the item count.
- `issued_quote_items` is rebuilt once: `unit` becomes nullable (`NULL` = **Fixed Price**), its CHECK takes `'lbs'`, and `linear_feet` becomes `quantity`, since it holds pounds and `1` as readily as footage. The rebuild is discovered from the table's own shape rather than from a settings flag, so restoring an older backup runs it again; a table that still charges a **Line** nobody marked is rebuilt the same way, since a **Component** starts out of the price.
- A **Component** is a **Product**: it declares its own **Unit** or its own **Fixed Price**, and its **Line** follows, whatever the **Product** above it does.
