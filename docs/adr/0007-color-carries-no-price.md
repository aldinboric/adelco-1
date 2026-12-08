# Color carries no price

A **Color** was priced per linear foot and added to every **Line's** per-foot figure. It is now a finish and nothing else: names and hex codes, managed globally, chosen for a **Line** or a **Component**. The Colors tab loses its Price column and its price field, the quote loses the `+$X/lf` caption under the colour select, and the colours catalog PDF loses the column. Money is carried by the **Product** and its **Material Type** or **Size**, nowhere else.

The stored columns stay: `metal_colors.price_per_lf_cents` keeps its `NOT NULL` constraint and is written as zero, and each issued **Line** still records `color_price_per_lf_cents` and `combined_price_per_lf_cents`. Old and new quotes then read through one code path, and no issued document changes its numbers.

## Considered Options

- **Drop the price columns in the same migration** — rejected: it rebuilds a `NOT NULL` table to delete a number, and it buys nothing the zero does not. History keeps its own snapshot columns either way.
- **Keep the price and let a colour be free when it is set to zero** — rejected: it keeps a second place where a price can be wrong, and every user would have to know that zero means "not charged".
- **Make the colour price optional per product** — rejected: nobody asked for a colour to cost money on some products and not others, and it would have to live in the variant layer, which is what a **Size** is for.

## Consequences

- A quote total is now `quantity × Price` plus **Additional Costs**. Nothing else multiplies.
- `combined_price_per_lf_cents` equals the **Product** side of the figure on every new line. It stays because issued rows already have it and the PDF prints against it.
- Historical quotes keep the colour surcharge they were sold with. Their totals do not move.
- Anything that named a price "per linear foot" now names a price per **Unit**; the colour was the only thing that tied that wording to feet.
