# A Line bills in linear feet or in pieces

_Superseded in part by [ADR-0011](./0011-a-product-declares-its-unit.md): the Unit belongs to the Product now, and a Line chooses nothing. The footer clause below is superseded by [ADR-0015](./0015-the-footer-totals-take-a-component-like-any-other-line.md): the unit totals count a Component like any other Line._

Every **Line** used to be footage, and every **Price** was per linear foot. Products that are counted rather than measured — brackets, elbows, fittings, and the **Components** that come with a fascia — could not be quoted without inventing a length. The **Unit** is now chosen per **Line**, defaulting to linear feet, and the quote's LINEAR FEET column becomes LINEAR FEET / QTY.

The catalog still holds one **Price** per **Size** or **Material Type**. Nothing about the catalog changes: the same number is read per linear foot or per piece, according to the **Line** billing it. A per-product "sold by" setting was the obvious alternative and was left out on purpose — it would have added a catalog column, a migration, and a new state ("both") that the quote would then have to interpret.

## Considered Options

- **Declare in the catalog how each Product sells** — postponed, not refused: it is where this usually ends up, and it can be added later without losing data, because the choice already sits on every **Line** with a default.
- **A separate quantity column for pieces** — rejected: two numbers where one is always empty, and every total would have to pick.

## Consequences

- The quantity column no longer holds only footage. A **Unit** recorded beside it is what makes the number mean something; without that column the stored figure is ambiguous.
- The quote footer no longer sums into one footage figure: linear feet and pieces are totalled separately, and **Components** are excluded from both, since they would otherwise be counted twice under the **Product** that carries them.
- A **Component** is as likely to be counted as measured, which is part of why the **Unit** had to move from the Product to the **Line**.
