# A copy re-links a Material Type by name, and flags one the catalog renamed

An **Issued Quote** records its **Material Type** as a name and nothing else: `issued_quote_items` has no `source_material_id`, unlike `source_product_id` and `source_color_id`. A **Copied Quote** therefore re-resolves the **Material Type** by comparing that name against the ones its **Product** now offers (ADR-0003). The catalog can rename a **Material Type** between the two, and then the name matches nothing: the row draws a picker with no option selected, the **Line** has no **Price** to bill from, and nothing says why. The seller first hears of it from the server's refusal when they press Issue.

A **Line** whose **Material Type** the catalog no longer offers is not a **Line** waiting to be filled in — it is one that was filled in and lost its meaning. So it arrives flagged, exactly as a **Product**, **Color** or **Size** that went missing does.

## Decision

The row already walks to the answer. `computeProductRows` asks `resolveChosenSize` for the **Material Type** and **Size** a **Line** names, and the flag is that walk's result read once, below it: `Boolean(product && productMaterials.length > 0 && selectedMaterial === null)`. A `Product` that declares no **Material Types** has none to choose, so it is never flagged.

The refusal says which of the two happened. A row that names nothing is asked for a **Material Type** in the words it always was — `Please select a Material Type.` One that names a **Material Type** the **Product** no longer offers is told back by that name — `Material Type "Aluminum" is no longer offered - please select a replacement.` — mirroring the **Size** sentence beside it.

The **Size** layer stays silent. `resolveCopiedSize` is handed a `null` **Material Type** and answers with no flag at all, which is what `shared/size.test.ts` holds it to. The **Size** is not what went missing, and flagging it there would print `Size "#null"` and blame a choice the seller never made.

## Considered Options

- **Record `source_material_id` on issued rows** — the honest re-link, and the change that would let a copy follow a renamed **Material Type** instead of asking about it. Rejected here as its own decision: it changes what the archive holds, and it does not help the **Material Type** that was deleted and made again, which the name already cannot distinguish.
- **Answer `sizeIssue: 'deleted'` from `resolveCopiedSize` for a missing Material Type** — rejected: it lies about the **Size**, and the refusal then names `Size "#null"`.
- **Price the row from the **Price** the quote was issued at** — rejected, and the same option ADR-0003 rejected: it prints figures no **Size** in the catalog carries.
- **Flag it only when the name is blank, as the screen used to** — rejected: that reads "not chosen yet" into a **Line** that was chosen, and prices it at zero in silence.
- **Gate the copy banner on the new flag** — rejected: the banner's sentence is copy-specific ("items from the copied quote"), so a fresh quote with a **Material Type** nobody has picked yet would print a false one.

## Consequences

- A **Copied Quote** whose **Material Type** was renamed arrives with `hasMaterialIssue: true`, a red **Material** cell, and a refusal that names the old label. It never bills zero silently.
- The **Issue Quote** button stays live for such a row — the screen's selection gate does not read this flag — so the refusal is stated when the seller presses Issue, in the words the row's own sentence already uses, instead of arriving from the server's `400` afterwards.
- The same walk answers a **Line** in a draft that was open when the catalog changed, one restored from a saved draft, and the goods beneath a **Service** (ADR-0021), because the catalog is re-read every time the rows are computed.
- A **Component** whose own **Material Type** was renamed is refused once, by name, in the **Component**'s sentence; the flag belongs to the row that carries it.
- An unchanged catalog re-prices a copy at today's **Prices** with no flags. Nothing here snapshots a figure.
