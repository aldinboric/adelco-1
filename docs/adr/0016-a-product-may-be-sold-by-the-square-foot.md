# A Product may be sold by the square foot, and its Line bills the area the seller types

The catalog measured length, counted pieces and weighed pounds (ADR-0011), and panels, soffit and fascia are quoted by the area they cover. **Square feet** are a **Unit** like the others: a **Product** declaring `sf` is read per square foot, and its **Line** multiplies that **Price** by the quantity the seller types, exactly as footage does. An area is measured, not counted, so a quantity may carry the decimals a tape measure shows.

The alternative was to have the **Line** work the area out of the **Size**'s width and length — the numbers are already in the catalog — and multiply it by a count. It was rejected: a **Size**'s width and length describe the piece that is cut, not the surface a run covers, and the catalog holds no coverage figure that would turn one into the other. Asking the seller for the area is asking for the one number only they know, which is what a quantity already is.

## Consequences

- The footer totals gain a third measure beside footage, a count and a weight: 14.5 lf and 40.5 sf are two figures, never 55 of anything.
- Both tables whose `unit` CHECK names the measures — the catalog's **Products** and the archive's Lines — are rebuilt once to take `'sf'`, discovered from the table's own shape so a database restored from a backup is rebuilt again. The **Products** table is a parent with children, so its rebuild drops it with foreign keys off, or every **Color**, **Material Type** and declared **Component** would go with it.
- The printed catalog's price suffix follows the **Unit** as it already did: `/lf`, `/sf`, `/pc`, `/lb`.
