# AdelCo Catalog & Quotes

A catalog of products — metal or otherwise — sold by the foot, by the piece, by the pound, or at a **Fixed Price**, and the customer quotes assembled from them.

## Language

### Catalog

**Product**:
A named offering a customer can be quoted for, such as Fascia or Downpipes.
Groups one or more **Material Types**; a **Product** with none is a **Preview**.
_Avoid_: Item, SKU, Group

**Material Type**:
A variation of a **Product** by material, such as Aluminum, Metal, or Wood.
Carries the price used for all its **Sizes** when it has none of its own.
_Avoid_: Material, Variant, Sub-product

**Size**:
One sellable variant of a **Material Type**, described by its **Dimensions** and priced on its own.
_Avoid_: Measurement, Measure, Option, Length

**Dimension**:
One of the three parts of a **Size**: gauge, width (inches), length (feet).
Each is optional; at least one identifies a **Size**.
_Avoid_: Measure, Spec

**Component**:
A **Product** that another **Product** declares as one of its parts.
Declaring it says nothing about how it sells: a **Component** is still quoted on its own like any **Product**.
_Avoid_: Add-on, Accessory, Part, Sub-product

**Components**:
The **Products** one **Product** declares as its parts.
A **Customer Quote** adds only **Components** the **Product** itself declares.
_Avoid_: Kit, Assembly, BOM, Bundle

**Unit**:
The measure the **Product** is sold in: linear feet, square feet, pieces, or pounds.
Chosen on the **Product** when it is added; every **Line** that quotes it counts in it and no **Line** may choose another.
Spelled out where it is offered as a choice — Linear feet, Square feet, Pieces, Pounds — and written as a symbol where a row states it or a figure reads in it: lf, sf, pc, lb. A quantity of exactly one takes the singular, as in 1 pc or 1 lb; a measure of a surface keeps one form either way, as in 1 sf.
_Avoid_: Measure, Mode, Basis, Quantity type, Sold by

**Fixed Price**:
The state of a **Product** that declares no **Unit**: its **Line** has no quantity, and its **Price** is charged once rather than per unit.
_Avoid_: Flat fee, Flat rate, Lump sum, No quantity

**Price**:
The amount charged per **Unit**, or the amount charged once for a **Fixed Price** **Product**. A **Size**'s **Price** wins; a **Material Type**'s **Price** covers its **Sizes** when it has none.
_Avoid_: Rate, Cost, Unit price

**Currency**:
Canadian dollars, the only money a **Price** or a **Grand Total** is stated in. Never converted, never mixed.
_Avoid_: Money, Denomination, FX

**Preview**:
A **Product** with no **Material Types**, saved for completion later.
A **Preview** **Product** cannot be quoted.
_Avoid_: Draft, Placeholder, Out of stock

**Unavailable**:
A **Product** or **Color** temporarily withheld from sale: excluded from new quotes, preserved in history.
A declared **Component** that goes **Unavailable** stays declared; the quote names it as unavailable rather than quietly dropping it.
_Avoid_: Inactive, Out of stock, Preview

**Status**:
The one state a **Product** shows: Available, **Unavailable**, or **Preview**.
**Preview** outranks **Unavailable**: a **Product** with no **Material Types** reads as a **Preview** even while withheld from sale.
_Avoid_: Condition, State, Phase

**Color**:
A globally managed finish, with a hex code, chosen for a **Line** or a **Component**.
Carries no money of its own.
A **Product** offers its own **Colors**; a **Line** chooses among what its **Product** offers (ADR-0009).
_Avoid_: Finish, Shade

**Offered Colors**:
The **Colors** a **Product** sells: the ones ticked for it, or every **Color** in the catalog when it offers all of them.
The switch also covers **Colors** added later, so a **Product** offering all of them needs no re-save when the catalog grows.
A **Product** may offer none, a few, or all; a **Line** whose **Product** offers none carries no **Color** at all.
_Avoid_: Palette, Allowed colors, Color list

