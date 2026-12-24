/**
 * Tokeniser for BM25 keyword search (D21). Used for both chunks and queries, so the two
 * always agree.
 *
 * - NFKC + lower case; apostrophes inside words are dropped ("don't" -> "dont").
 * - Tokens are runs of Unicode letters, marks and digits; everything else separates.
 * - A short English stop-word list is removed, as are single Latin letters.
 * - No stemming yet ("search" and "searching" differ). Revisit in Week 6 evaluation.
 *
 * Known limitation: scripts written without spaces (Chinese, Japanese, Thai) become one token
 * per run of text, so keyword search on them is weak. Semantic search still covers them.
 */

export const MAX_TOKEN_LENGTH = 64;

// Deliberately short: common function words only, so quoted phrases like "to be or not to be"
// lose little that hybrid (semantic) search would not recover.
const STOP_WORDS: ReadonlySet<string> = new Set(
  (
    "a an and are as at be but by for from has have if in into is it its of on or " +
    "that the their then there these this to was were will with"
  ).split(" "),
);

const TOKEN = /[\p{L}\p{M}\p{N}]+/gu;
const INNER_APOSTROPHE = /(?<=[\p{L}\p{N}])['’](?=[\p{L}\p{N}])/gu;
const SINGLE_LATIN = /^[a-z]$/;

/**
 * Words as they appear in the original text, with apostrophes kept inside them, so callers can
 * map tokens back to positions (search snippets). Each match normalises with `normalizeWord`.
 */
export const WORD_PATTERN = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu;

/** The token one original word becomes, or null if `tokenize` would drop it. */
export function normalizeWord(word: string): string | null {
  const token = word.normalize("NFKC").toLowerCase().replace(INNER_APOSTROPHE, "");
  if (token.length > MAX_TOKEN_LENGTH) return null;
  if (STOP_WORDS.has(token) || SINGLE_LATIN.test(token)) return null;
  return token;
}

export function tokenize(text: string): string[] {
  const prepared = text.normalize("NFKC").toLowerCase().replace(INNER_APOSTROPHE, "");
  const tokens: string[] = [];
  for (const [token] of prepared.matchAll(TOKEN)) {
    if (token.length > MAX_TOKEN_LENGTH) continue; // hashes, base64 and similar noise
    if (STOP_WORDS.has(token) || SINGLE_LATIN.test(token)) continue;
    tokens.push(token);
  }
  return tokens;
}

export interface TermFrequencies {
  /** Distinct terms with their counts, sorted by term so the output is deterministic. */
  terms: { t: string; f: number }[];
  /** Number of tokens: the document length used by BM25. */
  length: number;
}

export function termFrequencies(tokens: readonly string[]): TermFrequencies {
  const counts = new Map<string, number>();
  for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
  const terms = [...counts]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([t, f]) => ({ t, f }));
  return { terms, length: tokens.length };
}
