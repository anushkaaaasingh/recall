import { useEffect, useRef } from "react";
import { ErrorAlert } from "../../components/ui/Alert";
import { Button } from "../../components/ui/Button";
import { ApiClientError } from "../../lib/api";
import { pageLabel } from "./Highlighted";
import { usePassage } from "./searchApi";

/**
 * The passage a search result pointed to, shown at the top of the item's page.
 * It is moved into view and focused once loaded, so keyboard and screen reader
 * users land on it too.
 */
export function MatchedPassage({ documentId, chunkId }: { documentId: string; chunkId: string }) {
  const passage = usePassage(documentId, chunkId);
  const ref = useRef<HTMLElement>(null);
  const loaded = passage.isSuccess;

  useEffect(() => {
    if (!loaded) return;
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView({ block: "start" });
  }, [loaded]);

  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-labelledby="matched-passage-heading"
      className="flex flex-col gap-3 rounded-xl border-2 border-accent bg-surface p-6 focus:outline-none focus-visible:outline-2 focus-visible:outline-focus"
    >
      <h2 id="matched-passage-heading" className="text-lg font-semibold text-ink">
        Matched passage
      </h2>
      {passage.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          Loading passage…
        </p>
      ) : passage.isError ? (
        passage.error instanceof ApiClientError && passage.error.status === 404 ? (
          <p className="text-sm text-ink-muted">
            This passage is no longer available. The item may have been edited or processed again
            since you searched. Search again to find the current text.
          </p>
        ) : (
          <div className="flex flex-col items-start gap-3">
            <ErrorAlert>{passage.error.message}</ErrorAlert>
            <Button variant="secondary" onClick={() => void passage.refetch()}>
              Try again
            </Button>
          </div>
        )
      ) : (
        <>
          <p className="text-xs text-ink-muted">
            {[
              pageLabel(passage.data.pageStart, passage.data.pageEnd),
              `Passage ${String(passage.data.chunkIndex + 1)}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <blockquote className="whitespace-pre-wrap break-words border-l-4 border-border pl-4 text-sm leading-relaxed text-ink">
            {passage.data.text}
          </blockquote>
        </>
      )}
    </section>
  );
}
