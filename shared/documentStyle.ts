/**
 * The visual language of every exported document, declared once and addressed by role.
 *
 * A PDF builder asks this module for the family it sets a label in, the size of a money
 * column, the weight of a hairline — never for a number. That is what keeps the four
 * documents from drifting back into 9.5 here and 8 there, and it is why the tokens here are
 * tested against the app's own stylesheet (`src/index.css`): the paper a customer takes home
 * is drawn by the same three families, and the brand colours on it are the ones the browser
 * declares.
 *
 * Sizes follow one rule: for each role, the smallest value already in use by any document.
 * The monospaced family sets about a tenth wider than the sans at the same point size, so
 * the numeric roles take the same size as body text shrunk by `MONO_COMPENSATION` — a
 * numeric column then occupies the width it occupies today instead of a tenth more.
 */

import { lightenHex } from './hex.ts';

/** Families ship with the project and are served to the browser and embedded by the PDF. */
export const documentFamilies = {
  /** Company name, headings. */
  display: 'Plus Jakarta Sans',
  /** Everything that is prose: names, labels, statuses. */
  sans: 'Inter',
  /** Anything a reader compares digit by digit: money, dates, quote numbers, codes. */
  mono: 'JetBrains Mono',
} as const;

/**
 * One cut per file, all six shipped together. Role names are what a builder passes to
 * `doc.font()`; the file behind each role is shared by the browser's `@font-face` rules and
 * the renderer's embedded fonts, so screen and paper cannot fall out of step.
 */
export const documentFonts = {
  body: 'Inter-Regular',
  bodyMedium: 'Inter-Medium',
  bodySemibold: 'Inter-SemiBold',
  bodyBold: 'Inter-Bold',
  displayBold: 'PlusJakartaSans-Bold',
  mono: 'JetBrainsMono-Medium',
} as const;

export type DocumentFontRole = keyof typeof documentFonts;

/** Directory holding the six cuts, relative to the project root. */
export const fontDirectory = 'public/assets/fonts';

export interface DocumentFontFace {
  /** `doc.font()` name. */
  role: DocumentFontRole;
  family: string;
  weight: 400 | 500 | 600 | 700;
  file: string;
}

export const documentFontFaces: readonly DocumentFontFace[] = [
  { role: 'body', family: documentFamilies.sans, weight: 400, file: 'Inter-Regular.ttf' },
  { role: 'bodyMedium', family: documentFamilies.sans, weight: 500, file: 'Inter-Medium.ttf' },
  { role: 'bodySemibold', family: documentFamilies.sans, weight: 600, file: 'Inter-SemiBold.ttf' },
  { role: 'bodyBold', family: documentFamilies.sans, weight: 700, file: 'Inter-Bold.ttf' },
  { role: 'displayBold', family: documentFamilies.display, weight: 700, file: 'PlusJakartaSans-Bold.ttf' },
  { role: 'mono', family: documentFamilies.mono, weight: 500, file: 'JetBrainsMono-Medium.ttf' },
];

/** JetBrains Mono sets ~10% wider than Inter at the same size; five percent buys it back. */
const MONO_COMPENSATION = 0.95;

const tableBodySize = 9;
const moneySize = Math.round(tableBodySize * MONO_COMPENSATION * 100) / 100;

/**
 * A Component's own figures — the quantity and the amount on its line — set half a point below
 * the table's money size, so the part reads as a line of its Product rather than as a row.
 */
const componentMoneySize = Math.round((moneySize - 0.5) * 100) / 100;

export const documentSizes = {
  companyName: 16,
  contact: 8,
  /** Uppercase, wider tracking: the document title, the subtitle, the signature labels. */
  eyebrow: 8.25,
  /** The header's one authoritative value: quote number, generated date. */
  identifier: 10.5,
  tableHeadLabel: 8.5,
  tableBody: tableBodySize,
  money: moneySize,
  /** A Component's quantity and Total Price, half a point under the table's money size. */
  componentLineMoney: componentMoneySize,
  pageFooter: 8,
  /**
   * The notes above the footer rule and under the table. This sentence measures about 640pt
   * at that size, so across the 532pt between the margins it sets as two lines — which is why
   * the footer note takes a block of its own above the rule rather than the single-line strip
   * the page number uses. Set a point above the eyebrow size the signature labels print in.
   */
  footerNote: 9.1,
  /** The quote metadata card's values. */
  metadataValue: 10.5,
  /** A quote Line's Product or Color name. */
  quoteLineName: 8.3,
  /**
   * The smaller lines under a name: material, size, per-lf price, colour add-on — and every
   * word of a Component's line, which is set one size below the Product it belongs to.
   */
  quoteLineDetail: 7.6,
  /** A Line's note. */
  quoteLineNote: 7.5,
  /** The totals bar's summary line: the item count and the footage added up. */
  totalSummary: 8.5,
  /**
   * The message under the quote's QR code, in small print wrapped to the code's own narrow
   * width. The size is measured, not picked: at 7pt the message breaks into four lines of very
   * different fills, and justifying them stretches a short line's word gaps to six times
   * natural; at 6.7pt "Scan with your phone" exactly fills the column, the message breaks into
   * three even lines, and no line's gaps stretch beyond three times natural. Enlarging past
   * 6.7pt overflows that first line and returns the four-line break.
   */
  qrCaption: 6.7,
} as const;

