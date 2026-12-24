import {
  canRetryProcessing,
  DOCUMENT_STATUSES,
  DOCUMENT_TYPES,
  listDocumentsQuerySchema,
  type ListDocumentsQuery,
} from "@recall/shared";
import type { SubmitEvent } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import { ErrorAlert, InfoNote, SuccessAlert } from "../../components/ui/Alert";
import { Button, buttonClasses } from "../../components/ui/Button";
import { Select } from "../../components/ui/Select";
import { TextField } from "../../components/ui/TextField";
import { useCollections, useDocuments } from "./documentsApi";
import {
  formatBytes,
  formatDate,
  PROCESSING_NOTICE,
  StatusBadge,
  indexedSummary,
  isInProgress,
  statusDetail,
  TYPE_LABELS,
} from "./status";
import { RetryProcessing } from "./RetryProcessing";

const FILTER_KEYS = [
  "q",
  "type",
  "status",
  "tag",
  "collectionId",
  "sortBy",
  "sortOrder",
  "page",
] as const;
const PAGE_SIZE = 20;

const SORTS = {
  newest: { label: "Newest first", sortBy: "createdAt", sortOrder: "desc" },
  oldest: { label: "Oldest first", sortBy: "createdAt", sortOrder: "asc" },
  updated: { label: "Recently updated", sortBy: "updatedAt", sortOrder: "desc" },
  titleAsc: { label: "Title A–Z", sortBy: "title", sortOrder: "asc" },
  titleDesc: { label: "Title Z–A", sortBy: "title", sortOrder: "desc" },
} as const;
type SortKey = keyof typeof SORTS;

/**
 * Reads filters from the URL (so they survive refresh and can be shared) with
 * the same schema the API uses. Invalid values are dropped, not sent.
 */
export function readFilters(params: URLSearchParams): Partial<ListDocumentsQuery> {
  let raw = new Map<string, string>();
  for (const key of FILTER_KEYS) {
    const value = params.get(key);
    if (value !== null && value !== "") raw.set(key, value);
  }
  let result = listDocumentsQuerySchema.safeParse(Object.fromEntries(raw));
  if (!result.success) {
    const invalid = new Set(result.error.issues.map((issue) => String(issue.path[0])));
    raw = new Map([...raw].filter(([key]) => !invalid.has(key)));
    result = listDocumentsQuerySchema.safeParse(Object.fromEntries(raw));
    if (!result.success) return {};
  }
  const parsed = result.data;
  // Keep only what the URL asked for, so the API applies its own defaults.
  return Object.fromEntries(
    [...raw.keys()].map((key) => [key, parsed[key as keyof ListDocumentsQuery]]),
  );
}

function sortKeyOf(filters: Partial<ListDocumentsQuery>): SortKey {
  const sortBy = filters.sortBy ?? "createdAt";
  const sortOrder = filters.sortOrder ?? "desc";
  const match = (Object.keys(SORTS) as SortKey[]).find(
    (key) => SORTS[key].sortBy === sortBy && SORTS[key].sortOrder === sortOrder,
  );
  return match ?? "newest";
}

