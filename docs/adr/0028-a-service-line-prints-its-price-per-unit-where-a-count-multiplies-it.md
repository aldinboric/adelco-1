# A Service Line prints its Price per Unit where a count multiplies the amount

_Amends [ADR-0027](./0027-a-service-line-picks-its-charge-in-the-quantity-column.md) in what the document prints of a Line's amount, for the Lines whose count multiplies it. The billing is unchanged._

ADR-0027 retired the `Price` column and ruled that a Line's amount answers to `Total Price` alone, because an amount standing beside a measure's range read as a rate — `$280.00` next to `1000 – 1500 sf` looks like a price per square foot, which ADR-0020 refused to hold. That refusal stands entire for a **measure-charged Line**: by the foot or the square foot the picked **Charge** bills whole, no count multiplies it, and no amount prints beside its range.

But two kinds of **Service Line** bill by multiplication, and on them the per-unit amount is a true rate rather than a range's price masquerading as one: an **Each** Line bills its count of work times the **Service**'s **Price**, and a **Worker-hour** Line bills the picked **Charge**'s amount once per worker who takes the job. A customer reading `×2 workers` beside a `$680.00` total can verify the figure only if the document states what one worker costs.

So where a Line's count multiplies its amount, the **document** prints the amount per unit beneath the Service's name and Type, in the `Service` column — `($25.00/ea)`, `($340.00/wh)` — written the way a good beneath a Service prints its **Price per Unit**, in the same face, size and muted ink. No amount stands beside the range or the count in the `Quantity` column, and the billed figure still answers to `Total Price` alone. A Line whose payload carries no per-unit amount prints no price line. An **Empty invoice** suppresses this Service Line's price line; the existing Price per Unit lines on nested **Products & Components** are unchanged (ADR-0017).

## Considered Options

- **Printing the amount per unit on every Service Line** — rejected: on a measure-charged Line it is the Charge's whole amount restated as a rate, the exact reading ADR-0027 refused.
- **Printing it beside the range in the `Quantity` column** — rejected: ADR-0027 retired that placement on every surface; the range says what was quoted for, and an amount beside it reads as a rate.
- **Printing it beneath the Service's name on the Customer Quote creation table** — rejected: that table follows the Products table's inline placement, with the amount to the right of the name; only the document and the issued quote's window stack it beneath the name.
- **Printing nothing, as ADR-0027 ruled** — rejected for the multiplying Lines: their per-unit amount is a genuine rate, and without it the crew's multiplication is unverifiable on the paper the customer keeps.

## Consequences

- The document's payload carries the Line's amount per unit — the validated `price_cents` on a draft, the archive's `service_price_cents` on an issued quote, which ADR-0027 already kept for copies — and the builder prints it only where `serviceLineCountKind` answers a count or a crew.
- The **Customer Quote creation table** prints the line to the right of the Service's name, beside it in the same `Service` cell, following the Products table's inline placement. The **document** and the **issued quote's window** print it beneath the Service's name — beneath the Type as well in the document — read from the same per-unit amount. The placement is surface-specific; the figure is shared, so the seller watches the amount the customer will read.
- An **Empty invoice** prints no Service Line price line on any surface; nested **Products & Components** retain their existing Price per Unit lines.
- ADR-0027's column rules stand entire: five columns answer a **Service Line**, the **Charge** is picked in `Quantity` as its range alone, and no `Price` column returns on any surface.
