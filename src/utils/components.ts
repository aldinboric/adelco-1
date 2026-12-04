// The one place that answers how a Product's Components read: the count shown beside its
// name in the Products tab, and which Products may be added to a declaration there.

/** `No components`, `1 component`, `3 components`. */
export function componentCountLabel(count: number): string {
  if (count === 0) return 'No components';
  return count === 1 ? '1 component' : `${count} components`;
}

/** A Product as far as the Component picker cares: what it is called, and whether it may be included. */
export interface ComponentCandidate {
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
