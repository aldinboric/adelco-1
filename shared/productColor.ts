// The one place that answers which Colors a Product offers, and how that offer reads in the
// Products table. A Product may offer none, a chosen few, or the whole catalog — the flag
// covers the last case, so a Color added to the catalog later is offered by every Product that
// offers all of them, with nothing to re-save (ADR-0009). It also answers which of them are
// still sold, and the words a Product with none left is refused in (ADR-0013).

/** What the offering rule reads: the flag, and the Colors chosen while it is off. */
export interface ProductColorChoice {
  all_colors: number;
  color_ids: readonly number[];
}

/** The Colors a Product offers, in the order the catalog lists them. */
export function offeredColors<C extends { id: number }>(
  product: ProductColorChoice,
  colors: readonly C[]
): C[] {
  if (product.all_colors === 1) return [...colors];
  const chosen = new Set(product.color_ids);
  return colors.filter((color) => chosen.has(color.id));
}

/**
 * The Colors a Product offers that it can still be sold in: the offer, less the ones withheld.
 * A Product offering Colors with none of them Available has nothing a Line could choose, so it
 * cannot be quoted at all — the server refuses it and the quote screen leaves it out of the
 * picker, both asking this one question (ADR-0013).
 */
export function quotableColors<C extends { id: number; is_available: number }>(
  product: ProductColorChoice,
  colors: readonly C[]
): C[] {
  return offeredColors(product, colors).filter((color) => color.is_available === 1);
}

/**
 * The one sentence a Product with offered Colors but none Available is refused with, wherever
 * it is met: a Line being issued, or one a Copied Quote brought back.
 */
export function noAvailableColorsReason(productName: string): string {
  return `Product "${productName}" offers no available colors, so it cannot be quoted right now.`;
}

/**
 * Whether a Product offers Colors but can be sold in none of them, so there is nothing a Line
 * — or a Component's Line — could choose (ADR-0013). A Product offering no Colors at all is
 * not this case: its Lines carry no Color and still sell.
 */
export function offersNoAvailableColors<C extends { id: number; is_available: number }>(
  product: ProductColorChoice,
  colors: readonly C[]
): boolean {
  return offeredColors(product, colors).length > 0 && quotableColors(product, colors).length === 0;
}

/** The Products table's Colors cell: `All colors`, `No colors`, `1 color`, `4 colors`. */
export function productColorsLabel(product: ProductColorChoice): string {
  if (product.all_colors === 1) return 'All colors';
  const count = product.color_ids.length;
  if (count === 0) return 'No colors';
  return count === 1 ? '1 color' : `${count} colors`;
}

/** The word a Color's own Status reads, on the Colors table and in the printed catalog alike. */
export function colorStatusLabel(isAvailable: boolean): 'Available' | 'Unavailable' {
  return isAvailable ? 'Available' : 'Unavailable';
}

/**
 * The Colors table's Usage cell, on screen and in the printed catalog alike: how many Products
 * offer the Color. One Product takes the singular, as a quantity does everywhere else a Unit
 * is spelled out.
 */
export function colorUsageLabel(productCount: number): string {
  return `Used by ${productCount} ${productCount === 1 ? 'product' : 'products'}`;
}
