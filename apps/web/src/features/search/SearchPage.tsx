import {
  DOCUMENT_TYPES,
  SEARCH_QUERY_MAX_LENGTH,
  type SearchMode,
  type SearchResponse,
  type SearchResult,
} from "@recall/shared";
import { useId, type SubmitEvent } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import { ErrorAlert, InfoNote } from "../../components/ui/Alert";
import { Button } from "../../components/ui/Button";
import { Select } from "../../components/ui/Select";
import { TextField } from "../../components/ui/TextField";
import { ApiClientError } from "../../lib/api";
import { useCollections } from "../library/documentsApi";
import { TYPE_LABELS } from "../library/status";
import { Highlighted, pageLabel } from "./Highlighted";
import { readSearchParams, toSearchRequest, useSearch } from "./searchApi";

const MODE_OPTIONS: { mode: SearchMode; label: string; hint: string }[] = [
  { mode: "hybrid", label: "Hybrid", hint: "Keywords and meaning combined" },
  { mode: "keyword", label: "Keyword", hint: "Exact words, ranked with BM25" },
  { mode: "semantic", label: "Meaning", hint: "Similar ideas, even in other words" },
];

export function SearchPage() {
  const [urlParams, setUrlParams] = useSearchParams();
  const location = useLocation();
  const params = readSearchParams(urlParams);
  const request = toSearchRequest(params);
  const search = useSearch(request);
  const collections = useCollections();
  const modeGroup = useId();

  function update(changes: Record<string, string | undefined>) {
    const next = new URLSearchParams(urlParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value === undefined || value === "" || (key === "mode" && value === "hybrid")) {
        next.delete(key);
      } else next.set(key, value);
    }
    setUrlParams(next);
  }

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (key: string) => {
      const value = form.get(key);
      return typeof value === "string" ? value.trim() : undefined;
    };
    update({ q: text("q"), tag: text("tag")?.toLowerCase() });
  }

  const backTo = `${location.pathname}${location.search}`;

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold text-ink">Search</h1>

      <section
        aria-label="Search options"
        className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-4"
      >
        <form
          role="search"
          onSubmit={onSubmit}
          className="flex flex-col gap-4 sm:flex-row sm:items-end"
          key={`${params.q ?? ""}|${params.tag ?? ""}`}
        >
          <TextField
            label="Search your library"
            name="q"
            type="search"
            maxLength={SEARCH_QUERY_MAX_LENGTH}
            defaultValue={params.q ?? ""}
            className="flex-1"
            autoFocus={!params.q}
          />
          <TextField label="Tag" name="tag" defaultValue={params.tag ?? ""} className="sm:w-40" />
          <Button type="submit">Search</Button>
        </form>

        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-sm font-medium text-ink">Search by</legend>
            <div className="flex flex-wrap gap-2">
              {MODE_OPTIONS.map((option) => (
                <label
                  key={option.mode}
                  title={option.hint}
                  className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-border px-3 text-sm text-ink has-[:checked]:border-accent has-[:checked]:bg-canvas has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-focus"
                >
                  <input
                    type="radio"
                    name={modeGroup}
                    value={option.mode}
                    checked={params.mode === option.mode}
                    onChange={() => {
                      update({ mode: option.mode });
                    }}
                    className="accent-accent"
                  />
                  {option.label}
                </label>
              ))}
            </div>
            <p className="text-xs text-ink-muted">
              {MODE_OPTIONS.find((option) => option.mode === params.mode)?.hint}
            </p>
          </fieldset>
          <div className="flex flex-col gap-4 sm:flex-row">
            <Select
              label="Type"
              value={params.type ?? ""}
              onChange={(event) => {
                update({ type: event.target.value });
              }}
            >
              <option value="">All types</option>
              {DOCUMENT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {TYPE_LABELS[type]}
                </option>
              ))}
            </Select>
            <Select
              label="Collection"
              value={params.collectionId ?? ""}
              disabled={!collections.data}
              onChange={(event) => {
                update({ collectionId: event.target.value });
              }}
            >
              <option value="">All collections</option>
              {collections.data?.map((collection) => (
                <option key={collection.id} value={collection.id}>
                  {collection.name}
                </option>
              ))}
            </Select>
          </div>
        </div>
      </section>

      <section aria-label="Results" aria-busy={search.isFetching} className="flex flex-col gap-4">
        {!request ? (
          <InfoNote>
            Search the text of everything you&apos;ve saved. Only items marked Ready can be
            searched.
          </InfoNote>
        ) : search.isPending ? (
          <p role="status" className="text-sm text-ink-muted">
            Searching…
          </p>
        ) : search.isError ? (
          <SearchError
            error={search.error}
            mode={params.mode}
            onRetry={() => void search.refetch()}
            onUseKeyword={() => {
              update({ mode: "keyword" });
            }}
          />
        ) : (
          <Results data={search.data} backTo={backTo} stale={search.isPlaceholderData} />
        )}
      </section>
    </div>
  );
}

