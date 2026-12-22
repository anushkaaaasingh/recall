import {
  createNoteSchema,
  createUrlDocumentSchema,
  DEFAULT_MAX_UPLOAD_MB,
  uploadPdfFieldsSchema,
} from "@recall/shared";
import { useRef, useState, type SubmitEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ErrorAlert } from "../../components/ui/Alert";
import { Button, buttonClasses } from "../../components/ui/Button";
import { TextArea } from "../../components/ui/TextArea";
import { TextField } from "../../components/ui/TextField";
import { ApiClientError } from "../../lib/api";
import { useFormErrors } from "../auth/useFormErrors";
import { useCollections, useCreateNote, useSaveUrl, useUploadPdf } from "./documentsApi";
import { CollectionPicker, parseTags, selectedCollections, TagsField } from "./formFields";
import { formatBytes } from "./status";

const KINDS = {
  pdf: "PDF",
  url: "Web page",
  note: "Note",
} as const;
type Kind = keyof typeof KINDS;

const isKind = (value: string | null): value is Kind => value !== null && value in KINDS;

const optionalText = (value: FormDataEntryValue | null) =>
  typeof value === "string" && value.trim() !== "" ? value : undefined;

function useAfterSave() {
  const navigate = useNavigate();
  return (title: string) => void navigate("/library", { state: { saved: title } });
}

