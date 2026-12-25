import type { Citation } from "@recall/shared";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { pageLabel } from "../search/Highlighted";

export const passageLink = (citation: Pick<Citation, "documentId" | "chunkId">) =>
  `/library/${citation.documentId}?chunk=${citation.chunkId}`;

/**
 * Renders an answer with its `[n]` markers as links to the cited passage. The text stays text
 * (React escapes it), so nothing the model wrote can run as markup. A marker without a matching
 * citation is shown as plain text, never as a link.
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
  const paragraphs = content.split(/\n{2,}/);
  return (
    <div className="flex flex-col gap-3">
      {paragraphs.map((paragraph, p) => {
        const parts: ReactNode[] = [];
        let cursor = 0;
        for (const match of paragraph.matchAll(/\[(\d+)\]/g)) {
          const citation = byIndex.get(Number(match[1]));
          if (!citation) continue;
          if (match.index > cursor) parts.push(paragraph.slice(cursor, match.index));
          const pages = pageLabel(citation.pageStart, citation.pageEnd);
          parts.push(
            <Link
              key={match.index}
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
        if (cursor < paragraph.length) parts.push(paragraph.slice(cursor));
        return (
          // Paragraphs never reorder, so their position is a stable key.
          <p key={p} className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">
            {parts}
          </p>
        );
      })}
    </div>
  );
}
