// The one place that answers what the goods beneath a Service bill with (ADR-0021): whether a
// Product added under a Service starts out of the price or in it, and what a Component of that
// Product may do while it sits there. The screen and the server both read these rules, so a row
// the seller watched is the row the quote stores.
//
// Nothing here prices anything: a good is a Product Line and bills through `shared/lineTotal.ts`
// like any other. What this module holds is the one rule that is not a Product's own — which
// amount a good's cost already sits inside, and therefore whether the good may be charged again.

import type { ServiceType } from './service.ts';

/**
 * Whether a good added beneath a Service starts out of the price.
 *
 * The Service Type is the catalog's own statement of what an amount already contains, so it is
 * the default and not a memory the seller has to keep (ADR-0021): an **All-inclusive** amount
 * covers the workers and the products, so the goods are already paid for and start out of the
 * price; a **Labor** amount covers a worker's time alone, so the goods are outside it and start
 * in it.
 */
export function includeInPriceByDefault(type: ServiceType): boolean {
  return type === 'labor';
}

/**
 * The good with `Include in Price` set as asked, and its Components kept where the good itself
 * is: a cost can sit inside only one amount at a time, so nothing beneath a good that is out of
 * the price may be in it — the parts are locked out rather than left charged beneath a line
 * nobody is billed for.
 *
 * The cast is the one the type system cannot make for us: a part comes back the same shape it
 * went in with one flag turned off, which is what its own type already says.
 */
export function withIncludeInPrice<
  C extends { in_total: boolean },
  G extends { in_total: boolean; components: C[] },
>(good: G, inTotal: boolean): G {
  return {
    ...good,
    in_total: inTotal,
    components: inTotal
      ? good.components
      : good.components.map((component) => ({ ...component, in_total: false }) as C),
  };
}

/**
 * A good with its Components where its own Include in Price puts them: the good unchanged, and
 * nothing beneath it left marked in the price unless it is. A window that closes on a good hands
 * its answer back through here, so the draft can never disagree with the rows it draws.
 */
export function withComponentsFollowingPrice<
  C extends { in_total: boolean },
  G extends { in_total: boolean; components: C[] },
>(good: G): G {
  return withIncludeInPrice(good, good.in_total);
}

/**
 * Whether one of a good's Components is billed: only when the good it comes with is, and only
 * when the part is marked Include in Price itself (GLOSSARY).
 */
export function goodComponentBills(goodInTotal: boolean, componentInTotal: boolean): boolean {
  return goodInTotal && componentInTotal;
}

/** One row as the Grand Total reads it: whether it counts, and what it bills. */
export interface BilledRow {
  in_total: boolean;
  cents: number;
}

/** A good with its parts, as the Grand Total reads it. */
export interface BilledGood extends BilledRow {
  components: readonly BilledRow[];
}

/**
 * What one good adds to the Grand Total: its own amount when it is Include in Price, and its
 * parts' own amounts beside it, each of which counts only inside a good that does. The screen
 * and the server both add a Service Quote up through here, so the figure watched and the figure
 * issued are one expression.
 */
export function goodBilledCents(good: BilledGood): number {
  return (
    (good.in_total ? good.cents : 0) +
    good.components.reduce(
      (sum, component) =>
        sum + (goodComponentBills(good.in_total, component.in_total) ? component.cents : 0),
      0
    )
  );
}

/**
 * Whether the window that edits a good's Components must state them locked out of the price:
 * true while the good itself is out of it, since a part cannot be charged beneath a row nobody
 * is billed for (GLOSSARY: Include in Price).
 */
export function componentsLockedOutOfPrice(goodInTotal: boolean): boolean {
  return !goodInTotal;
}
