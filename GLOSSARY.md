# AdelCo Catalog & Quotes

A catalog of **Products** — metal or otherwise — sold by the foot, by the piece, by the pound, or at a **Fixed Price**, of **Services** charged by the range of work or of hours they cover, and the customer quotes assembled from them: one kind from the **Products**, one from the **Services**.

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
The measure an offering is sold in.
The app knows six — linear feet, square feet, pieces, pounds, **Each** and **Worker-hour** — and what an offering may declare is narrower. A **Product** declares linear feet, square feet, pieces or pounds, or none at all and is **Fixed Price**; a **Service** declares linear feet, square feet, **Each** or **Worker-hour**, and never none.
Chosen on the offering when it is added; every **Line** that quotes it counts in it and no **Line** may choose another — save that a **Labor** **Service Line** counts its workers, since a crew is not a measure of the work.
Spelled out where it is offered as a choice and where the catalog tables state it in their Unit column — Linear feet, Square feet, Pieces, Pounds, Each, Worker-hour — and written as a symbol where a figure reads in it: lf, sf, pc, lb, ea, wh. A quantity of exactly one takes the singular, as in 1 pc or 1 lb; a measure of a surface or of work keeps one form either way, as in 1 sf and 1 ea.
_Avoid_: Measure, Mode, Basis, Quantity type, Sold by

**Each**:
A **Unit** counting work performed rather than goods delivered: a garden cleaned twice is 2 ea.
Only a **Service** declares it, and always in whole things, since a piece of work is not done one and a half times.
_Avoid_: Visit, Trip, Time, Hour

**Worker-hour**:
A **Unit** counting one worker's hour of work: 2 wh is two hours, or two workers for one.
Only a **Labor** **Service** declares it: a **Charge**'s ceiling counts the hours of one worker's work and its amount is per worker, and a **Service Line**'s quantity is the number of workers who take the job.
_Avoid_: Man-hour, Labour hour, Hour

**Fixed Price**:
The state of a **Product** that declares no **Unit**: its **Line** has no quantity, and its **Price** is charged once rather than per unit.
A **Service** is never **Fixed Price**: it always declares a **Unit**, and a flat rate is `1 ea`.
_Avoid_: Flat fee, Flat rate, Lump sum, No quantity

**Price**:
The amount charged per **Unit**, or the amount charged once for a **Fixed Price** **Product**. A **Size**'s **Price** wins; a **Material Type**'s **Price** covers its **Sizes** when it has none.
A **Service** charges in **Each** by one **Price**, and by a **Charge Schedule** otherwise: one priced by the foot, the square foot or the **Worker-hour** holds no **Price** at all.
_Avoid_: Rate, Cost, Unit price

**Currency**:
Canadian dollars, the only money a **Price**, a **Charge** or a **Grand Total** is stated in. Never converted, never mixed.
_Avoid_: Money, Denomination, FX

**Preview**:
An offering saved for completion later, visibly incomplete: a **Product** with no **Material Types**, a **Service** with nothing to bill with — no **Price** when it charges in **Each**, no **Charge** otherwise.
A **Preview** cannot be quoted.
_Avoid_: Draft, Placeholder, Out of stock

**Unavailable**:
A **Product**, **Service** or **Color** temporarily withheld from sale: excluded from new quotes, preserved in history.
A declared **Component** that goes **Unavailable** stays declared; the quote names it as unavailable rather than quietly dropping it.
_Avoid_: Inactive, Out of stock, Preview

**Status**:
The one state an offering shows: Available, **Unavailable**, or **Preview**.
**Preview** outranks **Unavailable**: a **Product** with no **Material Types**, or a **Service** with nothing to bill with, reads as a **Preview** even while withheld from sale.
Not to be confused with an **Issued Quote**'s **Quote Status**, which records the customer's answer rather than an offering's state.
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

**Photo**:
The picture a **Product** or a **Service** is recognized by in the catalog, so a row is read by sight before its name.
One per offering: choosing another replaces it, and removing it leaves the same empty frame an offering that never had one shows.
Kept small — a thumbnail — because it is drawn beside the name, never on its own.
_Avoid_: Image, Picture, Icon, Avatar

### Services

**Service**:
A named piece of work a customer can be charged for, such as Garden Cleanup.
Carries a **Service Type** and one **Unit**, and either a **Price** or a **Charge Schedule**; no **Material Types**, **Sizes** or **Colors**.
A **Service** is quoted on a **Service Quote** and never on a **Product Quote**, and the **Products** a job uses are added beneath its **Line** there.
_Avoid_: Job, Task, Labour, Work item