export const documentColours = {
  brandBlue: '#084091',
  brandGreen: '#2A6F3B',
  textDark: '#0F172A',
  textMuted: '#475569',
  white: '#FFFFFF',
  /** Row rules and column dividers. */
  hairline: '#E2E8F0',
  /** The dividers inside the filled table head. */
  tableHeadDivider: '#3863A8',
  /** Border of a colour swatch. */
  swatchEdge: '#CBD5E1',
  statusAvailable: '#2A6F3B',
  statusUnavailable: '#DC2626',
  /** Row text of an item that is withheld from sale. */
  unavailableInk: '#64748B',
  /** The signature block's two rules. */
  signatureRule: '#64748B',
  /**
   * The dark modules of the quote's QR code. Pure black rather than a brand ink: a scanner
   * reads the strongest contrast it can get, and the code is a machine mark, not a brand one.
   */
  qrInk: '#000000',
  /** The fill behind a cell's placeholder tile. */
  neutralFill: '#F7F7F7',
  /**
   * The field behind a Product's Components, and the one brand rule down its left edge. The
   * pair is what tells a reader the parts below belong to the Product above rather than
   * sitting in the table as Lines of their own — the same two marks the quote draws on screen.
   */
  componentTint: '#F5F8FD',
} as const;

/**
 * A status is a word in colour — no pill, no fill, no border, no icon — in every document
 * that prints one. A Preview carries the muted tone; the two stock states carry the colours
 * the table's figures do.
 */
export const documentStatusInk = {
  available: documentColours.statusAvailable,
  unavailable: documentColours.statusUnavailable,
  preview: documentColours.textMuted,
} as const;

/** Stroke widths, in points. Nothing on a document is rounded. */
export const documentRules = {
  hairline: 0.75,
  swatch: 0.5,
  /** The brand rule under the lockup. */
  brand: 1.5,
  /** The signature block's two rules. */
  signature: 0.7,
} as const;

/** Cell insets, in points. A table reserves twice this per column for its content. */
export const documentInsets = {
  cell: 6,
  /** The quote's tighter inset: its density depends on it. */
  cellDense: 4,
  /** Vertical breathing room around text centred in a row band. */
  cellText: 4,
} as const;

/**
 * The room a cell's own text keeps inside its column, both sides: the inset, reserved twice.
 * A column is fitted with it and its text drawn inside it, so the two always agree.
 */
export function cellPadX(): number {
  return documentInsets.cellDense * 2;
}

/** Extra letter spacing for the uppercase roles, in points. */
export const documentTracking = {
  eyebrow: 0.6,
  tableHeadLabel: 0.5,
} as const;

/** Page geometry. LETTER portrait, 40pt margins, on every document. */
export const documentPage = {
  width: 612,
  height: 792,
  margin: 40,
  footer: {
    /**
     * The hairline above the page number. Everything above it belongs to the content; the
     * page number sits beneath it, in the bottom margin.
     */
    ruleY: 762,
    /** Where `Page X of Y` sits. */
    labelY: 767,
    /**
     * Air between the note's last line and the rule it closes on: a note's own step, so it
     * stands clear of the rule rather than sitting on it. The quote's payment note takes the
     * same gap under the table's bar.
     */
    noteGap: 12,
    /**
     * Air between the note's first line and the last thing the document draws above it, so
     * the note reads as the footer's own and never as part of the table.
     */
    noteContentGap: 8,
  },
} as const;

/**
 * The air a note keeps between its own paragraphs, in points, on top of the line advance it
 * already sets: what separates a note's sentence from the line that signs it off — the quote's
 * thank-you under its deposit note. A signature block anchored above the footer note measures
 * its own air from here (the quote's, in `pdfQuote.ts`).
 */
