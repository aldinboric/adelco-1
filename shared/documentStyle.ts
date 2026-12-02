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

export const documentSizes = {
  companyName: 16,
  contact: 8,
  /** Uppercase, wider tracking: the document title, the subtitle, the signature labels. */
  eyebrow: 8.25,
  /** The header's one authoritative value: quote number, generated date. */
  identifier: 10.5,
  tableHeadLabel: 8.5,
  tableBody: tableBodySize,
  money: Math.round(tableBodySize * MONO_COMPENSATION * 100) / 100,
  pageFooter: 8,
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
  /** The fill behind a cell's placeholder tile. */
  neutralFill: '#F7F7F7',
} as const;

/** Stroke widths, in points. Nothing on a document is rounded. */
export const documentRules = {
  hairline: 0.75,
  swatch: 0.5,
  /** The brand rule under the lockup. */
  brand: 1.5,
} as const;

/** Cell insets, in points. A table reserves twice this per column for its content. */
export const documentInsets = {
  cell: 6,
  /** Vertical breathing room around text centred in a row band. */
  cellText: 4,
} as const;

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
    /** The hairline above the page number, clear of where a table row can end. */
    ruleY: 762,
    /** Where `Page X of Y` sits. */
    labelY: 767,
  },
} as const;

/** Where a table row would cross the bottom margin and has to start a new page. */
export const tableBreakGuardY = documentPage.height - documentPage.margin;

/**
 * The lockup's geometry: the mark, the name and its two contact lines on the left, the
 * document's title and its one identifier on the right, and the brand rule that closes the
 * band. Offsets are from `top`.
 */
export const documentHeader = {
  top: 32,
  logoWidth: 54,
  logoHeight: 50,
  logoGap: 10,
  logoOffset: 2,
  subtitleOffset: 19,
  firstContactOffset: 32,
  secondContactOffset: 43,
  titleOffset: 4,
  identifierOffset: 16,
  ruleOffset: 62,
  gapAfterRule: 14,
} as const;

export const documentTable = {
  headHeight: 28,
  rowHeight: 28,
  swatch: { width: 24, height: 16, gap: 6 },
  /** A Product's thumbnail in the Products catalog: drawn size and gap before the name. */
  thumbnail: { width: 32, height: 32, gap: 8 },
} as const;

/** `Page 2 of 5`, the only text in the page footer. */
export function pageFooterLabel(page: number, total: number): string {
  return `Page ${page} of ${total}`;
}

/** Width between the page margins. */
export function contentWidth(): number {
  return documentPage.width - documentPage.margin * 2;
}
