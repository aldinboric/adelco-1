# Price lives on Size, with Material Type as the fallback

A **Product** used to carry one price per linear foot, and each `product_materials` row carried one price of its own — so a product with several material types had several competing price columns and no way to price two sizes of the same material differently. **Product** is now a grouping only: a **Material Type** carries the price used when it has no **Sizes**, and each **Size** carries its own. A **Product** with no **Material Types** is a **Preview** and cannot be quoted.

## Considered Options

- **Keep the product-level price as a final fallback** — rejected: three price levels, and no one can say which number a quote will use without reading the resolver.
- **Make Material Type price optional and require it on every Size** — rejected: Downpipes legitimately has one material type, a general price, and no sizes at all.
- **Keep the product-level price field and treat the others as overrides** — rejected: it keeps a field that is dead for every realistic product, and the migration would preserve stale numbers that look authoritative.

## Consequences

- The Add/Edit Product form no longer asks for a price; the price input moves inside each **Material Type**.
- `metal_products.price_per_lf_cents` stays in the schema as a legacy fallback for rows that predate the migration, and is no longer written from the form.
- **Preview** is derived from "has no **Material Types**", never stored — so adding the first **Material Type** promotes a **Product** to quotable, and deleting the last one demotes it. The delete confirmation must state that demotion.
- While a **Material Type** has **Sizes**, its own **Price** input is hidden and mirrors the first **Size**'s **Price**, so removing every **Size** leaves a usable fallback rather than an empty required field.
- Bulk exports and the quote PDF render the **Price** resolved at selection time, since there is no single product price to print.
