# A quote builds its Components from what the Product declares

A **Product** now declares its **Components** in the catalog, and a **Customer Quote** may only add those. The alternative — any product flagged as a **Component** can be attached to any line — was rejected because it would make the declaration decorative: the Products table would report "3 components" while the quote held five different ones, and the count would answer a question nobody asked. Declaring first also keeps a kit's price predictable, since what a Fascia comes with is decided once, in one place, instead of being retyped per customer.

## Considered Options

- **Free pick from every product marked as a Component** — rejected: two sources of truth for the same fact, and a catalog editor that becomes a suggestion box.
- **Declared Components pre-filled, plus an escape hatch to add undeclared ones** — rejected as a second way to reach the same state; if the escape hatch is needed often, the answer is to declare the Component, not to widen the picker.

## Consequences

- A **Product** with no declared **Components** says so in the quote and offers no picker. The "add components" button only exists where the catalog makes it meaningful.
- Removing a **Product** that others declare as a **Component** takes the declaration with it, and the delete confirmation names how many products are affected. Clearing the Component flag does the same, with the same warning: same act, same outcome.
- A declared **Component** that goes **Unavailable** or becomes a **Preview** stays in the catalog's list but is shown disabled with its reason, and is refused by the quote. Hiding it would make an incomplete kit look complete.
- The restriction governs *adding*, and a copy reads it the same way: a **Copied Quote** keeps the **Components** its **Product** still declares, re-priced and re-flagged like any other **Line**, and leaves out one the catalog has stopped declaring. The copy names what it left out, so a quote never shrinks in silence. A part whose **Product** is gone, **Unavailable** or a **Preview** is kept and flagged instead: a name the seller can replace says more than a row that vanished.
