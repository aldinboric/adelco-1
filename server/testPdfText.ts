// Reading a produced document back — test support, not a document module.
//
// A builder test asserts on the document it returns, not on how it was drawn, so it has to
// recover the words that reached the page. PDFKit draws embedded text as subset glyph ids
// inside `TJ` arrays, with a `ToUnicode` CMap per font mapping each id back to what it
// says. Walking pages, fonts and content streams therefore reads the printed text from the
// bytes alone, which is why a restyle cannot make these assertions pass or fail.

import zlib from 'zlib';

/** Page count read from the produced document, not from how it was drawn. */
export function pageCount(pdf: Buffer): number {
  return (pdf.toString('latin1').match(/\/Type \/Page[^s]/g) ?? []).length;
}

function objectBody(pdf: Buffer, id: number): string {
  const match = pdf
    .toString('latin1')
    .match(new RegExp(`\\b${id} 0 obj([\\s\\S]*?)endobj`));
  return match?.[1] ?? '';
}

function inflatedStream(pdf: Buffer, id: number): string | null {
  const raw = pdf.toString('latin1');
  const header = raw.match(new RegExp(`\\b${id} 0 obj`));
  const streamAt = raw.indexOf('stream', header?.index ?? -1);
  if (!header || streamAt < 0) return null;
  const start = streamAt + 'stream'.length + (raw[streamAt + 6] === '\r' ? 2 : 1);
  const end = raw.indexOf('endstream', start);
  try {
    return zlib.inflateSync(pdf.subarray(start, end)).toString('latin1');
  } catch {
    return null;
  }
}

/** A font's `ToUnicode` CMap: glyph id → the text it prints. */
function toUnicode(pdf: Buffer, fontObjectId: number): Map<number, string> {
  const body = objectBody(pdf, fontObjectId);
  const toUnicodeRef = body.match(/\/ToUnicode (\d+) 0 R/);
  const map = new Map<number, string>();
  if (!toUnicodeRef) return map;
  const cmap = inflatedStream(pdf, Number(toUnicodeRef[1]));
  if (!cmap) return map;

  const glyph = (hex: string): string => {
    // UTF-16BE code units, possibly a surrogate pair.
    const units: number[] = [];
    for (let i = 0; i + 3 < hex.length + 1 && hex.length >= 4; i += 4) {
      units.push(parseInt(hex.slice(i, i + 4), 16));
    }
    return String.fromCharCode(...units);
  };

  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      map.set(parseInt(pair[1], 16), glyph(pair[2]));
    }
  }
  for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const range of block[1].matchAll(
      /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]*)\])/g
    )) {
      const lo = parseInt(range[1], 16);
      const hi = parseInt(range[2], 16);
      if (range[4] !== undefined) {
        const codes = [...range[4].matchAll(/<([0-9a-fA-F]+)>/g)];
        for (let g = lo; g <= hi && g - lo < codes.length; g++) {
          map.set(g, glyph(codes[g - lo][1]));
        }
      } else if (range[3] !== undefined) {
        const base = parseInt(range[3], 16);
        for (let g = lo; g <= hi; g++) map.set(g, String.fromCharCode(base + (g - lo)));
      }
    }
  }
  return map;
}

/** An embedded font: the family it declares, and what each of its glyph ids prints. */
interface EmbeddedFont {
  /** `Inter-Regular`, `JetBrainsMono-Medium`, … — the subset tag stripped off. */
  family: string;
  glyphs: Map<number, string>;
}

function embeddedFont(pdf: Buffer, fontObjectId: number): EmbeddedFont {
  const base = objectBody(pdf, fontObjectId).match(/\/BaseFont \/([^\s/>]+)/)?.[1] ?? '';
  return { family: base.replace(/^[A-Z]{6}\+/, ''), glyphs: toUnicode(pdf, fontObjectId) };
}

