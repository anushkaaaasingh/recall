import { pageAt } from "./clean";

export interface ChunkOptions {
  /** Preferred chunk length in characters. */
  targetChars: number;
  /** Characters repeated from the end of one chunk at the start of the next. */
  overlapChars: number;
  /** Hard upper limit on chunk length in characters. */
  maxChars: number;
}

/** D20 defaults: ~400 tokens per chunk, ~50 tokens of overlap. Revisited in Week 6 evaluation. */
export const DEFAULT_CHUNK_OPTIONS: Readonly<ChunkOptions> = Object.freeze({
  targetChars: 1600,
  overlapChars: 200,
  maxChars: 2400,
});

export interface TextChunk {
  index: number;
  text: string;
  /** Offset of the first character in the source text. */
  startOffset: number;
  /** Offset just past the last character, so text === source.slice(startOffset, endOffset). */
  endOffset: number;
  /** 1-based pages, only when page data was given (PDFs). */
  pageStart?: number;
  pageEnd?: number;
}

export interface ChunkInput {
  /** Cleaned text (see cleanText / joinPages). */
  text: string;
  pageStarts?: readonly number[];
}

export function validateChunkOptions(options: ChunkOptions): void {
  const { targetChars, overlapChars, maxChars } = options;
  for (const [name, value] of Object.entries(options)) {
    if (!Number.isInteger(value) || value < 0) {
      throw new RangeError(`${name} must be a non-negative integer`);
    }
  }
  if (targetChars < 100) throw new RangeError("targetChars must be at least 100");
  if (maxChars < targetChars) throw new RangeError("maxChars must be at least targetChars");
  if (overlapChars * 2 > targetChars) {
    throw new RangeError("overlapChars must be at most half of targetChars");
  }
}

// Boundaries from strongest to weakest. Each regex matches the separator after which a
// chunk may end; the chunk ends where the separator starts (trailing space is trimmed).
const BOUNDARIES: readonly RegExp[] = [
  /\n\n/g, // paragraph
  /\n/g, // line
  /(?<=[.!?…。！？]["'”’)\]]?) /g, // sentence end followed by a space
  /(?<=[;:,]) /g, // clause
  / /g, // word
];

const isSpace = (ch: string | undefined) => ch === " " || ch === "\n";

/**
 * Finds where a chunk starting at `start` should end. Searches the window between 60% of the
 * target and the maximum for the strongest boundary type present, taking the one closest to the
 * target. Falls back to a hard cut at the target (only for text with no spaces at all).
 */
function findEnd(text: string, start: number, options: ChunkOptions): number {
  const lo = start + Math.floor(options.targetChars * 0.6);
  const hi = Math.min(start + options.maxChars, text.length);
  const target = start + options.targetChars;
  const window = text.slice(lo, hi);

  for (const boundary of BOUNDARIES) {
    let best: number | undefined;
    for (const match of window.matchAll(boundary)) {
      const at = lo + match.index;
      if (best === undefined || Math.abs(at - target) < Math.abs(best - target)) best = at;
    }
    if (best !== undefined) return best;
  }
  return Math.min(target, text.length);
}

/** Moves `offset` forward to the start of the next word, unless it already starts one. */
function toWordStart(text: string, offset: number, limit: number): number {
  if (offset === 0 || isSpace(text[offset - 1])) {
    while (offset < limit && isSpace(text[offset])) offset++;
    return offset;
  }
  let i = offset;
  while (i < limit && !isSpace(text[i])) i++;
  while (i < limit && isSpace(text[i])) i++;
  // A single "word" longer than the overlap: keep the cut mid-word rather than lose the overlap.
  return i >= limit ? offset : i;
}

/**
 * Splits cleaned text into overlapping chunks. Deterministic, and every chunk's text is exactly
 * source.slice(startOffset, endOffset), so offsets can always be mapped back to the source.
 */
export function chunkText(
  input: ChunkInput,
  options: ChunkOptions = DEFAULT_CHUNK_OPTIONS,
): TextChunk[] {
  validateChunkOptions(options);
  const { text, pageStarts } = input;
  const chunks: TextChunk[] = [];
  let start = 0;

  while (start < text.length) {
    while (start < text.length && isSpace(text[start])) start++;
    if (start >= text.length) break;

    let end = text.length - start <= options.maxChars ? text.length : findEnd(text, start, options);
    while (end > start && isSpace(text[end - 1])) end--;

    const chunk: TextChunk = {
      index: chunks.length,
      text: text.slice(start, end),
      startOffset: start,
      endOffset: end,
    };
    if (pageStarts && pageStarts.length > 0) {
      const pageStart = pageAt(pageStarts, start);
      const pageEnd = pageAt(pageStarts, end - 1);
      if (pageStart !== undefined && pageEnd !== undefined) {
        chunk.pageStart = pageStart;
        chunk.pageEnd = pageEnd;
      }
    }
    chunks.push(chunk);

    if (end >= text.length) break;
    // Next chunk repeats roughly the last `overlapChars` characters, starting on a word.
    const next =
      options.overlapChars === 0 ? end : toWordStart(text, end - options.overlapChars, end);
    start = next > start ? next : end;
  }
  return chunks;
}
