# A Service Line bills the Charge the seller picks, and a Labor Line multiplies it by its workers

_Amended by [ADR-0027](./0027-a-service-line-picks-its-charge-in-the-quantity-column.md): the pick is offered in the `Quantity` column, written as the range alone, and no `Price` column stands on any surface — the amount answers to `Total Price` alone. The billing below is unchanged._

ADR-0020 built the **Charge Schedule** as a reading of the work: the seller states what a range of work costs, the ranges touch and rise, and one amount covers a job of that size. It was written while no quote carried a **Service**, and it assumes the quote will hand the schedule a quantity in the **Service**'s **Unit** and take the amount of the range that quantity falls in. Nothing is multiplied there — ADR-0020 refused the per-unit figure a quantity would multiply, on purpose — so the range must price the line either by being resolved from a quantity the seller types, or by being chosen.

Resolving it puts the measurement before the quote, and the seller often does not have one: a quote is written to find out what a job costs, and the answer is a range of work nobody has surveyed yet. It also turns each range's ceiling into a refusal, because a job larger than the last range would have no amount at all and could not be quoted until another **Charge** was declared — which is a catalog edit performed at the counter, mid-quote, for one customer and every customer after him.

So the **Charge** itself is chosen. A **Service Line**'s `Price` column offers the **Service**'s price points: one in **Each**, one per **Charge** otherwise, each written as its range and its amount, `1000 – 1500 sf · $280.00`. The seller picks the one that prices this job, and the range stops being a lookup and becomes the description of what the amount buys. The figure the customer reads is one the seller chose for this job, which is the thing ADR-0020 set out to protect. What is given up is the guard: a range no longer knows how large the job is, so it cannot refuse one past its ceiling, and a seller may quote a small range for a large job. That is a pricing mistake, and the app's part is to state the price the seller chose rather than to infer the size of the work from the price of it.

**Each** needs none of this and keeps its **Price**: there a **Service Line** is a quantity times an amount exactly as a **Product**'s row is, and washing a wall twice is `2 ea × $250.00`.

A **Labor** **Service** is where the two figures part company. Its **Charges** are ceilings in hours — what a job of that duration costs — and each amount is per worker, because a **Worker-hour** is one worker for one hour (ADR-0019, ADR-0020). A two-man crew on a four-hour job owes two of those amounts, not the amount of the eight-hour range: the crew multiplies a job the seller priced once, and the eight-hour range is a different job. So a **Labor** **Service Line** carries a second figure beside the chosen **Charge** — the number of workers who take it, drawn as `×2` — and its total is that number times the amount. It is not a quantity in the **Service**'s **Unit** and the document invents none: the range already says how long the job runs, so a worker-hour figure on the line would be arithmetic the seller never did, stated to two decimals.

The amount is frozen into the **Issued Quote** with the range written out as text, so the words an old invoice prints survive the catalog being edited. Copying a quote reads the schedule again by ceiling: a **Charge** the catalog still holds lends its current amount, one it has dropped keeps the amount the quote carries and is flagged, and one whose **Service** changed **Unit** is dropped and named — the shape ADR-0005 gave a **Product** the catalog no longer holds.

## Considered Options

- **The schedule read as a function of the work, which ADR-0020 assumed** — dropped: it needs a measurement before the quote or a per-unit figure the catalog refuses to hold, and it makes the last ceiling a refusal performed on the seller's customer.
- **A per-unit figure beside the schedule** — rejected, unchanged: a per-square-foot number multiplied by a quoted quantity announces a total nobody quoted.
- **Total worker-hours as a Labor line's quantity** — rejected: it folds the crew into the hours and prices the job by a range it never occupied, since the eight-hour range already contains the doubling the crew would apply.
- **Pro-rating inside the chosen range** — rejected, unchanged: a range's amount is what the job costs, and a rate inside it is a price per unit wearing a range's clothes.
- **A free-text amount on the line instead of a catalog Charge** — rejected: it is the **Additional Costs** field ADR-0010 deleted, in a new place and with the catalog's schedule left unread.

## Consequences

- ADR-0020's catalog half stands entire: a ceiling per **Charge**, contiguous from zero, rising, no open top, no per-unit price, no pro-rating. One of its consequences is replaced by this record — a job past the last **Charge** is no longer kept out of a quote — so that ADR is amended rather than deleted, as ADR-0010 was.
- A **Labor** **Service Line** carries a whole number of workers, one or more. A **Service** by the foot or the square foot carries no quantity at all and is priced by its **Charge** alone. One in **Each** carries a count of whole things.
- `shared/` gains the one reading the catalog never needed: given a **Service** and a chosen **Charge**, what the line bills. It reads an amount and multiplies nothing except a crew.
- The catalog keeps stating what a range costs and gains no control from this: a **Charge** is chosen in the quote, and the Services card and its exported sheet print the ranges as they always did.
