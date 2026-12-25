// The one place that answers how a Product's Components read: the count shown beside its
// name in the Products tab, and which Products may be added to a declaration there.

/**
 * `1 component`, `3 components` — or nothing at all: a Product that declares none has nothing
 * to count, and saying so beside its name only fills the row with an absence.
 */
export function componentCountLabel(count: number): string | null {
  if (count === 0) return null;
  return count === 1 ? '1 component' : `${count} components`;
}

/** A Product as far as the Component picker cares: what it is called, and whether it may be included. */
interface ComponentCandidate {
  id: number;
  name: string;
  is_component: number;
}

/**
 * The Products the picker may offer: those marked as Components, minus the Product being
 * edited and anything it already declares — so choosing one can only add, never repeat.
 */
export function selectableComponents<T extends ComponentCandidate>(
  products: readonly T[],
  selfId: number | null,
  declaredIds: readonly number[]
): T[] {
  const declared = new Set(declaredIds);
  return products.filter(
    (product) => product.is_component === 1 && product.id !== selfId && !declared.has(product.id)
  );
}

/** The three states a Product Line's Components column can be in. */
type QuoteComponentsColumnState = 'none-declared' | 'none-added' | 'added';

/**
 * What the quote's Components column shows for one Line: `No components defined` where the
 * catalog declares none, so no window opens onto nothing; a button where there is something
 * to add; an Edit components action once parts are on the Line (ADR-0005). Parts already on
 * the Line still count even if the catalog has stopped declaring them, so the window stays
 * reachable.
 */
export function quoteComponentsColumnState(
  declaredCount: number,
  addedCount: number
): QuoteComponentsColumnState {
  if (addedCount > 0) return 'added';
  return declaredCount === 0 ? 'none-declared' : 'none-added';
}

/** `1 component added`, `3 components added` — the state once parts sit under the Product. */
export function quoteComponentsAddedLabel(addedCount: number): string {
  return addedCount === 1 ? '1 component added' : `${addedCount} components added`;
}

/**
 * What a Component row is called: its Product's current name, else the name it was sold
 * under — a Copied Quote keeps a part the catalog has since lost, and a bare id would tell
 * the seller nothing about what to replace.
 */
export function componentNameLabel(
  product: { name: string } | null | undefined,
  fallbackProductName: string | null | undefined,
  productId: number | null,
  /** What to call a row whose Product and sold name are both gone — a good reads differently. */
  removedLabel = 'A removed Component'
): string {
  if (product) return product.name;
  const sold = fallbackProductName?.trim();
  if (sold) return sold;
  return productId === null ? removedLabel : `Product #${productId}`;
}

/**
 * What the pill on a Component row says: whether the Component is charged on top of its
 * Product, or its cost is already inside the Product's Price. Both states are stated, so a
 * Component left out of the price never reads as one the seller forgot to fill in
 * (GLOSSARY: Include in Price).
 */
export function inTotalPillLabel(inTotal: boolean): string {
  return inTotal ? 'Included in price' : 'Not included in price';
}