/** A page's drawing instructions and its resource dictionary, in page order. */
function pageContents(pdf: Buffer): Array<{ content: string; resources: string }> {
  const raw = pdf.toString('latin1');
  const pages: Array<{ content: string; resources: string }> = [];

  for (const page of raw.matchAll(/\d+ 0 obj\s*<<[^]*?\/Type \/Page\b[^]*?>>/g)) {
    const body = page[0];
    const contentsRef = body.match(/\/Contents (\d+) 0 R/);
    const content = contentsRef ? inflatedStream(pdf, Number(contentsRef[1])) : null;
    if (!content) continue;
    const resourcesRef = body.match(/\/Resources (\d+) 0 R/);
    pages.push({
      content,
      resources: resourcesRef ? objectBody(pdf, Number(resourcesRef[1])) : body,
    });
  }
  return pages;
}

/** One run of printed text: what it says, the family and size that drew it, where it sits. */
export interface TextRun {
  text: string;
  family: string;
  size: number;
  /** The run's left edge, in points from the page's left edge. */
  x: number;
  /**
   * The stream's own vertical position for the run, in points from the page's **bottom**
   * edge: text is drawn through a flip matrix, so a larger value is nearer the top.
   */
  y: number;
  /** The fill the run was inked in, as `#RRGGBB`. */
  ink: string;
}

/** A colour operator's operands: `r g b rg`, or an `scn` in the device colour space. */
function hexInk(operands: string): string {
  const channel = (value: string) =>
    Math.round(Number(value) * 255)
      .toString(16)
      .padStart(2, '0');
  const [red, green, blue] = operands.trim().split(/\s+/);
  return `#${channel(red)}${channel(green)}${channel(blue)}`.toUpperCase();
}

/** Every run of text the document drew, page by page, read back through its own CMaps. */
export function textRuns(pdf: Buffer): TextRun[][] {
  const pages: TextRun[][] = [];

  for (const { content, resources } of pageContents(pdf)) {
    // The page's fonts by name, each resolved to the family and glyph map it carries.
    const fontDict = resources.match(/\/Font <<([\s\S]*?)>>/)?.[1] ?? '';
    const fonts = new Map<string, EmbeddedFont>();
    for (const font of fontDict.matchAll(/\/(F\d+) (\d+) 0 R/g)) {
      fonts.set(font[1], embeddedFont(pdf, Number(font[2])));
    }

    const runs: TextRun[] = [];
    let font: EmbeddedFont | undefined;
    let size = 0;
    let x = 0;
    let y = 0;
    // A stream sets its fill before each block it draws, so a block's ink is the fill in force
    // when its `BT` opens.
    let fill = '';
    let ink = '';
    // The glyph array stops at its own `]`: a dash pattern (`[2 2] 0 d`) opens a bracket too,
    // and a pattern that ran on to a later `] TJ` would swallow the text block in between.
    for (const op of content.matchAll(
      /(?<fill>[\d.]+ [\d.]+ [\d.]+ (?:rg|scn))|(?<tm>1 0 0 1 [\d.-]+ [\d.-]+ Tm)|\/(?<font>F\d+) (?<size>[\d.]+) Tf|\[(?<glyphs>[^\]]*?)\]\s*TJ|(?<bt>\bBT\b)/g
    )) {
      const groups = op.groups ?? {};
      if (groups.fill !== undefined) {
        fill = hexInk(groups.fill);
      } else if (groups.bt !== undefined) {
        ink = fill;
      } else if (groups.tm !== undefined) {
        // `1 0 0 1 x y Tm`: the flip matrix, so the operands hold the run's x and y.
        const operands = groups.tm.split(' ');
        x = Number(operands[4]);
        y = Number(operands[5]);
      } else if (groups.font !== undefined) {
        font = fonts.get(groups.font);
        size = Number(groups.size);
      } else if (groups.glyphs !== undefined && font) {
        let text = '';
        for (const hex of groups.glyphs.matchAll(/<([0-9a-fA-F\s]+)>/g)) {
          const ids = hex[1].replace(/\s/g, '');
          for (let i = 0; i + 4 <= ids.length; i += 4) {
            text += font.glyphs.get(parseInt(ids.slice(i, i + 4), 16)) ?? '';
          }
        }
        if (text) runs.push({ text, family: font.family, size, x, y, ink });
      }
    }
    pages.push(runs);
  }
  return pages;
}

