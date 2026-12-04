// The one place that answers how an Issued Quote's rows nest. A Component is archived beneath
// the Product Line that carried it (ADR-0006), and the rows were written parent first, in
// display order — so grouping by the parent link is what reads the archive back in the order
// it was built, here and in the copy that rebuilds a draft from it.

/** An archived row, as far as its place in the tree matters. */
export interface ArchivedLine {
  id: number;
  parent_item_id: number | null;
}

/** One Product Line with the Components supplied beneath it, in the order they were built. */
export interface IssuedQuoteLine<T> {
  item: T;
  components: T[];
}

/**
 * The archive read as a tree: each Product Line with its Components beside it, Products and
 * their parts both in insertion order. A row naming a parent that is not among the rows is
 * read as a Line of its own rather than vanishing — an archive never loses what it recorded.
 */
export function issuedQuoteLines<T extends ArchivedLine>(
  items: readonly T[]
): IssuedQuoteLine<T>[] {
  const componentsByParent = new Map<number, T[]>();
  for (const item of items) {
    if (item.parent_item_id === null) continue;
    const siblings = componentsByParent.get(item.parent_item_id);
    if (siblings) siblings.push(item);
    else componentsByParent.set(item.parent_item_id, [item]);
  }

  const known = new Set(items.map((item) => item.id));
  return items
    .filter((item) => item.parent_item_id === null || !known.has(item.parent_item_id))
    .map((item) => ({ item, components: componentsByParent.get(item.id) ?? [] }));
}
