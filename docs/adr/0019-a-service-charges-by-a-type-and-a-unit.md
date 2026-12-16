# A Service charges by a Type and a Unit, and is never Fixed Price

A **Service Type** is the first thing a **Service** states about how it charges, and it is not a label sitting above the pricing — it decides the pricing. An **All-inclusive** amount covers the workers and the products the job takes, so the job is charged by what it measures: the foot, the square foot, or **Each**. A **Labor** amount covers a worker's time alone, so it is charged by the **Worker-hour** and by nothing else. Those are the four pairings the business has, and the card offers them rather than letting them be assembled freely: a **Labor** **Service** priced by the square foot would leave the seller no way to say what the square foot bought.

A **Unit** is therefore not optional on a **Service**. A **Product** may decline one and be **Fixed Price** — no quantity on the **Line**, the amount charged once (ADR-0011) — and the obvious temptation is to let work use that same absence: a cleanup at $250.00 becomes "$250.00, once" and the catalog needs no new measure at all.

That fails twice. Work is done again and again: a garden cleared twice is $500.00, and a **Fixed Price** **Line** carries no quantity by design, so the second clearing has nowhere to be recorded. And once **Each** exists, an absence beside it offers two ways to charge once — `1 ea` of $250.00 and a $250.00 **Fixed Price** are the same money under different words — so the seller has to choose between them and both the card and the quote have to explain what the difference is. One question with two answers is a question that gets answered differently on two quotes.

What a **Service** may declare is narrow, and both narrow measures are its own. **Each** counts work performed rather than goods delivered, so a garden cleared twice is `2 ea`, and it counts whole things only: a piece of work is not done one and a half times. A **Product** never declares it — a doubled cleanup is not two of a good — and **Each** is not pieces under another name: pieces count what was delivered, **Each** counts what was done. **Worker-hour** follows the same rule from the other side, counting hours of one worker's time, so `2 wh` is two hours of one worker or one hour of two. Only a **Labor** **Service** declares it, and no **Product** ever does.

## Considered Options

- **No Unit on a Service, as a Product may have none** — rejected: a **Fixed Price** **Line** has no quantity (ADR-0011), so work done twice could not be billed as twice anything, and the card would have to state that a thing done N times cannot be sold N times.
- **Each treated as Fixed Price with a quantity on the Line when the seller wants one** — rejected: it makes the quantity optional per **Line** again, which is the ambiguity ADR-0011 settled, and a bare 2 leaves every reader guessing whether it means two visits or two dollars.
- **The pieces measure, reused for work performed** — rejected: pieces count things delivered and read in the singular, as in `1 pc`; one measure serving both would make a count on a quote mean whatever the row above it happened to be.
- **A fifth measure on the service card meaning "no unit"** — rejected: ADR-0011 already refused a "fixed" measure beside feet, pieces and pounds. The absence of a measure says it better than a measure that multiplies nothing.
- **The measure on the Line, defaulting from the Service** — rejected: two answers to what a **Service** is sold in, and a quote that can disagree with the catalog it came from without saying so.
- **A Type that does not constrain the Unit, the seller pairing them freely** — rejected: the pairings the type allows are the pairings the business has, and the rest describe amounts nobody can read.
- **No Type column, the Unit implying it** — rejected: an **All-inclusive** **Service** and a **Labor** one could then both be charged by the foot, and the one fact the seller must state — whether the amount already contains the workers and the products — would go unrecorded.
- **An All-inclusive Service listing the products its amount includes** — rejected: the amount is what the seller has to state. A parts list that nothing bills against would be maintained, resolved and printed for every service in the catalog.

## Consequences

- The services table's unit `CHECK` names `'lf'`, `'sf'`, `'ea'` and `'wh'` and nothing else, and the column is not nullable, so no **Service** is ever **Fixed Price**. A second `CHECK` holds the type and the unit together — `'labor'` with `'wh'`, `'inclusive'` with `'lf'`, `'sf'` or `'ea'` — so a pairing the card cannot offer cannot arrive over the wire either.
- **Each** carries the symbol `ea` and one form either way — `1 ea`, `2 ea` — and a quantity in it is a whole number.
- **Worker-hour** carries the symbol `wh` and one form either way — `1 wh`, `8 wh`. An amount stated per **Worker-hour** is per worker, so the same hour worked by two workers bills twice what the **Charge** states (ADR-0020).
- **Each** and **Worker-hour** are measures the app knows and ones only a **Service** may declare, so the Products unit control, its refusal and its `CHECK` stand unchanged, and neither the products table nor the issued-quote archive is rebuilt.
- A quantity in **Each** or in **Worker-hour** has no footer total, no line formatter and no validation branch yet, because services are catalogued and not quoted. All three arrive the day a **Line** can carry one, and nothing here makes that day harder: the measure is declared once, where every measure is declared.
- A flat-rate service reads no worse for it: `1 ea` of $250.00 bills exactly what a **Fixed Price** would have billed, and the seller states it in a measure instead of in an absence.