/** Every word the document drew, page by page, in the order it was drawn. */
export function printedText(pdf: Buffer): string[] {
  return textRuns(pdf).map((runs) => runs.map((run) => run.text).join(''));
}

/**
 * The colour of every filled rectangle a page drew, in the order it drew them, as `#RRGGBB` —
 * the fields under the text, read from the bytes rather than from how they were drawn.
 */
export function rectFills(pdf: Buffer): string[][] {
  const pages: string[][] = [];

  for (const { content } of pageContents(pdf)) {
    const fills: string[] = [];
    let fill = '';
    for (const op of content.matchAll(
      /(?<fill>[\d.]+ [\d.]+ [\d.]+ (?:rg|scn))|(?<rect>[\d.-]+ [\d.-]+ [\d.-]+ [\d.-]+ re)|(?<paint>\bf\b)/g
    )) {
      const groups = op.groups ?? {};
      if (groups.fill !== undefined) {
        fill = hexInk(groups.fill);
      } else if (groups.paint !== undefined && fill) {
        fills.push(fill);
      }
    }
    pages.push(fills);
  }
  return pages;
}

/**
 * The shears a page draws its text through, in page order: the `c` operand of the `cm` matrices
 * that lean a block of words. A document that sets a line in italic without shipping an italic
 * cut leans it this way, so a test can say the lean reached the paper rather than trust the
 * option that asked for it.
 */
export function textShears(pdf: Buffer): number[][] {
  return pageContents(pdf).map(({ content }) =>
    [...content.matchAll(/[-\d.]+ [-\d.]+ (?<shear>[-\d.]+) [-\d.]+ [-\d.]+ [-\d.]+ cm/g)]
      .map((op) => Number(op.groups?.shear))
      .filter((shear) => shear !== 0)
  );
}

/**
 * Every path a page stroked, as its points in order, in points from the page's top-left corner.
 * A path with three or more points is one stroked outline — the corners where its segments meet
 * are joined, so the sides and the rule that closes them meet in a right angle; a path of two
 * points is a lone line, stroked butt-ended.
 */
export function strokePaths(pdf: Buffer): Array<Array<Array<[number, number]>>> {
  const pages: Array<Array<Array<[number, number]>>> = [];

  for (const { content } of pageContents(pdf)) {
    const stroked: Array<Array<[number, number]>> = [];
    let path: Array<[number, number]> = [];
    // Text blocks carry coordinates of their own (`Tm`), and glyph arrays carry hex: neither is
    // a path, so both are dropped before the operators are read.
    for (const line of content.split('\n')) {
      if (/TJ|Tf|Tm|BT|ET/.test(line)) continue;
      const parts = line.trim().split(/\s+/);
      const op = parts[parts.length - 1];
      const nums = parts.slice(0, -1).map(Number);
      if (op === 'm' && nums.length === 2) {
        path = [[nums[0], nums[1]]];
      } else if (op === 'l' && nums.length === 2) {
        path.push([nums[0], nums[1]]);
      } else if (op === 're' && nums.length === 4) {
        const [x, y, w, h] = nums;
        path = [
          [x, y],
          [x + w, y],
          [x + w, y + h],
          [x, y + h],
          [x, y],
        ];
      } else if (op === 'S') {
        if (path.length > 1) stroked.push(path);
        path = [];
      } else if (op === 'f' || op === 'n') {
        path = [];
      }
    }
    pages.push(stroked);
  }
  return pages;
}

/** One horizontal rule a page stroked: its ends, and the dash pattern in force when it was drawn. */
export interface HorizontalRule {
  /** The rule's y, in points from the page's top edge. */
  y: number;
  /** The rule's two ends, in points from the page's left edge. */
  x0: number;
  x1: number;
  /** The dash pattern active when the rule was stroked, or null for a solid rule. */
  dash: number[] | null;
}

/**
 * Every two-point horizontal path a page stroked, each with the dash pattern in force when it
 * was stroked — the rules a nested block parts its rows with, read back from the bytes rather
 * than from how they were drawn. Vertical dividers and multi-point frames are not rules here.
 */
