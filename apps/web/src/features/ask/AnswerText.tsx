import { normalizeAnswerText, splitMath, type Citation } from "@recall/shared";
import katex from "katex";
import "katex/dist/katex.min.css";
import { useMemo, type ReactNode } from "react";
import { Link } from "react-router";
import { pageLabel } from "../search/Highlighted";

export const passageLink = (citation: Pick<Citation, "documentId" | "chunkId">) =>
  `/library/${citation.documentId}?chunk=${citation.chunkId}`;

/**
 * TeX to HTML with KaTeX. `trust: false` (the default, stated here on purpose) means commands
 * such as \href, \url and \htmlClass are refused, and KaTeX escapes all text it outputs, so the
 * model can't inject markup through maths. Invalid TeX is shown as its source, never thrown.
 */
function renderTex(tex: string, display: boolean): string {
  return katex.renderToString(tex, {
    displayMode: display,
    throwOnError: false,
    trust: false,
    strict: "ignore",
    output: "htmlAndMathml",
    maxSize: 20,
    maxExpand: 200,
  });
}

function TexMath({ tex, display }: { tex: string; display: boolean }) {
  const html = useMemo(() => renderTex(tex, display), [tex, display]);
  return (
    <span
      className={display ? "my-2 block overflow-x-auto overflow-y-hidden py-1" : "inline"}
      // Safe: KaTeX output with trust disabled (see renderTex).
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/** Plain text with its `[n]` markers turned into links to the cited passage. */
function withCitations(
  text: string,
  byIndex: ReadonlyMap<number, Citation>,
  backTo: string,
  keyPrefix: string,
): ReactNode[] {
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const match of text.matchAll(/\[(\d+)\]/g)) {
    const citation = byIndex.get(Number(match[1]));
    if (!citation) continue;
    if (match.index > cursor) parts.push(text.slice(cursor, match.index));
    const pages = pageLabel(citation.pageStart, citation.pageEnd);
    parts.push(
      <Link
        key={`${keyPrefix}-${String(match.index)}`}
        to={passageLink(citation)}
        state={{ backTo }}
        className="mx-0.5 inline-flex min-w-6 items-center justify-center rounded bg-canvas px-1 align-baseline text-xs font-semibold text-accent underline-offset-2 hover:underline"
      >
        <span aria-hidden="true">[{citation.index}]</span>
        <span className="sr-only">
          Source {citation.index}: {citation.title}
          {pages ? `, ${pages}` : ""}
        </span>
      </Link>,
    );
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

/**
 * Renders an answer: paragraphs, TeX maths (`$…$`, `$$…$$`, `\(…\)`, `\[…\]`) through KaTeX, and
 * `[n]` markers as links to the cited passage. Other text stays text (React escapes it), so
 * nothing the model wrote can run as markup. A marker without a matching citation stays plain
 * text. Answers are cleaned first, which also repairs ones saved before that clean-up existed.
 */
export function AnswerText({
  content,
  citations,
  backTo,
}: {
  content: string;
  citations: readonly Citation[];
  backTo: string;
}) {
  const byIndex = new Map(citations.map((c) => [c.index, c]));
  const paragraphs = normalizeAnswerText(content).split(/\n{2,}/);
  return (
    <div className="flex flex-col gap-3">
      {paragraphs.map((paragraph, p) => (
        // Paragraphs never reorder, so their position is a stable key.
        <p key={p} className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">
          {splitMath(paragraph).map((segment, s) =>
            segment.kind === "math" ? (
              <TexMath key={`m${String(s)}`} tex={segment.value} display={segment.display} />
            ) : (
              withCitations(segment.value, byIndex, backTo, `t${String(s)}`)
            ),
          )}
        </p>
      ))}
    </div>
  );
}
