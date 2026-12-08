# A quote is one level deep, and the catalog can close nesting

A **Component** may itself declare **Components**, and the catalog refuses any cycle that would make a **Product** contain itself, directly or through others. A **Customer Quote** expands exactly one level: the **Product**'s direct **Components**. Grandchildren are stored and never printed, because the flat quote table has no rows to put them in and no rule for whose total their price would join.

A settings toggle, on by default, can close nesting entirely: with it off, a **Product** may not be both a container and a **Component**, in either direction. Turning it off is refused while any product is both, and the refusal names them, so the setting never coexists with data it forbids.

## Considered Options

- **Ban nesting from the start (two levels, always)** — the strictest and the simplest to explain, but it also forbids "Full Wall Kit contains Fascia Assembly", which is a real thing to build. Kept as the switchable state rather than the default.
- **Expand every level in the quote** — rejected: row explosion, and no answer to which price a grandchild contributes to. It remains available later; the stored declarations do not have to change.

## Consequences

- Declaring **Components** on a **Product** that is itself a **Component** is legal but invisible downstream. The catalog editor says so in one line, next to that section, so the feature does not silently do nothing.
- The quote's tree is two levels deep, which is also the shape of the issued snapshot: a **Component** row hangs off its **Product** row.
- Closing the setting is non-destructive: declarations survive, they just become invalid to add to.
