# A Service is its own entity, and a Service with nothing to bill with is a Preview

Everything the catalog has held so far can be varied. A **Product** is a family of **Material Types**, each carrying **Sizes**, priced down that ladder and finished in the **Colors** a customer picks from; a **Product** may also declare **Components**. A **Service** — a cleanup, an install — varies along none of those lines. What it has is a name, a **Service Type**, one **Unit**, and a way of charging.

That is not the products table with a few columns left blank. It is a different shape, and it gets a table of its own, a router of its own and a view of its own. Nothing about a **Service** is a flag on a **Product**.

The alternatives keep costing after they are chosen. Store a service as a product and every such row carries two levels of variation it cannot use — **Sizes** and **Colors** that will never be filled in, for a piece of work that is not made of a material — and the card shows those columns empty for the life of the feature. Store it behind a `kind` column instead and every read, write, export and quote lookup the catalog already has grows one branch deciding which kind it holds: cheap to write once, unpaid for at no call site, and permanent.

**Preview** shows the same difference at a smaller scale. The app derives **Preview** and never stores it (ADR-0002), so the derivation must read the emptiness its own kind can have. For a **Product** that emptiness is the missing **Material Types**. A **Service** is complete without any, so its emptiness lies elsewhere: it has nothing to bill with — no **Price** while it charges in **Each**, no **Charge** while it charges by the foot, the square foot or the **Worker-hour** (ADR-0019, ADR-0020). Read the product's emptiness against a service and every finished service is declared unfinished. There is no `is_preview` column that could disagree with the row, and a **Service** with nothing to bill with is saved only when the request confirms it, in the shape ADR-0002 gave products; `$0.00` is an amount like any other and is stored as zero.

## Considered Options

- **A row in the products table behind a `kind` flag** — rejected: the product's shape is the wrong shape for work, and the flag turns into an "unless it is a service" branch in every read, write, PDF and quote lookup the catalog already has, at every call site, for good.
- **A Product dressed as a service, given one Material Type and one Size** — rejected: it invents a material and a size the seller never described in order to satisfy a shape, and the "no material types yet" rule then calls every finished service unfinished.
- **One table with a `kind` column and a union wide enough for both** — rejected: the interface then carries every field the other kind can never use, and the compiler stops being able to say which kind is in hand.
- **A separate table reached through the products router** — rejected: that router's validation, its multipart handling, its reorder and its **Preview** rule all read a product; sharing them is the flag again under a different name.
- **A stored `is_preview` column on services** — rejected: **Preview** is a fact about what the row holds, and a flag would need its own rule for the moment an amount is set or cleared. The app answers "is this finished?" from the row itself, and ADR-0002 kept it that way for **Products**.
- **One amount column for both shapes, a schedule of a single row** — rejected: a **Service** charging in **Each** states an amount per unit, and one charging by the foot states amounts per range of work. Forcing the second into the first needs a quantity of one standing in for "every", and a per-unit amount written as a range of one reads as a ceiling of one cleanup.

## Consequences

- A `services` table of its own: an id, a name, a nullable image path, a **Service Type**, a **Unit**, a nullable amount in cents, an availability flag, a sort order and a creation time. Three constraints carry it — the unit `CHECK` names only the four service measures, the type and the unit must agree on which of them the type allows (ADR-0019), and the amount `CHECK` takes null or a non-negative figure.
- A `service_charges` table beside it (ADR-0020), so the nullable amount is not the only emptiness a **Service** can have: "is this finished?" reads the row and its **Charges** together.
- No `is_preview` column: a **Service** is a **Preview** exactly while it has neither an amount nor a **Charge**, as a **Product** is exactly while it has no **Material Types**.
- Create and update refuse a **Service** with neither unless the request confirms the **Preview**, and the refusal names the confirmation it wants. `$0.00` is accepted and stored as `0`, so a service given away is never mistaken for one never priced.
- Nothing that reads a **Line** learns about services: they are catalogued and priced now and quoted later, so the products table, the material tables and the issued-quote archive are untouched and no restore rebuilds anything.
- **Preview** now has two answers, and a reader arriving from the products code will expect the wrong one. The services module says at its head which emptiness it reads, rather than leaving the next reader to work it out.
- The **Services** card, its exported catalog, its backup entry and its two permissions follow the **Products** card one for one, so a feature added to one catalog has an obvious place on the other, and neither is a special case of its sibling.
