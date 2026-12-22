import { DOCUMENT_STATUSES, type DocumentStatus } from "@recall/shared";
import { Link } from "react-router";
import { ErrorAlert } from "../../components/ui/Alert";
import { Button, buttonClasses } from "../../components/ui/Button";
import { useCurrentUser } from "../auth/authApi";
import { useDocumentCount, useDocuments } from "../library/documentsApi";
import { formatDate, StatusBadge, TYPE_LABELS } from "../library/status";

const STATUS_LABELS: Record<DocumentStatus, string> = {
  queued: "Queued",
  processing: "Processing",
  ready: "Ready",
  failed: "Failed",
};

function StatusCount({ status }: { status: DocumentStatus }) {
  const count = useDocumentCount(status);
  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      <dt className="text-sm text-ink-muted">{STATUS_LABELS[status]}</dt>
      <dd className="mt-1 text-2xl font-semibold text-ink">
        {count.isPending ? (
          <span className="text-base font-normal text-ink-muted">Loading…</span>
        ) : count.isError ? (
          <span className="text-base font-normal text-danger">Unavailable</span>
        ) : (
          count.data
        )}
      </dd>
    </div>
  );
}

export function DashboardPage() {
  const { data: user } = useCurrentUser();
  const recent = useDocuments({ limit: 5 });

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold text-ink">
          {user ? `Welcome, ${user.name}` : "Welcome"}
        </h1>
        <div className="flex flex-wrap gap-2">
          <Link to="/library/add?type=pdf" className={buttonClasses()}>
            Upload a PDF
          </Link>
          <Link to="/library/add?type=url" className={buttonClasses("secondary")}>
            Save a web page
          </Link>
          <Link to="/library/add?type=note" className={buttonClasses("secondary")}>
            Write a note
          </Link>
        </div>
      </div>

      <section aria-labelledby="counts-title">
        <h2 id="counts-title" className="mb-3 text-lg font-semibold text-ink">
          Your library
        </h2>
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {DOCUMENT_STATUSES.map((status) => (
            <StatusCount key={status} status={status} />
          ))}
        </dl>
      </section>

      <section aria-labelledby="recent-title" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-4">
          <h2 id="recent-title" className="text-lg font-semibold text-ink">
            Recently added
          </h2>
          <Link
            to="/library"
            className="text-sm font-medium text-accent underline-offset-2 hover:underline"
          >
            View library
          </Link>
        </div>
        {recent.isPending ? (
          <p role="status" className="text-sm text-ink-muted">
            Loading…
          </p>
        ) : recent.isError ? (
          <div className="flex flex-col items-start gap-3">
            <ErrorAlert>{recent.error.message}</ErrorAlert>
            <Button variant="secondary" onClick={() => void recent.refetch()}>
              Try again
            </Button>
          </div>
        ) : recent.data.items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-surface p-8 text-center">
            <p className="text-base font-semibold text-ink">Your library is empty</p>
            <p className="mx-auto mt-2 max-w-md text-sm text-ink-muted">
              Upload a PDF, save a web page or write a note to get started.
            </p>
          </div>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
            {recent.data.items.map((doc) => (
              <li key={doc.id} className="flex flex-wrap items-center justify-between gap-2 p-4">
                <div className="min-w-0">
                  <Link
                    to={`/library/${doc.id}`}
                    className="break-words font-medium text-ink underline-offset-2 hover:underline"
                  >
                    {doc.title}
                  </Link>
                  <p className="text-sm text-ink-muted">
                    {TYPE_LABELS[doc.type]} · {formatDate(doc.createdAt)}
                  </p>
                </div>
                <StatusBadge status={doc.status} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