### Quotes

**Customer**:
The person or organization a **Customer Quote** is addressed to, named in the quote itself.
AdelCo keeps no customer records: the same customer is a new name on every quote.
_Avoid_: Client, Buyer, Account

**Customer Address**:
Where the **Customer** is reached, written as one free-text line the quote carries beside the name — a street, a city, a postal code — and printed under it in the quote's metadata card.
Like the name, it belongs to the quote rather than to a customer record: the same customer is a new address on every quote.
_Avoid_: Billing address, Shipping address, Contact, Location

**Customer Quote**:
A quote under construction from the catalog. Becomes an **Issued Quote** once issued.
_Avoid_: Draft order, Basket

**Copied Quote**:
A **Customer Quote** started from an **Issued Quote** by copying it: its **Lines** carry over, but each **Size** is re-resolved and each **Price** and **Unit** read from today's catalog, so a **Copied Quote** may cost more or less than the quote it came from, or stop charging a quantity the catalog no longer sells that way.
**Components** carry over with their **Product**, re-resolved the same way, even when the catalog no longer declares them.
_Avoid_: Duplicate, Clone, Re-issue

**Issued Quote**:
A numbered quote that snapshots what was chosen at issue time: for each **Line** its **Product**, **Material Type**, **Size**, **Color** when one was offered, **Price**, and — unless the **Product** is **Fixed Price** — its **Unit** and quantity, with its **Components** beneath it.
Also called an **Invoice** on the printed document.
_Avoid_: Order

**Quote Number**:
The identifier an **Issued Quote** receives when it is issued: the year of its date, an optional configured prefix, and a sequence that restarts each year.
A **Customer Quote** has none; its documents print `DRAFT` in its place.
_Avoid_: Reference, Quote ID, Ticket

**Line**:
One row of a **Customer Quote**: a **Product**, **Material Type**, a **Size** when the type has any, a **Color** when the **Product** offers one, a quantity in its **Product**'s **Unit** — or none at all when the **Product** is **Fixed Price** — and an optional free-text note printed beside it.
A **Component**'s **Line** sits beneath its **Product**'s and carries no note.
_Avoid_: Item, Row, Entry

**Without Quantity and Notes**:
The state of a **Customer Quote** whose **Lines** record neither a quantity nor a note: the table shows no Quantity, Notes or Total Price column, nothing is billed, and the quote's document prints those three columns empty.
Every other column is filled by the same rules as always, and the **Line** still names its **Product**, **Material Type**, **Size** and **Color**.
Such a quote is exported, never issued: an **Issued Quote**'s **Line** is one that bills.
_Avoid_: Unpriced quote, Price on request, Quote without prices

**Include in Price**:
A **Component**'s billing state: when set, its **Line** total counts toward the **Grand Total**; when clear, the **Component** is listed and not charged, its cost already inside the **Price** of the **Product** it comes with.
Every **Component** starts out of the price.
_Avoid_: Free, Billable, Chargeable

**Grand Total**:
The sum of the **Line** totals that count: every **Product**'s, and only those **Components** marked **Include in Price**. The figure a **Senior Discount** reduces.
_Avoid_: Total, Subtotal, Sum

**Down Payment**:
The share of the **Grand Total** the customer pays on accepting the quote, chosen from fixed percentages. Printed on the quote; it never changes the **Grand Total**.
_Avoid_: Deposit, Advance, Prepayment

**Senior Discount**:
A fixed percentage taken off the **Grand Total** for senior customers. A quote prints both the **Grand Total** and the reduced amount.
_Avoid_: Discount, Rebate, Concession

**Signature**:
The two rules a quote is signed on at the foot of its document, one for the **Customer** and one for the Seller.
A signature is required for any sale over $3,000.00, and the document states that rule beneath them — on every quote, whatever its own total.
_Avoid_: Sign-off, Initials, Autograph
