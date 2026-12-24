/**
 * Search result snippets (D28). Returns plain text plus highlight ranges, never HTML: the web
 * app renders the `<mark>` elements itself, so nothing from a document is ever parsed as markup.
 *
 * Words are matched with the same normalisation as indexing (`normalizeWord`), so exactly the
 * words BM25 counted are highlighted: case and apostrophes are ignored, accents are not.
 * Offsets are UTF-16 code-unit indices into `snippet.text` (the units JavaScript's `slice`
 * uses), and a cut never splits a surrogate pair.
 */
import { normalizeWord, WORD_PATTERN } from "../ingestion/text";

export interface Snippet {
  text: string;
  /** [start, end) ranges in `text` to highlight, sorted and non-overlapping. */
  highlights: [number, number][];
  /** True when text was cut before or after the snippet, so the UI can show an ellipsis. */
  truncatedStart: boolean;
  truncatedEnd: boolean;
}

export const DEFAULT_SNIPPET_CHARS = 240;
/** Context kept before the first highlighted word when the window doesn't start the chunk. */
const LEAD_CHARS = 40;

interface Match {
  start: number;
  end: number;
  term: string;
}

export function buildSnippet(
  text: string,
  matchedTerms: readonly string[],
  maxChars: number = DEFAULT_SNIPPET_CHARS,
): Snippet {
  if (!Number.isInteger(maxChars) || maxChars < 20) throw new RangeError("maxChars must be ≥ 20");
  const wanted = new Set(matchedTerms);
  const matches: Match[] = [];
  if (wanted.size > 0) {
    for (const m of text.matchAll(WORD_PATTERN)) {
      const term = normalizeWord(m[0]);
      if (term !== null && wanted.has(term)) {
        matches.push({ start: m.index, end: m.index + m[0].length, term });
      }
    }
  }

  let start = 0;
  if (text.length > maxChars && matches.length > 0) {
    const anchor = bestWindowStart(matches, maxChars - LEAD_CHARS);
    start = anchor === 0 ? 0 : snapStartToWord(text, Math.max(0, anchor - LEAD_CHARS));
  }
  let end = Math.min(text.length, start + maxChars);
  if (end < text.length) end = snapEndToWord(text, start, end);
  // Never cut a surrogate pair in half.
  if (end < text.length && isLowSurrogate(text.charCodeAt(end))) end -= 1;

  const raw = text.slice(start, end);
  const leading = raw.length - raw.trimStart().length;
  const snippetText = raw.trim();
  const offset = start + leading;
  const highlights: [number, number][] = [];
  for (const m of matches) {
    if (m.start >= offset && m.end <= offset + snippetText.length) {
      highlights.push([m.start - offset, m.end - offset]);
    }
  }
  return {
    text: snippetText,
    highlights,
    truncatedStart: offset > 0 && text.slice(0, offset).trim() !== "",
    truncatedEnd: end < text.length && text.slice(end).trim() !== "",
  };
}

/**
 * The start of the window of `width` characters that covers the most distinct query terms
 * (then the most matches, then the earliest). Two pointers over the matches: O(m).
 */
function bestWindowStart(matches: readonly Match[], width: number): number {
  let best = { start: 0, distinct: -1, total: -1 };
  const counts = new Map<string, number>();
  let right = 0;
  for (let left = 0; left < matches.length; left += 1) {
    const first = matches[left];
    if (!first) break;
    if (right === left) {
      // A single match wider than the window still forms a window of one.
      counts.set(first.term, (counts.get(first.term) ?? 0) + 1);
      right += 1;
    }
    while (right < matches.length) {
      const next = matches[right];
      if (!next || next.end - first.start > width) break;
      counts.set(next.term, (counts.get(next.term) ?? 0) + 1);
      right += 1;
    }
    const distinct = counts.size;
    const total = right - left;
    if (distinct > best.distinct || (distinct === best.distinct && total > best.total)) {
      best = { start: first.start, distinct, total };
    }
    const c = counts.get(first.term) ?? 0;
    if (c <= 1) counts.delete(first.term);
    else counts.set(first.term, c - 1);
  }
  return best.start;
}

/** Moves a start position forward to the beginning of a word, so no word is cut. */
function snapStartToWord(text: string, position: number): number {
  if (position === 0) return 0;
  const space = text.slice(position).search(/\s/);
  return space === -1 ? position : position + space + 1;
}

/** Moves an end position back to the last whitespace, unless that would lose most of the window. */
function snapEndToWord(text: string, start: number, end: number): number {
  const window = text.slice(start, end);
  const lastSpace = window.search(/\s\S*$/);
  return lastSpace > window.length / 2 ? start + lastSpace : end;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}
