import { canRetryProcessing, updateDocumentSchema, type DocumentDetail } from "@recall/shared";
import { useEffect, useRef, useState, type ReactNode, type SubmitEvent } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { ErrorAlert, InfoNote, SuccessAlert } from "../../components/ui/Alert";
import { Button } from "../../components/ui/Button";
import { TextArea } from "../../components/ui/TextArea";
import { TextField } from "../../components/ui/TextField";
import { ApiClientError } from "../../lib/api";
import { useFormErrors } from "../auth/useFormErrors";
import { MatchedPassage, originalFileUrl } from "../search/MatchedPassage";
import { useCollections, useDeleteDocument, useDocument, useUpdateDocument } from "./documentsApi";
import { CollectionPicker, parseTags, selectedCollections, TagsField } from "./formFields";
import { RetryProcessing } from "./RetryProcessing";
import {
  formatBytes,
  formatDate,
  indexedSummary,
  isInProgress,
  PROCESSING_NOTICE,
  StatusBadge,
  statusDetail,
  TYPE_LABELS,
} from "./status";

const linkClass = "text-sm font-medium text-accent underline-offset-2 hover:underline";

/** Back to the search results the user came from, or to the library. */
function BackLink() {
  const state = useLocation().state as { backTo?: unknown } | null;
  const backTo = state?.backTo;
  if (typeof backTo === "string" && backTo.startsWith("/search")) {
    return (
      <Link to={backTo} className={linkClass}>
        ← Back to search results
      </Link>
    );
  }
  if (typeof backTo === "string" && /^\/ask\/[a-f0-9]{24}$/i.test(backTo)) {
    return (
      <Link to={backTo} className={linkClass}>
        ← Back to conversation
      </Link>
    );
  }
  return (
    <Link to="/library" className={linkClass}>
      ← Back to library
    </Link>
  );
}

const CHUNK_ID = /^[a-f0-9]{24}$/i;

export function DocumentPage() {
  const { id = "" } = useParams();
  const document = useDocument(id);

  if (document.isPending) {
    return (
      <p role="status" className="text-sm text-ink-muted">
        Loading…
      </p>
    );
  }
  if (document.isError) {
    const missing = document.error instanceof ApiClientError && document.error.status === 404;
    return (
      <div className="flex flex-col items-start gap-4">
        <BackLink />
        {missing ? (
          <>
            <h1 className="text-2xl font-semibold text-ink">Item not found</h1>
            <p className="text-sm text-ink-muted">It may have been deleted.</p>
          </>
        ) : (
          <>
            <ErrorAlert>{document.error.message}</ErrorAlert>
            <Button variant="secondary" onClick={() => void document.refetch()}>
              Try again
            </Button>
          </>
        )}
      </div>
    );
  }
  // Remount the forms when another document is shown, so their defaults reset.
  return <DocumentView key={document.data.id} doc={document.data} />;
}

function DocumentView({ doc }: { doc: DocumentDetail }) {
  const [params] = useSearchParams();
  const chunk = params.get("chunk");
  const chunkId = chunk !== null && CHUNK_ID.test(chunk) ? chunk : undefined;
  const detail = statusDetail(doc);
  const indexed = indexedSummary(doc);
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <BackLink />
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="min-w-0 break-words text-2xl font-semibold text-ink">{doc.title}</h1>
          <StatusBadge status={doc.status} />
        </div>
        <p className="text-sm text-ink-muted">
          {TYPE_LABELS[doc.type]}
          {doc.sizeBytes != null ? ` · ${formatBytes(doc.sizeBytes)}` : ""} · Added{" "}
          {formatDate(doc.createdAt)} · Updated {formatDate(doc.updatedAt)}
        </p>
        {doc.sourceUrl ? (
          <a
            href={doc.sourceUrl}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="break-all text-sm text-accent underline-offset-2 hover:underline"
          >
            {doc.sourceUrl}
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : null}
        {doc.canonicalUrl && doc.canonicalUrl !== doc.sourceUrl ? (
          <p className="break-all text-sm text-ink-muted">Canonical link: {doc.canonicalUrl}</p>
        ) : null}
        {/* Announced as polling moves the item through its stages. */}
        <div aria-live="polite" className="flex flex-col items-start gap-2">
          {detail ? (
            <p className={`text-sm ${doc.status === "failed" ? "text-danger" : "text-ink-muted"}`}>
              {detail}
            </p>
          ) : null}
          {indexed ? <p className="text-sm text-ink-muted">Indexed: {indexed}</p> : null}
        </div>
        {canRetryProcessing(doc) ? <RetryProcessing id={doc.id} title={doc.title} /> : null}
        {doc.type === "pdf" ? (
          <a
            href={originalFileUrl(doc.id)}
            target="_blank"
            rel="noopener noreferrer"
            className={`${linkClass} inline-flex min-h-11 items-center`}
          >
            Open the original PDF<span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : null}
        {doc.status === "ready" ? (
          <Link
            to={`/ask?documentId=${doc.id}`}
            className={`${linkClass} inline-flex min-h-11 items-center`}
          >
            Ask a question about this item
          </Link>
        ) : null}
      </div>
      {isInProgress(doc) ? <InfoNote>{PROCESSING_NOTICE}</InfoNote> : null}
      {chunkId ? (
        <MatchedPassage documentId={doc.id} chunkId={chunkId} isPdf={doc.type === "pdf"} />
      ) : null}
      <DetailsForm doc={doc} />
      {doc.type === "note" ? <NoteTextForm doc={doc} /> : null}
      <DeleteSection doc={doc} />
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const headingId = `section-${title.toLowerCase().replace(/\W+/g, "-")}`;
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-6"
    >
      <h2 id={headingId} className="text-lg font-semibold text-ink">
        {title}
      </h2>
      {children}
    </section>
  );
}

function DetailsForm({ doc }: { doc: DocumentDetail }) {
  const update = useUpdateDocument(doc.id);
  const collections = useCollections();
  const [saved, setSaved] = useState(false);
  const { formRef, validate, handleServerError, errorFor, formError } =
    useFormErrors(updateDocumentSchema);

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    const form = new FormData(event.currentTarget);
    const description = form.get("description");
    const input = validate({
      title: form.get("title"),
      // An emptied description is cleared rather than stored as "".
      description:
        typeof description === "string" && description.trim() !== "" ? description : null,
      tags: parseTags(form.get("tags")),
      collectionIds: selectedCollections(form),
    });
    if (!input) return;
    update.mutate(input, {
      onSuccess: () => {
        setSaved(true);
      },
      onError: handleServerError,
    });
  }

  return (
    <Section title="Details">
      <form ref={formRef} noValidate onSubmit={onSubmit} className="flex flex-col gap-5">
        {formError ? <ErrorAlert>{formError} Your changes were not saved.</ErrorAlert> : null}
        {saved ? <SuccessAlert>Changes saved.</SuccessAlert> : null}
        <TextField
          label="Title"
          name="title"
          defaultValue={doc.title}
          required
          error={errorFor("title")}
        />
        <TextArea
          label="Description (optional)"
          name="description"
          defaultValue={doc.description ?? ""}
          className="[&_textarea]:min-h-24"
          error={errorFor("description")}
        />
        <TagsField error={errorFor("tags")} defaultValue={doc.tags.join(", ")} />
        <CollectionPicker
          collections={collections.data}
          selected={doc.collectionIds}
          error={errorFor("collectionIds")}
        />
        <div>
          <Button type="submit" isLoading={update.isPending} loadingText="Saving…">
            Save changes
          </Button>
        </div>
      </form>
    </Section>
  );
}