**Service Type**:
What a **Service**'s amount already contains: **All-inclusive**, the workers and the products, or **Labor**, the worker's time alone.
Decides the **Unit** the **Service** may charge by, so the seller never pairs the two.
_Avoid_: Kind, Category, Class, Mode

**All-inclusive**:
The **Service Type** whose amount covers the workers and the products a job takes, so the job is charged by what it measures: linear feet, square feet, or **Each**.
_Avoid_: Complete, Turnkey, Full service, Package, Fixed

**Labor**:
The **Service Type** whose amount covers a worker's time alone, so the **Service** is charged by the **Worker-hour** and by nothing else.
_Avoid_: Labour, Labour-only, Hourly, Time and materials

**Charge**:
An amount that covers a range of work rather than a unit of it: `1000 – 1500 sf`, $280.00.
The first runs from zero and so sets the **Service**'s minimum, and the last closes the schedule. A **Service Line** takes one as its **Price**, so a range names the work its amount was chosen for rather than being sought out by a quantity.
_Avoid_: Tier, Band, Bracket, Slab, Step, Rate

**Charge Schedule**:
The **Charges** a **Service** declares, each range picking up where the last one ended.
Only a **Service** charging by the foot, the square foot or the **Worker-hour** has one; one charging in **Each** has a **Price** instead.
_Avoid_: Rate card, Price list, Ladder, Table, Tiered pricing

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
A quote under construction from the catalog, of one of two kinds: a **Product Quote** or a **Service Quote**. Becomes an **Issued Quote** once issued.
_Avoid_: Draft order, Basket

**Kind**:
Which of the two a **Customer Quote** is: a **Product Quote** or a **Service Quote**. Taken once, in the empty state that already carries the instructions, and never swapped afterwards: filling the other table means clearing the draft and starting again. Every payload carries the kind, so no document is built from a guess (ADR-0021).
Not a **Service Type**: a **Service** holds exactly one of those, and a **Service Line** states its **Type** rather than offering it.
_Avoid_: Mode, Type, Category

**Product Quote**:
The **Customer Quote** assembled from **Products**, each **Line** a **Product** with its **Material Type**, **Size**, **Color** and **Components**.
_Avoid_: Quote with products, Material quote, Goods quote

**Service Quote**:
The **Customer Quote** assembled from **Services**, each of its **Lines** a **Service**, with the goods the work uses hanging beneath it.
No **Product** stands as a **Line** of its own here: goods join this quote only as **Products & Components** under a **Service**.
_Avoid_: Quote with services, Job quote, Work quote

**Copied Quote**:
A **Customer Quote** started from an **Issued Quote** by copying it: its **Lines** carry over, but each **Size** is re-resolved and each **Price** and **Unit** read from today's catalog, so a **Copied Quote** may cost more or less than the quote it came from, or stop charging a quantity the catalog no longer sells that way.
**Components** carry over with their **Product**, re-resolved the same way, even when the catalog no longer declares them. A **Charge** is re-resolved by its ceiling: one the catalog still holds lends its amount, one it has dropped keeps the amount the quote carries and is flagged, and one whose **Service** changed **Unit** is dropped and named.
_Avoid_: Duplicate, Clone, Re-issue

**Issued Quote**:
A numbered quote that snapshots what was chosen at issue time, row by row: a **Product**'s **Material Type**, **Size**, **Color** when one was offered, **Price**, and — unless the **Product** is **Fixed Price** — its **Unit** and quantity; a **Service**'s **Type**, the **Price** or **Charge** it was given, and the workers that took the job; and beneath each row the **Components** or **Products & Components** it carried.
Also called an **Invoice** on the printed document.
_Avoid_: Order

**Issue Date**:
The day an **Issued Quote** was issued: the day printed on its documents and the day the Issued Quotes table lists first, stored on the quote's own row.
A draft carries the day it is being built, and issuing fixes it — the workstation's own calendar day, never the UTC day (ADR-0012). Not to be confused with the **Completed Date**, which only a Finished quote carries.
_Avoid_: Quote Date, Created Date

**Quote Status**:
The outcome an **Issued Quote** records as the **Customer** answers it, and whether the work itself is done: Accepted, Pending, Declined, or Finished.
Stored on the quote and changed in place as the answer arrives, never derived from its snapshotted **Lines**: a quote is issued Pending, and the seller records the answer afterward from the Issued Quotes table. A quote issued before the Status existed reads as Pending, no answer having been recorded for it. **Finished** says the project itself is done rather than merely answered, and it alone among the four carries a **Completed Date**; any other Status holds none.
_Avoid_: Done, Rejected, Won, Lost

