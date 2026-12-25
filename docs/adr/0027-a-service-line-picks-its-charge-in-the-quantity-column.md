# A Service Line picks its Charge in the Quantity column, and its amount prints in Total Price alone

_Amended by [ADR-0028](./0028-a-service-line-prints-its-price-per-unit-where-a-count-multiplies-it.md): a Line whose count multiplies its amount — Each, Worker-hour — prints its Price per Unit under the Service's name in the document's `Service` column. The refusal below stands entire for measure-charged Lines and for any amount beside the range._

_Amends [ADR-0022](./0022-a-service-line-bills-the-charge-the-seller-picks.md) in where the pick is offered and how it is written, and [ADR-0017](./0017-a-quote-may-record-no-quantity-and-no-note.md) in which columns the switch hides on a Service Quote. The billing itself — a Charge chosen, a crew multiplying it — is unchanged._

ADR-0022 gave a **Service Line** a `Price` column: the **Service**'s price points offered there, one in **Each**, one per **Charge** otherwise, each written as its range and its amount, `1000 – 1500 sf · $280.00`. The column answered a real question — which **Charge** prices this job — but it stated two figures where the line carries one amount, and the amount standing beside the measure read as a rate: `$280.00` next to `1000 – 1500 sf` looks like a price per square foot, which ADR-0020 refused to hold in the catalog for exactly that reason. The figure the line bills was also stated twice, here and in `Total Price`.

So the column goes, on all three surfaces that showed it: the quote table, the issued quote's window, and the document. The **Charge** is picked in the `Quantity` column, written as the range it covers alone — `Up to 1500 sf`, `1000 – 1500 sf` — with no amount beside it. A **Labor** line's second figure, the number of workers who take the job, stands beneath the picker in the same column — `Workers × 2` on the screen, `×2` on the document; a line by the foot or the square foot asks for no count at all, and one in **Each** keeps its count and names no range, there being nothing to choose between. The amount a line bills answers to `Total Price` alone, on the screen, in the window and on the page, and the range stays written out in the archive as ADR-0022 froze it.

The footer's switch, **Empty invoice**, asks after this. The server's reading of a Service Quote still demands a chosen **Charge** on every measure-charged **Line**, whether or not the quote records a quantity — the amount is re-read from the catalog and frozen into the archive either way — so the switch cannot hide the column the picker lives in. On a Service Quote it now hides `Notes` and `Total Price` and leaves `Quantity` standing, the row drawing the picker alone in it; a Product Quote hides all three, as ADR-0017 recorded.

## Considered Options

- **The Price column kept, with the amount beneath the range** — rejected: it states the line's one amount twice, and the amount beside the measure still reads as a rate.
- **The amount printed under the range inside the Quantity column** — rejected: the same duplication in a new place; the range says what was quoted for, and the total says what it costs.
- **The switch hiding the Quantity column too, and the server asking for no Charge** — rejected: a measure-charged **Line** with no chosen **Charge** has no amount to freeze into the **Issued Quote**, and a copied quote reads the schedule back by the ceiling the line carries.

## Consequences

- ADR-0022's billing half stands entire — a **Charge** chosen by its ceiling, a **Labor** line multiplying it by its workers, the range frozen as text — and its presentation half is replaced by this record, as ADR-0020 was amended rather than deleted.
- A price point reads as its range alone: `shared/service.ts` carries no amount-bearing label on a price point, and the quote table, the issued quote's window and the document write the range the same way.
- The archive keeps `service_price_cents` as the amount at issue — a copy reads it when the catalog has dropped the **Charge** — and no surface prints it beside the range.
- The catalog still states what a range costs: the Services card and its exported sheet print `1000 – 1500 sf · $280.00` as they always did, because the seller configures prices there; the quote states them only in `Total Price`.
- The document's table loses a column: five answer a **Service Line** — `#`, `Service`, `Quantity`, `Notes`, `Total Price` — fitted by the rules the table already had.