function NoteTextForm({ doc }: { doc: DocumentDetail }) {
  const update = useUpdateDocument(doc.id);
  const [saved, setSaved] = useState(false);
  const { formRef, validate, handleServerError, errorFor, formError } =
    useFormErrors(updateDocumentSchema);

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    const input = validate({ noteText: new FormData(event.currentTarget).get("noteText") });
    if (!input) return;
    update.mutate(input, {
      onSuccess: () => {
        setSaved(true);
      },
      onError: handleServerError,
    });
  }

  return (
    <Section title="Note text">
      <form ref={formRef} noValidate onSubmit={onSubmit} className="flex flex-col gap-5">
        {formError ? <ErrorAlert>{formError} Your changes were not saved.</ErrorAlert> : null}
        {saved ? <SuccessAlert>Note saved. It will be processed again.</SuccessAlert> : null}
        <TextArea
          label="Note text"
          name="noteText"
          defaultValue={doc.noteText ?? ""}
          required
          error={errorFor("noteText")}
          hint="Saving new text queues the note for processing again."
        />
        <div>
          <Button type="submit" isLoading={update.isPending} loadingText="Saving…">
            Save note text
          </Button>
        </div>
      </form>
    </Section>
  );
}

function DeleteSection({ doc }: { doc: DocumentDetail }) {
  const remove = useDeleteDocument(doc.id);
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const startRef = useRef<HTMLButtonElement>(null);
  const opened = useRef(false);

  // Move focus into the confirmation when it opens, and back when it closes.
  useEffect(() => {
    if (confirming) {
      opened.current = true;
      cancelRef.current?.focus();
    } else if (opened.current) {
      startRef.current?.focus();
    }
  }, [confirming]);

  return (
    <Section title="Delete">
      {!confirming ? (
        <div className="flex flex-col items-start gap-3">
          <p className="text-sm text-ink-muted">
            Deleting removes this item{doc.type === "pdf" ? " and its stored file" : ""} from your
            library.
          </p>
          <Button
            ref={startRef}
            variant="secondary"
            onClick={() => {
              setConfirming(true);
            }}
          >
            Delete item
          </Button>
        </div>
      ) : (
        <div
          role="group"
          aria-labelledby="confirm-delete"
          className="flex flex-col items-start gap-3"
        >
          <p id="confirm-delete" className="text-sm font-medium text-ink">
            Delete “{doc.title}”? This can’t be undone.
          </p>
          {remove.isError ? <ErrorAlert>{remove.error.message}</ErrorAlert> : null}
          <div className="flex flex-wrap gap-3">
            <Button
              variant="danger"
              isLoading={remove.isPending}
              loadingText="Deleting…"
              onClick={() => {
                remove.mutate(undefined, {
                  onSuccess: () =>
                    void navigate("/library", { replace: true, state: { deleted: doc.title } }),
                });
              }}
            >
              Yes, delete
            </Button>
            <Button
              ref={cancelRef}
              variant="secondary"
              disabled={remove.isPending}
              onClick={() => {
                setConfirming(false);
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
    </Section>
  );
}
