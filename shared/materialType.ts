// The one place that answers which Material Type a Product leaves no choice over — shared by
// the quote's Product picker and the Components window, so a seller is never asked to pick
// the only option on offer.

/** The name of the Product's only Material Type, or '' when it has none or several. */
export function soleMaterialTypeName(materialTypes: readonly { name: string }[]): string {
  return materialTypes.length === 1 ? materialTypes[0].name : '';
}