export function horizontalRules(pdf: Buffer): HorizontalRule[][] {
  const pages: HorizontalRule[][] = [];

  for (const { content } of pageContents(pdf)) {
    const rules: HorizontalRule[] = [];
    let dash: number[] | null = null;
    // A dash set inside `q … Q` is undone by the `Q`, so the pattern in force is a stack.
    const dashStack: Array<number[] | null> = [];
    let path: Array<[number, number]> = [];
    for (const line of content.split('\n')) {
      if (/TJ|Tf|Tm|BT|ET/.test(line)) continue;
      const trimmed = line.trim();
      if (trimmed === 'q') {
        dashStack.push(dash);
        continue;
      }
      if (trimmed === 'Q') {
        dash = dashStack.pop() ?? null;
        continue;
      }
      const dashSet = line.match(/^\[([\d.\s]*)\]\s+[\d.]+\s+d$/);
      if (dashSet) {
        const pattern = dashSet[1].trim();
        dash = pattern ? pattern.split(/\s+/).map(Number) : null;
        continue;
      }
      const parts = trimmed.split(/\s+/);
      const op = parts[parts.length - 1];
      const nums = parts.slice(0, -1).map(Number);
      if (op === 'm' && nums.length === 2) {
        path = [[nums[0], nums[1]]];
      } else if (op === 'l' && nums.length === 2) {
        path.push([nums[0], nums[1]]);
      } else if (op === 'S') {
        if (path.length === 2 && path[0][1] === path[1][1]) {
          rules.push({ y: path[0][1], x0: path[0][0], x1: path[1][0], dash });
        }
        path = [];
      } else if (op === 'f' || op === 'n' || op === 're' || op === 'B' || op === 'b') {
        path = [];
      }
    }
    pages.push(rules);
  }
  return pages;
}

/**
 * One rectangle a page painted: its bounds, in the same points-from-the-top-left corner the
 * paths above are read in, and whether it was stroked as well as filled.
 */
interface PaintedRect {
  x: number;
  y: number;
  w: number;
  h: number;
  /** True for a path painted with `S`, `B` and their variants: the rect carries an outline. */
  stroked: boolean;
}

/**
 * Every rectangle a page painted — filled, stroked or both — in the order it painted them. A
 * tile is often one `re` painted twice (its field, then its edge), and a swatch is one `re`
 * filled and stroked in a single operation; both are read here, so a test can follow a
 * column of them down the page.
 */
export function paintedRects(pdf: Buffer): PaintedRect[][] {
  const pages: PaintedRect[][] = [];

  for (const { content } of pageContents(pdf)) {
    const rects: PaintedRect[] = [];
    let last: Omit<PaintedRect, 'stroked'> | null = null;
    for (const line of content.split('\n')) {
      if (/TJ|Tf|Tm|BT|ET/.test(line)) continue;
      const parts = line.trim().split(/\s+/);
      const op = parts[parts.length - 1];
      const nums = parts.slice(0, -1).map(Number);
      if (op === 're' && nums.length === 4) {
        last = { x: nums[0], y: nums[1], w: nums[2], h: nums[3] };
      } else if (/^(f|F|f\*|B|B\*|b|b\*|S|s)$/.test(op)) {
        if (last) rects.push({ ...last, stroked: /^(B|B\*|b|b\*|S|s)$/.test(op) });
        last = null;
      } else if (op === 'm' || op === 'l' || op === 'n') {
        // Another shape took over the path: the rect that preceded it was never painted.
        last = null;
      }
    }
    pages.push(rects);
  }
  return pages;
}

/**
 * Every run of printed text whose glyphs reach below `y` points above the page's bottom edge
 * — the page footer aside, which is deliberately set inside the bottom margin. `run.y` is the
 * baseline, so the descent below it is allowed at a generous fifth of the size. A table that
 * runs past the margin, or a note that overflows its band, shows up here.
 */
export function runsBelow(pdf: Buffer, y: number): TextRun[] {
  return textRuns(pdf)
    .flat()
    .filter((run) => run.y - run.size * 0.2 < y && !/^Page \d+ of \d+$/.test(run.text));
}
