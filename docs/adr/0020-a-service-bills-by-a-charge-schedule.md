# A Service bills by a Charge Schedule, and its last Charge is a ceiling

_Amended by [ADR-0022](./0022-a-service-line-bills-the-charge-the-seller-picks.md): a **Charge** is chosen on a **Service Line** rather than found by the work it covers, so the last **Charge** closing no longer keeps a larger job out of a quote. Nothing else below changes._

Every amount the catalog has held is read per unit: a foot, a square foot, a piece, a pound, or — with no measure at all — once (ADR-0011, ADR-0016). A **Service** priced by the foot, the square foot or the **Worker-hour** is priced in another way entirely. Its seller knows what a job of a given size comes to: a thousand square feet of pressure washing is $150.00, fifteen hundred is $280.00. They do not know a figure per square foot, and asking for one would multiply a measure no quote can supply on its own — the same objection ADR-0016 raised against reading an area out of a **Size**.

So the amount is stated against a range of work instead of a unit of it. A **Charge** is one amount together with the work it covers. A **Service** charging by the foot, the square foot or the **Worker-hour** declares one or more **Charges**, and their ranges touch and rise: the first runs from zero, and each following one begins exactly where the last ended. Only the ceiling is held — the floor is the previous **Charge**'s ceiling, or zero for the first — because a pair of typed bounds is a pair of chances to leave a gap or an overlap, and neither mistake shows itself until a quote falls into it. The card and the exported catalog show the ranges as ranges, `1000 – 1500 sf`.

The first **Charge** running from zero makes it the **Service**'s minimum besides: a job smaller than every ceiling is billed the smallest ceiling's amount, so no separate minimum has to be kept in step with the schedule. The last **Charge** closes. Work past its ceiling has no amount, and the **Service** cannot be quoted for that work until another **Charge** is declared. An open top would bill the larger job at the last amount — a figure the seller chose for a smaller job and never chose for this one, hidden inside a plausible total.

No amount per unit is recorded beside these. If a per-foot figure ever joins the catalog, it will be a decision taken against this one rather than an addition to it.

## Considered Options

- **A per-unit price, as a Product has** — rejected: the seller prices a job, not a foot, and a per-unit figure multiplied by a quoted quantity announces a total nobody in the business ever quoted.
- **A last Charge with no ceiling** — rejected: it bills every job past the schedule at the last amount, and it hides the missing price inside a total that looks deliberate.
- **Both bounds typed on each Charge** — rejected: two fields for one range let the seller leave a gap (`1000 – 1500`, then `1800 – 2000`) or an overlap (`1000 – 1500`, then `1400 – 2000`), and nothing catches either until a quote lands in the hole.
- **A minimum amount beside a per-unit price** — rejected: it keeps the per-unit figure that is not how the work sells, and the minimum then applies only when the arithmetic happens to fall short of it.
- **Pro-rating inside a range** — rejected: a range's amount is what the job costs. A rate inside the range, applied to part of it, is a price per unit wearing a range's clothes.
- **One Charge covering everything, one per Service** — rejected: it is a minimum and a ceiling with nothing between them, so a catalog holding two sizes of job could state only the first.
- **A Charge row carrying Each's price, with a ceiling of one** — rejected: a per-unit price is not a range. `up to 1 ea` reads as a ceiling of one cleanup, and the second cleanup would have no price at all (ADR-0018).

## Consequences

- A `service_charges` table: the **Service**, a ceiling quantity, an amount in cents, a sort order and a creation time, cascading with its **Service**. The floor is not a column — it is the previous row's ceiling, read in order.
- A ceiling is a quantity in the **Service**'s **Unit**, and no two **Charges** of one **Service** may share a ceiling, so the order the card shows is the order the quote will read.
- A **Service** charging in **Each** carries no **Charges** at all: its amount is the row's own figure. The two shapes never meet in one **Service**, and changing a **Service**'s **Unit** to **Each** leaves no **Charges** behind it.
- A **Labor** **Service**'s **Charges** are ceilings in hours, and each amount is per worker, because a **Worker-hour** is one worker for one hour (ADR-0019). A job two workers take bills twice what the **Charge** states, and that doubling is worked out in the quote, never in the catalog.
- The **Charges** are what the Services card's Charges section edits, what its `Charged by` column stands beside, and what the exported catalog's `Rates` column summarises: one schedule, three surfaces, and one place it is kept.
- A **Service** with no **Charge** and no amount is a **Preview** (ADR-0018), and saving one is explicit, so a schedule half-typed is never catalogued quietly as a priced service.
