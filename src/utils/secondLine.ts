// Where a row's second line begins: the line is as tall as the Product's 36px thumbnail, so
// every chosen value on the row shares one line. The Product and Color cells lead with a
// thumbnail or a swatch and keep the one gap to the name beside it (`gap-2.5`, the same in
// both); the Size cell leads with nothing, so its value starts under its picker's own text.
//
// Both of the quote's tables write it, so the second line of a row reads the same whichever
// kind of quote the seller is building.

/** The class the second line of a quote row carries. */
export const SECOND_LINE = 'flex min-h-9 items-center pt-0.5';
