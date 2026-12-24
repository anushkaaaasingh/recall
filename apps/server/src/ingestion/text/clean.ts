/**
 * Text cleaning for extracted content (PDF pages, web pages, notes).
 *
 * Output guarantees:
 * - Unicode NFKC (folds ligatures such as "ﬁ" and full-width forms that PDFs often contain).
 * - Only "\n" line endings. Paragraphs are separated by exactly one blank line ("\n\n").
 * - No control characters, zero-width characters or soft hyphens.
 * - Every other whitespace character becomes a plain space; runs of spaces collapse to one.
 * - No leading or trailing whitespace on any line, or on the whole text.
 *
 * Single line breaks are kept, because they carry structure in notes (lists) and are
 * weak but useful chunk boundaries. Words hyphenated across a PDF line break are left
 * as they are: joining them would also join real compounds such as "well-\nknown".
 */

// Zero-width space/joiners, word joiner, BOM, soft hyphen.
const INVISIBLE = /[\u200B-\u200D\u2060\uFEFF\u00AD]/g;
// C0/C1 controls except tab (\t) and line feed (\n), plus DEL.
// eslint-disable-next-line no-control-regex -- matching control characters is the point.
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
// Any whitespace other than "\n" (tabs, NBSP, en/em spaces, ideographic space, ...).
const SPACE_LIKE = /[^\S\n]+/g;

export function cleanText(input: string): string {
  const normalised = input
    .normalize("NFKC")
    .replace(/\r\n?|[\u2028\u2029\u0085]/g, "\n")
    .replace(INVISIBLE, "")
    .replace(CONTROL, "")
    .replace(SPACE_LIKE, " ");

  return normalised
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface JoinedPages {
  /** The cleaned text of all pages, separated by a blank line. */
  text: string;
  /**
   * pageStarts[i] is the offset in `text` where page i + 1 begins. Pages with no text
   * still get an entry (equal to where the next text would start), so the array length
   * is always the page count.
   */
  pageStarts: number[];
}

/** Cleans each page and joins them, recording where every page starts. */
export function joinPages(pages: readonly string[]): JoinedPages {
  let text = "";
  const pageStarts: number[] = [];
  for (const page of pages) {
    const cleaned = cleanText(page);
    if (cleaned.length === 0) {
      pageStarts.push(text.length === 0 ? 0 : text.length + 2);
      continue;
    }
    if (text.length > 0) text += "\n\n";
    pageStarts.push(text.length);
    text += cleaned;
  }
  return { text, pageStarts };
}

/**
 * The 1-based page that contains `offset`, or undefined without page data.
 * With duplicate starts (empty pages), the last page starting at or before the offset wins,
 * which is the page that actually holds the text.
 */
export function pageAt(pageStarts: readonly number[], offset: number): number | undefined {
  if (pageStarts.length === 0) return undefined;
  let lo = 0;
  let hi = pageStarts.length - 1;
  let found = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((pageStarts[mid] ?? Infinity) <= offset) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found + 1;
}