export function AddPage() {
  const [params, setParams] = useSearchParams();
  const kind: Kind = isKind(params.get("type")) ? (params.get("type") as Kind) : "pdf";

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <div>
        <Link
          to="/library"
          className="text-sm font-medium text-accent underline-offset-2 hover:underline"
        >
          ← Back to library
        </Link>
        <h1 className="mt-2 text-2xl font-semibold text-ink">Add to library</h1>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium text-ink">What do you want to add?</legend>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(KINDS) as Kind[]).map((key) => (
            <label
              key={key}
              className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-4 text-sm font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-focus ${
                kind === key
                  ? "border-accent bg-accent/10 text-accent"
                  : "border-border bg-surface text-ink"
              }`}
            >
              <input
                type="radio"
                name="kind"
                value={key}
                checked={kind === key}
                onChange={() => {
                  setParams({ type: key }, { replace: true });
                }}
                className="sr-only"
              />
              {KINDS[key]}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="rounded-xl border border-border bg-surface p-6">
        {kind === "pdf" ? <PdfForm /> : kind === "url" ? <UrlForm /> : <NoteForm />}
      </div>
    </div>
  );
}

function NoteForm() {
  const create = useCreateNote();
  const collections = useCollections();
  const afterSave = useAfterSave();
  const { formRef, validate, handleServerError, errorFor, formError } =
    useFormErrors(createNoteSchema);

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = validate({
      title: form.get("title"),
      text: form.get("text"),
      tags: parseTags(form.get("tags")),
      collectionIds: selectedCollections(form),
    });
    if (!input) return;
    create.mutate(input, {
      onSuccess: ({ document }) => {
        afterSave(document.title);
      },
      onError: handleServerError,
    });
  }

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={onSubmit}
      className="flex flex-col gap-5"
      aria-label="Write a note"
    >
      {formError ? <ErrorAlert>{formError}</ErrorAlert> : null}
      <TextField label="Title" name="title" required error={errorFor("title")} />
      <TextArea label="Note text" name="text" required error={errorFor("text")} />
      <TagsField error={errorFor("tags")} />
      <CollectionPicker collections={collections.data} error={errorFor("collectionIds")} />
      <Button type="submit" isLoading={create.isPending} loadingText="Saving…">
        Save note
      </Button>
    </form>
  );
}

function UrlForm() {
  const save = useSaveUrl();
  const [existingId, setExistingId] = useState<string | null>(null);
  const collections = useCollections();
  const afterSave = useAfterSave();
  const { formRef, validate, handleServerError, errorFor, formError } =
    useFormErrors(createUrlDocumentSchema);

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setExistingId(null);
    const form = new FormData(event.currentTarget);
    const input = validate({
      url: form.get("url"),
      title: optionalText(form.get("title")),
      tags: parseTags(form.get("tags")),
      collectionIds: selectedCollections(form),
    });
    if (!input) return;
    save.mutate(input, {
      onSuccess: ({ document }) => {
        afterSave(document.title);
      },
      onError: (err) => {
        if (err instanceof ApiClientError && err.code === "CONFLICT") {
          setExistingId(err.details?.existingDocumentId ?? null);
        }
        handleServerError(err);
      },
    });
  }

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={onSubmit}
      className="flex flex-col gap-5"
      aria-label="Save a web page"
    >
      {formError ? (
        <ErrorAlert>
          {formError}{" "}
          {existingId ? (
            <Link
              to={`/library/${existingId}`}
              className="font-semibold underline underline-offset-2"
            >
              Open the saved copy
            </Link>
          ) : null}
        </ErrorAlert>
      ) : null}
      <TextField
        label="Web address"
        name="url"
        type="url"
        inputMode="url"
        placeholder="https://"
        required
        error={errorFor("url")}
        hint="The page is saved now and read when processing becomes available."
      />
      <TextField label="Title (optional)" name="title" error={errorFor("title")} />
      <TagsField error={errorFor("tags")} />
      <CollectionPicker collections={collections.data} error={errorFor("collectionIds")} />
      <Button type="submit" isLoading={save.isPending} loadingText="Saving…">
        Save web page
      </Button>
    </form>
  );
}

const MAX_BYTES = DEFAULT_MAX_UPLOAD_MB * 1024 * 1024;

/** Friendly early check only; the server re-checks size and reads the file's first bytes. */
export function precheckPdf(file: File | null): string | null {
  // With nothing chosen, browsers submit an empty File with no name.
  if (!file || file.name === "") return "Choose a PDF file to upload.";
  if (!/\.pdf$/i.test(file.name)) return "Only PDF files can be uploaded.";
  if (file.size === 0) return "This file is empty.";
  if (file.size > MAX_BYTES) return `PDFs can be at most ${String(DEFAULT_MAX_UPLOAD_MB)} MB.`;
  return null;
}

function PdfForm() {
  const upload = useUploadPdf();
  const collections = useCollections();
  const afterSave = useAfterSave();
  const [progress, setProgress] = useState<number | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const { formRef, validate, handleServerError, errorFor, formError } =
    useFormErrors(uploadPdfFieldsSchema);

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = fileInput.current?.files?.[0] ?? null;
    const problem = precheckPdf(file);
    const fields = validate({
      title: optionalText(form.get("title")),
      tags: parseTags(form.get("tags")),
      collectionIds: selectedCollections(form),
    });
    setFileError(problem);
    if (problem) {
      fileInput.current?.focus();
      return;
    }
    if (!fields || !file) return;
    setProgress(0);
    upload.mutate(
      { ...fields, file, onProgress: setProgress },
      {
        onSuccess: ({ document }) => {
          afterSave(document.title);
        },
        onError: (err) => {
          setProgress(null);
          if (
            err instanceof ApiClientError &&
            (err.code === "FILE_TOO_LARGE" || err.code === "UNSUPPORTED_FILE_TYPE")
          ) {
            setFileError(err.message);
            return;
          }
          handleServerError(err);
        },
      },
    );
  }

  const fileHintId = "pdf-file-hint";
  const fileErrorId = "pdf-file-error";

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={onSubmit}
      className="flex flex-col gap-5"
      aria-label="Upload a PDF"
    >
      {formError ? <ErrorAlert>{formError}</ErrorAlert> : null}
      <div className="flex flex-col gap-1.5">
        <label htmlFor="pdf-file" className="text-sm font-medium text-ink">
          PDF file
        </label>
        <input
          id="pdf-file"
          ref={fileInput}
          name="file"
          type="file"
          accept="application/pdf,.pdf"
          required
          aria-invalid={fileError ? true : undefined}
          aria-describedby={fileError ? fileErrorId : fileHintId}
          onChange={(e) => {
            const file = e.target.files?.[0] ?? null;
            setChosen(file);
            setFileError(file ? precheckPdf(file) : null);
          }}
          className="min-h-11 text-sm text-ink file:mr-3 file:min-h-11 file:rounded-md file:border file:border-border file:bg-canvas file:px-4 file:text-sm file:font-semibold"
        />
        {fileError ? (
          <p id={fileErrorId} className="text-sm text-danger">
            {fileError}
          </p>
        ) : (
          <p id={fileHintId} className="text-sm text-ink-muted">
            {chosen
              ? `${chosen.name} · ${formatBytes(chosen.size)}`
              : `Up to ${String(DEFAULT_MAX_UPLOAD_MB)} MB.`}
          </p>
        )}
      </div>
      <TextField
        label="Title (optional)"
        name="title"
        hint="Leave empty to use the file name."
        error={errorFor("title")}
      />
      <TagsField error={errorFor("tags")} />
      <CollectionPicker collections={collections.data} error={errorFor("collectionIds")} />
      {progress !== null ? (
        <div className="flex flex-col gap-1.5">
          <span id="upload-progress-label" className="text-sm text-ink-muted">
            {progress < 1 ? `Uploading… ${String(Math.round(progress * 100))}%` : "Finishing up…"}
          </span>
          <progress
            aria-labelledby="upload-progress-label"
            max={100}
            value={Math.round(progress * 100)}
            className="h-2 w-full"
          />
        </div>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" isLoading={upload.isPending} loadingText="Uploading…">
          Upload PDF
        </Button>
        {upload.isPending ? null : (
          <Link to="/library" className={buttonClasses("secondary")}>
            Cancel
          </Link>
        )}
      </div>
    </form>
  );
}