**Completed Date**:
The day the work an **Issued Quote** was sold for was actually done, carried only while its **Quote Status** is Finished.
Written the moment the seller marks the quote Finished — that day, unless corrected — and editable in place from the Issued Quotes table, where it stands beside the quote's **Issue Date** in a column of its own. A Status that leaves Finished takes the date with it: a quote not Finished has no day the work was done.
_Avoid_: Finished Date, Done Date, Close Date

**Quote Number**:
The identifier an **Issued Quote** receives when it is issued: a short random code of five characters from an alphabet that leaves out the ones read alike (no `0`/`O`, no `1`/`I`), checked against every number already issued so a collision never writes. The code is the whole number — no year, no prefix, no sequence — and it never repeats.
A **Customer Quote** has none; its documents print `DRAFT` in its place.
_Avoid_: Reference, Quote ID, Ticket

**Line**:
One row of a **Customer Quote**: on a **Product Quote** a **Product**, **Material Type**, a **Size** when the type has any, a **Color** when the **Product** offers one, a quantity in its **Product**'s **Unit** — or none at all when the **Product** is **Fixed Price** — and an optional free-text note printed beside it.
A **Component**'s **Line** sits beneath its **Product**'s and carries no note.
_Avoid_: Item, Row, Entry

**Service Line**:
A **Line** of a **Service Quote**: a **Service**, its **Type**, the amount the seller picks for it — its **Price** in **Each**, one of its **Charges** otherwise — a quantity, which is a count of work done in **Each**, a number of workers in **Worker-hour**, or nothing at all by the foot or the square foot, and an optional free-text note.
The goods the work uses hang beneath it and are no **Lines** of their own.
_Avoid_: Service row, Job line, Work line

**Products & Components**:
The goods a **Service Line** carries: the **Products** the work uses, each with the **Components** its **Product** declares.
They are listed beneath their **Service** and are no **Lines** of their own; only those marked **Include in Price** are billed.
_Avoid_: Materials, Supplies, Kit, Add-ons

**Empty invoice**:
The state of a **Customer Quote** whose **Lines** record neither a quantity nor a note: nothing is billed, and the quote's document omits its billing figures.
On a Product Quote the table shows no Quantity, Notes or Total Price column; on a Service Quote the Notes and Total Price columns go and the Quantity column stays — it holds the **Charge** picker a **Service Line** is priced from, which states the range of its **Charge** alone, with the amount left off (ADR-0027).
On a Service Quote, nested **Products & Components** keep their existing **Price per Unit** lines; the **Service Line**'s own per-unit price line is omitted.
Such a quote is exported, never issued: an **Issued Quote**'s **Line** is one that bills.
_Avoid_: Unpriced quote, Price on request, Quote without prices

**Include in Price**:
A row's billing state: when set, its total counts toward the **Grand Total**; when clear, the row is listed and not charged, its cost already inside the amount above it in the quote.
A **Component** starts out of the price, its cost inside the **Price** of the **Product** it comes with; a **Product** under a **Service** starts out of it beneath an **All-inclusive** amount, which covers the workers and the products, and in it beneath a **Labor** one, which covers a worker's time alone.
Nothing inside a row that is out of the price may be in it: a **Component** whose **Product** is not billed cannot be billed either.
_Avoid_: Free, Billable, Chargeable

**Grand Total**:
The sum of the totals that count: every **Line**'s, and only those **Components** and **Products** marked **Include in Price**. The figure a **Senior Discount** reduces.
_Avoid_: Total, Subtotal, Sum

**Down Payment**:
The share of the **Grand Total** the customer pays on accepting the quote, chosen from fixed percentages. Printed on the quote; it never changes the **Grand Total**.
_Avoid_: Deposit, Advance, Prepayment

**Senior Discount**:
A fixed percentage taken off the **Grand Total** for senior customers. A quote prints both the **Grand Total** and the reduced amount.
_Avoid_: Discount, Rebate, Concession

**Signature**:
The two rules a quote is signed on at the foot of its document, one for the **Customer** and one for the Seller.
Signature is required for any sale over $3,000.00, and the document states that rule beneath them — on every quote, whatever its own total.
_Avoid_: Sign-off, Initials, Autograph
