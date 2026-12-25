/**
 * Citation validation (D31, API_SPEC §6). The model's citation ids are never trusted: only ids
 * of sources that were in this answer's context survive, and each one is mapped back to the
 * chunk the server retrieved. Markers for anything else are removed from the text.
 */
import { CITATION_EXCERPT_MAX_LENGTH, type Citation } from "@recall/shared";
import type { ContextSource } from "./context";

/** `[S1]`, and the `[S1, S3]` form models sometimes write despite the instructions. */
const MARKER = /\s?\[\s*(S\d+(?:\s*[,;]\s*S\d+)*)\s*\]/g;

/** A snapshot of the passage, cut on a word boundary, so a citation reads well on its own. */
export function excerptOf(text: string, max = CITATION_EXCERPT_MAX_LENGTH): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export type ResolvedAnswer = {
  content: string;
  citations: Citation[];
  /** Distinct ids the model cited that weren't in its context. Logged as a count. */
  dropped: number;
};

/**
 * Renumbers valid sources 1..n in the order the answer first cites them, rewrites `[S2]` to
 * `[1]`, and drops markers for ids that weren't supplied. Ids listed in `citationIds` but never
 * marked in the text are still cited, after the marked ones.
 */
export function resolveCitations(
  answer: string,
  citationIds: readonly string[],
  sources: readonly ContextSource[],
): ResolvedAnswer {
  const byId = new Map(sources.map((s) => [s.id, s]));
  const order: string[] = [];
  const unknown = new Set<string>();
  const use = (id: string) => {
    if (!byId.has(id)) unknown.add(id);
    else if (!order.includes(id)) order.push(id);
  };
  for (const match of answer.matchAll(MARKER)) {
    for (const id of (match[1] ?? "").split(/\s*[,;]\s*/)) use(id);
  }
  for (const id of citationIds) use(id.trim());

  const number = new Map(order.map((id, i) => [id, i + 1]));
  const content = answer
    .replace(MARKER, (whole, ids: string) => {
      const kept = ids
        .split(/\s*[,;]\s*/)
        .map((id) => number.get(id))
        .filter((n): n is number => n !== undefined);
      if (kept.length === 0) return "";
      const lead = /^\s/.test(whole) ? whole.charAt(0) : "";
      return `${lead}${kept.map((n) => `[${String(n)}]`).join("")}`;
    })
    .trim();

  const citations = order.map((id, i): Citation => {
    const source = byId.get(id);
    if (!source) throw new Error("unreachable");
    return {
      index: i + 1,
      chunkId: source.chunkId,
      documentId: source.documentId,
      title: source.title,
      ...(source.pageStart !== undefined ? { pageStart: source.pageStart } : {}),
      ...(source.pageEnd !== undefined ? { pageEnd: source.pageEnd } : {}),
      excerpt: excerptOf(source.text),
    };
  });
  return { content, citations, dropped: unknown.size };
}