export const documentNote = {
  paragraphGap: 18,
} as const;

/** Where a table row would cross the bottom margin and has to start a new page. */
export const tableBreakGuardY = documentPage.height - documentPage.margin;

/**
 * The lockup's geometry: the mark, the name and its two contact lines on the left, the
 * document's title and its one identifier on the right, and the brand rule that closes the
 * band. Offsets are from `top`.
 *
 * Both stacks share one upper edge: the mark's ink top, `logoOffset`. The left lockup's four
 * parts carry no offsets of their own — they are stacked on their ink inside the mark's
 * height, `logoOffset` to `logoOffset + logoHeight`, with one space between each, so the
 * block and the mark it stands beside are the same height. The right block begins on that
 * same edge — its title's caps level with the top of the logo — and its identifier is set
 * `identifierGap` beneath the title's ink.
 */
export const documentHeader = {
  top: 32,
  logoWidth: 54,
  logoHeight: 50,
  logoGap: 10,
  logoOffset: 2,
  /** Between the right block's title and the identifier under it. */
  identifierGap: 8,
  ruleOffset: 62,
  gapAfterRule: 14,
} as const;

/**
 * Where a page's content starts: the header band's rule plus the air it leaves beneath it.
 * The band is stamped on every page — the first and each continuation alike — so nothing a
 * document draws may begin above this line, and a table that breaks to a new page keeps its
 * head at the height the first page sets it at.
 */
export const documentContentTop =
  documentHeader.top + documentHeader.ruleOffset + documentHeader.gapAfterRule;

export const documentTable = {
  headHeight: 28,
  rowHeight: 28,
  swatch: { width: 24, height: 16, gap: 6 },
  /**
   * A Product's thumbnail in the Products catalog and in a quote Line: one drawn size, one
   * gap before the name, and one raster resolution, so the two documents cannot print the
   * same thumbnail at two qualities.
   */
  thumbnail: { width: 32, height: 32, gap: 8, rasterPx: 72 },
} as const;

/**
 * Where a page's table opens once the head is stamped on it: the line a continuation page's
 * first row stands on. The first page's table opens lower, under the metadata card; every page
 * after it opens here, and so does a block that continues on the next page. The head is what
 * `drawHead` draws and returns, so this is also the line a row is measured against.
 */
export const documentContinuationTop = documentContentTop + documentTable.headHeight;

/**
 * How much air a currency symbol keeps off the digits it marks, wherever an amount is set. One
 * value, so a column of figures and the totals beneath it share one grid: the symbol and then
 * the digits start on the same two x positions on every line of the column.
 */
export const documentMoney = {
  symbolGap: 2,
} as const;

/**
 * The block a Product's Components share, under its row: the same columns as the table, one
 * line per Component instead of a row of its own. Three lines come to 54pt where three rows
 * took 168 — the parts read as one piece of equipment with its own parts, which is what they
 * are on the paper the customer keeps.
 *
 * Every value here is the block's own. Nothing in it may be borrowed from the table's row
 * geometry: a Component line is deliberately shorter than the shortest row.
 */
export const documentComponentBlock = {
  /** One Component's line: its icon, its name and its spec all sit inside this height. */
  rowHeight: 15,
  /** Air above the first line and under the last, so the block closes as one piece. */
  padY: 4.5,
  /** The brand rule down the block's left edge, where the table's own frame would be. */
  accentWidth: 2,
  /**
   * The Component's thumbnail, drawn small beside its name: a sixth larger than the cut it
   * first printed at, so a part's picture holds its own beside the name that follows it.
   */
  iconSize: 12.075,
  /**
   * A Component's Color, where a Product prints its swatch: a small square of the colour on
   * the tile's own left edge, with the colour's name set beside it.
   */
  swatchSize: 6,
  /** Between the icon and the name, and between the name and the spec that follows it. */
  gap: 4,
  /**
   * The least room a spec is given before the name takes the line on its own: a spec cut to
   * less than this says nothing a reader could use, so the name is ellipsised instead.
   */
  specMinWidth: 30,
} as const;

/**
 * The block's height for the Components it prints: nothing when a Product carries none, so a
 * quote of bare Products keeps the rows it has always had.
 */
export function componentBlockHeight(lines: number): number {
  return lines === 0 ? 0 : documentComponentBlock.padY * 2 + lines * documentComponentBlock.rowHeight;
}

