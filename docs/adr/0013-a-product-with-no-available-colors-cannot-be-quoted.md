# A Product with no available Colors cannot be quoted

A **Product** offers its own **Colors** (ADR-0009), and the catalog can withhold any one of them. When every **Color** a **Product** offers is **Unavailable**, there is nothing a **Line** could choose: the **Product** is not quotable at all, and it says so once. The refusal names the **Product** and the reason — `Product "Fascia" offers no available colors, so it cannot be quoted right now.` — rather than asking the seller to select a **Color** from an empty list.

A **Product** that offers no **Colors** at all is a different case and unchanged: its **Lines** carry no **Color**, and they still issue, price and print.

## Decision

`shared/productColor.ts` answers the question and keeps the words. `offeredColors()` is the whole offer, `quotableColors()` is that offer less the **Colors** withheld, and `noAvailableColorsReason()` is the one sentence a refusal says. The Line pricer refuses such a **Product** by name, the quote screen leaves it out of its picker the way it leaves out a **Preview**, and a **Copied Quote** flags a **Line** that still carries it, so a draft never looks ready for a **Line** the issue endpoint would refuse.

## Considered Options

- **Reuse "must have a Color selected"** — rejected: it asks for a choice that does not exist and names no **Product**, so the seller is told to fix the wrong thing.
- **Mark the Product Unavailable** — rejected: it is in stock and sells again the moment one of its **Colors** returns; the **Product** is not withheld, its offer is empty, and the row should say which.
- **Quote the Line without a Color, as a Product offering none does** — rejected: that would invent a colourless variant the catalog never described, and a **Color** a customer agreed to is part of what the quote records.
- **Hide such Products from the Products table** — rejected: the catalog must still show them, with their **Colors**, or nobody could make one **Available** again.
- **Let the screen filter and the server trust it** — rejected: it is exactly how the two came to disagree, and every other client would be free to quote what the picker would not offer.

## Consequences

- The quote screen's picker leaves the **Product** out, and a **Line** already carrying it reports the sentence in its **Product** cell instead of showing an empty **Color** picker.
- Issuing is refused before anything is written, in the same words the screen shows — the same function answers both, so they cannot drift apart.
- A **Copied Quote** brings the **Line** back flagged (`no-colors`) with no **Color** to re-resolve and no colour prompt beside it.
- A draft that still carries such a **Line** is held rather than printed: the screen refuses to issue or export it, and the draft export refuses it for the same reason, until one of the **Product**'s **Colors** returns to **Available** or the **Line** is removed. A **Line** whose **Product** is merely **Unavailable** still exports, so this is the one state a draft cannot leave through paper.
- Restoring one **Color** to **Available** makes the **Product** quotable again, with nothing else to change.