function SearchError({
  error,
  mode,
  onRetry,
  onUseKeyword,
}: {
  error: Error;
  mode: SearchMode;
  onRetry: () => void;
  onUseKeyword: () => void;
}) {
  const status = error instanceof ApiClientError ? error.status : 0;
  return (
    <div className="flex flex-col items-start gap-3">
      <ErrorAlert>{error.message}</ErrorAlert>
      {status === 503 && mode === "semantic" ? (
        <Button variant="secondary" onClick={onUseKeyword}>
          Search by keyword instead
        </Button>
      ) : status === 400 ? null : (
        <Button variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

function Results({
  data,
  backTo,
  stale,
}: {
  data: SearchResponse;
  backTo: string;
  stale: boolean;
}) {
  const { results, meta } = data;
  return (
    <>
      {meta.degraded.includes("semantic") ? (
        <InfoNote>
          Showing keyword matches only. {meta.degradedReason ?? "Meaning search isn't available."}
        </InfoNote>
      ) : null}
      {meta.candidatesCapped ? (
        <InfoNote>
          Your search matched a very large number of passages, so only part of them were ranked. Add
          more words or a filter to narrow it down.
        </InfoNote>
      ) : null}
      <p role="status" className="text-sm text-ink-muted">
        {results.length === 0
          ? "No passages matched."
          : `${String(results.length)} ${results.length === 1 ? "passage" : "passages"}`}
        {` · ${String(Math.round(meta.timingsMs.total))} ms`}
      </p>
      {results.length === 0 ? (
        <InfoNote>
          Try different words, another search mode, or fewer filters. Items that are still
          processing or failed aren&apos;t searchable.
        </InfoNote>
      ) : (
        <ol className={`flex flex-col gap-3 ${stale ? "opacity-60" : ""}`}>
          {results.map((result) => (
            <li key={result.chunkId}>
              <ResultCard result={result} backTo={backTo} />
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

function ResultCard({ result, backTo }: { result: SearchResult; backTo: string }) {
  const pages = pageLabel(result.pageStart, result.pageEnd);
  const matched = [
    result.ranks.keyword !== undefined ? `keyword #${String(result.ranks.keyword)}` : undefined,
    result.ranks.semantic !== undefined ? `meaning #${String(result.ranks.semantic)}` : undefined,
  ].filter((part) => part !== undefined);
  return (
    <article className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-4">
      <h2 className="text-base font-semibold">
        <Link
          to={`/library/${result.documentId}?chunk=${result.chunkId}`}
          state={{ backTo }}
          className="break-words text-accent underline-offset-2 hover:underline"
        >
          {result.title}
        </Link>
      </h2>
      <p className="text-xs text-ink-muted">
        {TYPE_LABELS[result.type]}
        {pages ? ` · ${pages}` : ""}
        {matched.length > 0 ? ` · Matched by ${matched.join(", ")}` : ""}
      </p>
      <p className="break-words text-sm text-ink">
        {result.snippet.truncatedStart ? "… " : ""}
        <Highlighted text={result.snippet.text} ranges={result.snippet.highlights} />
        {result.snippet.truncatedEnd ? " …" : ""}
      </p>
    </article>
  );
}