/**
 * The goods beneath a Service stand three levels deep, and their size is what says so: the
 * Service Line at 100%, a Product beneath it at 90%, a Component of that Product at 80%. No
 * level below the first has a column of its own, so a level's words, its figures, its Photo
 * tile and the air around them all take that level's step. The levels share one tile edge — a
 * good's Photo stands where the Service's own stands — and their text is centred on the axis
 * the Service's text is centred on, so the hierarchy is carried by the size step, the tint and
 * the rules parting the rows rather than by an indent — and, below the Product, by a band tint
 * `tintLighten` lighter, inks one `inkLightenStep` lighter, and a segment of the block's left
 * accent `accentLighten` lighter at each level, so a Component's row parts cleanly from the
 * Product row it belongs to inside the one field and down the block's edge.
 *
 * Nothing here is called a tier: a tier is what the glossary calls a Charge's band of work,
 * and these are levels of nesting.
 */
export const documentNestedLevels = {
  /** The scale each level prints at, the Service Line's own first. */
  scales: [1, 0.9, 0.8],
  /**
   * How much lighter toward white each level's band prints than the block's own tint, as the
   * fraction of the remaining way each colour channel moves: the Product — the first level
   * inside the block — keeps the block's own tint, and a Component's row prints 30% lighter
   * than the Product row it belongs to, so the two levels part cleanly inside the one field.
   */
  tintLighten: [0, 0, 0.3],
  /**
   * How much lighter toward white each level's segment of the block's left accent prints than
   * the brand blue, as the fraction of the remaining way each colour channel moves. The screen
   * sets the same rule with border opacity — the brand-blue border at a lighter opacity on a
   * Component's row than on a Product's — and lightening toward white by the complementary
   * fraction is the same blend on paper: the Product's segment at 65% lighter reads as the
   * brand blue at 35%, and the Component's at 80% lighter reads as the brand blue at 20%, so
   * the Component's segment parts lighter from the Product row it belongs to.
   */
  accentLighten: [0, 0.65, 0.8],
  /**
   * How much lighter each level below the Product prints its inks than the level above it, as
   * the fraction of the remaining way each colour channel moves toward white: a Component's
   * words read one step lighter than the Product row's above them. The Product keeps the
   * roles' own inks.
   */
  inkLightenStep: 0.15,
  /**
   * A nested row's Photo tile prints this much smaller than its level's scale alone sets — a
   * fifth smaller again — so a good's picture stays subordinate to the Service's own.
   */
  tileScale: 0.8,
  /** The height one line of a level takes, before its scale. */
  lineHeight: 12,
  /** Air above a level's first line and under its last, before its scale. */
  padY: 4.5,
  /**
   * The dash a separator prints with where a Product's Components begin beneath it inside the
   * block — the parts read as belonging to the Product above — against the solid hairline
   * every other parting of two goods carries.
   */
  levelDash: [2, 2],
  /** Between a name and the spec beside it, and between a colour square and its name. */
  gap: 4,
  /** The square a nested row prints its Color as, before its scale. */
  swatchSize: 6,
  /**
   * The least room a spec is given beside a name before the name takes the line on its own: a
   * spec cut to less than this says nothing a reader could use.
   */
  specMinWidth: 30,
} as const;

/** The deepest level a quote prints: the Service Line, a Product, and a Component of it. */
const DEEPEST_LEVEL = documentNestedLevels.scales.length - 1;

/**
 * The scale a level prints at. A level deeper than the block carries is drawn at its deepest
 * one rather than at a size nobody declared, so a document never invents a fourth level.
 */
export function nestedLevelScale(level: number): number {
  const clamped = Math.min(Math.max(Math.round(level), 0), DEEPEST_LEVEL);
  return documentNestedLevels.scales[clamped];
}

/** A size at a level: the Service Line's own size, stepped down by `nestedLevelScale`. */
export function nestedLevelSize(size: number, level: number): number {
  return Math.round(size * nestedLevelScale(level) * 100) / 100;
}

/**
 * How much lighter a level's band prints than the block's own tint, read from `tintLighten`:
 * nothing at the Service Line and at the Product itself, the declared fraction at each level
 * below it. Clamped like `nestedLevelScale`, so a document never invents a level nobody
 * declared.
 */
export function nestedLevelTintLighten(level: number): number {
  const clamped = Math.min(Math.max(Math.round(level), 0), DEEPEST_LEVEL);
  return documentNestedLevels.tintLighten[clamped];
}

