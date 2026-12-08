# A Product offers its own Colors

The catalog's **Colors** used to be one global list: every **Product** could be quoted in every **Color**. A **Product** now offers its own — none, a few, or all of them — chosen in the Products editor beneath its **Material Types**, and a **Customer Quote** offers a **Line** only the **Colors** its **Product** offers. A **Product** offering none says "No colors defined", and its **Line** carries no **Color** at all: it is still issued, priced and printed, with a dash where the swatch and its name would stand.

The offer is stored as two facts. `metal_products.all_colors` is the switch, and `product_colors` holds the **Colors** chosen while it is off. The switch is what makes "all" mean all: a **Color** added to the catalog later is offered by every **Product** whose switch is on, with nothing to re-save. The stored list survives the switch being turned on and off, so a seller who narrows a **Product** and widens it again finds the ticked **Colors** where they left them.

Existing rows keep working: `all_colors` defaults to 1, so every **Product** recorded before this decision offers the whole catalog, exactly as it did.

## Considered Options

- **Store only the chosen Colors, "all" being every Color ticked** — rejected: a **Color** added later would be missing from every **Product** that had meant "all", and each of those **Products** would have to be re-saved before its quote offered what the catalog sells.
- **One global switch instead of a per-Product offer** — rejected: it answers a different question. The catalog's list says which **Colors** exist; a **Product** says which of them it is sold in.
- **Keep the Color required, refusing a Product that offers none** — rejected: a **Product** may genuinely have no finish choice, and refusing it would leave the catalog unable to describe what it sells.
- **Store the offer as comma-joined names, like the legacy `material_type` column** — rejected: names change and repeat, and a **Color** is one row with a hex code; a join table is the fact itself.

## Consequences

- A **Line**, and a **Component**'s **Line**, may carry no **Color**: `source_color_id` is nullable and an issued **Line** records an empty name and hex. The printed quote shows a dash there instead of a colourless swatch.
- The server prices a **Line** only from a **Color** its own **Product** offers, and a refusal names the **Product** and the **Color** alike. A **Copied Quote** re-resolves each **Color** against today's offer and flags one it can no longer use, the way it already flags a **Size**.
- The Products table gains a Colors column reading `all colors`, `no colors`, `1 color` or `n colors`, the same shape as its Sizes column.
- A new **Product** starts offering every **Color**, so it is quotable before the offer is narrowed.
- `shared/productColor.ts` is the one place that answers which **Colors** a **Product** offers, so the quote view, the Components window and the server read the same rule.