export function LibraryPage() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const flash = location.state as { saved?: string; deleted?: string } | null;
  const filters = readFilters(params);
  const documents = useDocuments({ ...filters, limit: PAGE_SIZE });
  const collections = useCollections();

  const hasFilters = FILTER_KEYS.some(
    (key) =>
      key !== "page" && key !== "sortBy" && key !== "sortOrder" && filters[key] !== undefined,
  );

  function update(changes: Record<string, string | undefined>) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value === undefined || value === "") next.delete(key);
      else next.set(key, value);
    }
    // Any filter change starts again from the first page.
    if (!("page" in changes)) next.delete("page");
    setParams(next);
  }

  function onSearch(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const q = form.get("q");
    const tag = form.get("tag");
    update({
      q: typeof q === "string" ? q.trim() : undefined,
      tag: typeof tag === "string" ? tag.trim() : undefined,
    });
  }

  const page = documents.data?.page ?? filters.page ?? 1;
  const total = documents.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const items = documents.data?.items ?? [];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold text-ink">Library</h1>
        <Link to="/library/add" className={buttonClasses()}>
          Add to library
        </Link>
      </div>

      {flash?.saved ? <SuccessAlert>Saved “{flash.saved}”.</SuccessAlert> : null}
      {flash?.deleted ? <SuccessAlert>Deleted “{flash.deleted}”.</SuccessAlert> : null}

      <section
        aria-label="Filters"
        className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-4"
      >
        <form
          role="search"
          onSubmit={onSearch}
          className="flex flex-col gap-4 sm:flex-row sm:items-end"
          key={`${filters.q ?? ""}|${filters.tag ?? ""}`}
        >
          <TextField
            label="Search titles and descriptions"
            name="q"
            type="search"
            defaultValue={filters.q ?? ""}
            className="flex-1"
          />
          <TextField label="Tag" name="tag" defaultValue={filters.tag ?? ""} className="sm:w-40" />
          <Button type="submit" variant="secondary">
            Search
          </Button>
        </form>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Select
            label="Type"
            value={filters.type ?? ""}
            onChange={(e) => {
              update({ type: e.target.value });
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
            label="Status"
            value={filters.status ?? ""}
            onChange={(e) => {
              update({ status: e.target.value });
            }}
          >
            <option value="">All statuses</option>
            {DOCUMENT_STATUSES.map((status) => (
              <option key={status} value={status}>
                {status.charAt(0).toUpperCase() + status.slice(1)}
              </option>
            ))}
          </Select>
          <Select
            label="Collection"
            value={filters.collectionId ?? ""}
            onChange={(e) => {
              update({ collectionId: e.target.value });
            }}
          >
            <option value="">All collections</option>
            {(collections.data ?? []).map((collection) => (
              <option key={collection.id} value={collection.id}>
                {collection.name}
              </option>
            ))}
          </Select>
          <Select
            label="Sort"
            value={sortKeyOf(filters)}
            onChange={(e) => {
              const sort = SORTS[e.target.value as SortKey];
              update({ sortBy: sort.sortBy, sortOrder: sort.sortOrder });
            }}
          >
            {(Object.keys(SORTS) as SortKey[]).map((key) => (
              <option key={key} value={key}>
                {SORTS[key].label}
              </option>
            ))}
          </Select>
        </div>
        {hasFilters ? (
          <div>
            <Button
              variant="secondary"
              onClick={() => {
                setParams(new URLSearchParams());
              }}
            >
              Clear filters
            </Button>
          </div>
        ) : null}
      </section>

      {documents.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          Loading your library…
        </p>
      ) : documents.isError ? (
        <div className="flex flex-col items-start gap-3">
          <ErrorAlert>{documents.error.message}</ErrorAlert>
          <Button variant="secondary" onClick={() => void documents.refetch()}>
            Try again
          </Button>
        </div>
      ) : items.length === 0 ? (
        hasFilters ? (
          <div className="rounded-xl border border-dashed border-border bg-surface p-8 text-center">
            <h2 className="text-lg font-semibold text-ink">Nothing matches these filters</h2>
            <p className="mt-2 text-sm text-ink-muted">
              Try different filters, or clear them to see everything.
            </p>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-border bg-surface p-8 text-center">
            <h2 className="text-lg font-semibold text-ink">Your library is empty</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-ink-muted">
              Add a PDF, a web page or a note to get started.
            </p>
            <Link to="/library/add" className={`${buttonClasses()} mt-4`}>
              Add your first item
            </Link>
          </div>
        )
      ) : (
        <>
          {items.some(isInProgress) ? <InfoNote>{PROCESSING_NOTICE}</InfoNote> : null}
          <p className="text-sm text-ink-muted" aria-live="polite">
            {total === 1 ? "1 item" : `${String(total)} items`}
          </p>
          <ul
            className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface"
            aria-busy={documents.isFetching || undefined}
          >
            {items.map((doc) => {
              const detail = statusDetail(doc);
              const indexed = indexedSummary(doc);
              return (
                <li key={doc.id} className="flex flex-col gap-1.5 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="min-w-0 break-words text-base font-semibold text-ink">
                      <Link
                        to={`/library/${doc.id}`}
                        className="underline-offset-2 hover:underline"
                      >
                        {doc.title}
                      </Link>
                    </h2>
                    <StatusBadge status={doc.status} />
                  </div>
                  <p className="text-sm text-ink-muted">
                    {TYPE_LABELS[doc.type]}
                    {doc.sizeBytes != null ? ` · ${formatBytes(doc.sizeBytes)}` : ""} · Added{" "}
                    {formatDate(doc.createdAt)}
                    {indexed ? ` · ${indexed}` : ""}
                    {doc.sourceUrl && doc.sourceUrl !== doc.title ? (
                      <span className="block truncate">{doc.sourceUrl}</span>
                    ) : null}
                  </p>
                  {detail ? (
                    <p
                      className={`text-sm ${doc.status === "failed" ? "text-danger" : "text-ink-muted"}`}
                    >
                      {detail}
                    </p>
                  ) : null}
                  {canRetryProcessing(doc) ? (
                    <RetryProcessing id={doc.id} title={doc.title} />
                  ) : null}
                  {doc.tags.length > 0 ? (
                    <ul aria-label="Tags" className="flex flex-wrap gap-1.5">
                      {doc.tags.map((tag) => (
                        <li
                          key={tag}
                          className="rounded bg-canvas px-2 py-0.5 text-xs text-ink-muted"
                        >
                          {tag}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {pageCount > 1 ? (
            <nav aria-label="Pagination" className="flex items-center justify-between gap-4">
              <Button
                variant="secondary"
                disabled={page <= 1}
                onClick={() => {
                  update({ page: String(page - 1) });
                }}
              >
                Previous
              </Button>
              <span className="text-sm text-ink-muted">
                Page {page} of {pageCount}
              </span>
              <Button
                variant="secondary"
                disabled={page >= pageCount}
                onClick={() => {
                  update({ page: String(page + 1) });
                }}
              >
                Next
              </Button>
            </nav>
          ) : null}
        </>
      )}
    </div>
  );
}