/**
 * How much lighter a level's inks print than the Product's: nothing at the Service Line and
 * at the Product itself, the `inkLightenStep` for each level below it — a Component one step,
 * against the Product row it belongs to. Clamped like `nestedLevelScale`.
 */
export function nestedLevelInkLighten(level: number): number {
  const clamped = Math.min(Math.max(Math.round(level), 0), DEEPEST_LEVEL);
  return Math.max(0, clamped - 1) * documentNestedLevels.inkLightenStep;
}

/**
 * The tint a nested row's band wears inside the block: the block's own tint at the Product
 * level, lightened by `nestedLevelTintLighten` at each level below it — a Component's row
 * 30% lighter than the Product row above it, so the two part cleanly inside the one field.
 */
export function nestedLevelTint(level: number): string {
  return lightenHex(documentColours.componentTint, nestedLevelTintLighten(level));
}

/**
 * How much lighter a level's segment of the block's left accent prints than the brand blue,
 * read from `accentLighten`: the brand blue itself at the Service Line, the declared fraction
 * at each level inside the block — a Component's segment lighter than the Product row it
 * belongs to, the same relationship the screen's border opacities set. Clamped like
 * `nestedLevelScale`.
 */
export function nestedLevelAccentLighten(level: number): number {
  const clamped = Math.min(Math.max(Math.round(level), 0), DEEPEST_LEVEL);
  return documentNestedLevels.accentLighten[clamped];
}

/**
 * The colour a nested row's segment of the block's left accent prints in: the brand blue
 * lightened by `nestedLevelAccentLighten` at each level — a Component's segment a shade
 * lighter than the Product row's above it, so the two levels part cleanly down the block's
 * edge, the way the screen's border opacities part them.
 */
export function nestedLevelAccent(level: number): string {
  return lightenHex(documentColours.brandBlue, nestedLevelAccentLighten(level));
}

/**
 * The ink a nested row prints its words in: the role's own colour at the Product level,
 * lightened by `nestedLevelInkLighten` at each level below it, so every line of a Component's
 * row reads a shade lighter than the Product row's above it.
 */
export function nestedLevelInk(ink: string, level: number): string {
  return lightenHex(ink, nestedLevelInkLighten(level));
}

/** The height one row of a level takes for the lines it holds. */
export function nestedRowHeight(level: number, lines: number): number {
  return (
    documentNestedLevels.padY * 2 +
    Math.max(1, lines) * documentNestedLevels.lineHeight * nestedLevelScale(level)
  );
}

/**
 * The tallest a row can be on a fresh page: from the table's top — the header every page
 * carries is stamped above it — to the page-break guard. A row that would grow past this cannot
 * fit on any page, so its content is capped to it rather than drawn off the bottom of the page.
 *
 * `bottom` is where the page's content has to stop: the break guard, unless the document
 * keeps a block of its own above the footer rule — the quote's note — and hands it down.
 */
function maxRowHeight(bottom: number = tableBreakGuardY): number {
  return bottom - documentContinuationTop;
}

/** A row's height from what it holds: never below `minHeight`, never taller than a page. */
export function rowHeightFor(
  contentHeight: number,
  minHeight: number,
  bottom: number = tableBreakGuardY
): number {
  return Math.min(maxRowHeight(bottom), Math.max(minHeight, contentHeight));
}

/**
 * The totals bar that closes a document with a total: one neutral field across the table's
 * width — a summary line on its left in the muted tone, the total's label and amount on its
 * right in the brand green, with the Senior Discount's percentage and reduced amount beneath
 * the Grand Total when one was agreed. One component draws it for every document that has one.
 */
export const documentTotalsBar = {
  /** The bar's height with the single Grand Total line. */
  height: 30,
  /** With the Senior Discount line beneath the Grand Total. */
  seniorHeight: 46,
  /** Inset of the bar's text from its edges. */
  pad: 6,
  /** Between a label, its colon, the currency symbol and the digits. */
  gap: 3,
  /**
   * The two lines sit closer to each other than an equal split of the bar would put them:
   * the pair reads as one total. The bar keeps its height, so anything below it stays put;
   * the pair only tightens around its own centre.
   */
  lineStep: 0.8,
  /** The heavier brand-blue rule along the bar's top. */
  topRule: 1.2,
} as const;

/** `Page 2 of 5`, the only text in the page footer. */
export function pageFooterLabel(page: number, total: number): string {
  return `Page ${page} of ${total}`;
}

/** Width between the page margins. */
export function contentWidth(): number {
  return documentPage.width - documentPage.margin * 2;
}
