# The footer totals take a Component like any other Line

The quote's closing bar sums every **Line**'s quantity in its own **Unit**, and a **Component** is a **Line**: it was supplied in a **Unit** of its own, priced from its own **Product**, and printed beneath the one it came with. [ADR-0008](./0008-a-line-bills-in-feet-or-in-pieces.md) expected those totals to leave **Components** out, "since they would otherwise be counted twice" — but nothing is counted twice, because a part carries its own quantity and never a share of its parent's. So the totals count it, and the item count beside them still counts **Products** alone: a part is not an item.

## Considered Options

- **Leave Components out of the totals, as ADR-0008 said** — rejected: the seller would read a bar that disagrees with the table directly above it, and the drip edge on the job would vanish from the only place its pieces are summed. The reason for excluding them does not hold.
- **Fold a part's quantity into its Product's figure** — rejected: six pieces of drip edge beside twelve feet of fascia is `12 lf · 6 pcs`, never eighteen of anything, and the part is billed in its own **Unit** (ADR-0011).
- **Count parts in the item count as well** — rejected: the count is of the **Products** the customer is quoted for, and a part is a part of the **Line** above it.

## Consequences

- `shared/quoteFooter.ts` is the one answer to which quantities the bar reads, and the quote's footer and the printed totals bar both read it, so the screen and the page cannot disagree.
- `shared/quoteFooter.test.ts` locks the reading: a quote carrying parts states `12 lf · 6 pcs`, not `12 lf`.
- A **Line** that bills nothing yet adds no **Unit** at all, and a **Fixed Price** **Line** still adds none, since it has no measure to be filed under (ADR-0011).
- This supersedes the footer clause of ADR-0008 and the aside in ADR-0011 that claimed parts were already left out.
