import {
  createCollectionSchema,
  updateCollectionSchema,
  type CollectionWithCount,
} from "@recall/shared";
import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { Link } from "react-router";
import { ErrorAlert } from "../../components/ui/Alert";
import { Button } from "../../components/ui/Button";
import { TextField } from "../../components/ui/TextField";
import { useFormErrors } from "../auth/useFormErrors";
import {
  useCollections,
  useCreateCollection,
  useDeleteCollection,
  useUpdateCollection,
} from "../library/documentsApi";

export function CollectionsPage() {
  const collections = useCollections();

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold text-ink">Collections</h1>
      <CreateForm />
      {collections.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          Loading collections…
        </p>
      ) : collections.isError ? (
        <div className="flex flex-col items-start gap-3">
          <ErrorAlert>{collections.error.message}</ErrorAlert>
          <Button variant="secondary" onClick={() => void collections.refetch()}>
            Try again
          </Button>
        </div>
      ) : collections.data.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-surface p-8 text-center">
          <h2 className="text-lg font-semibold text-ink">No collections yet</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-ink-muted">
            Create one above, then choose it when you add or edit items.
          </p>
        </div>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
          {collections.data.map((collection) => (
            <CollectionRow key={collection.id} collection={collection} />
          ))}
        </ul>
      )}
    </div>
  );
}

function CreateForm() {
  const create = useCreateCollection();
  const { formRef, validate, handleServerError, errorFor, formError } =
    useFormErrors(createCollectionSchema);

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const input = validate({ name: new FormData(formElement).get("name") });
    if (!input) return;
    create.mutate(input, {
      onSuccess: () => {
        formElement.reset();
      },
      onError: handleServerError,
    });
  }

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={onSubmit}
      aria-label="New collection"
      className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4"
    >
      {formError ? <ErrorAlert>{formError}</ErrorAlert> : null}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <TextField
          label="New collection name"
          name="name"
          autoComplete="off"
          required
          error={errorFor("name")}
          className="flex-1"
        />
        <Button
          type="submit"
          isLoading={create.isPending}
          loadingText="Creating…"
          className="sm:mt-7"
        >
          Create collection
        </Button>
      </div>
    </form>
  );
}

function CollectionRow({ collection }: { collection: CollectionWithCount }) {
  const [mode, setMode] = useState<"view" | "rename" | "delete">("view");
  const rename = useUpdateCollection();
  const remove = useDeleteCollection();
  const { formRef, validate, handleServerError, errorFor, formError } =
    useFormErrors(updateCollectionSchema);
  const firstControl = useRef<HTMLButtonElement>(null);
  const actionsRef = useRef<HTMLButtonElement>(null);
  const changed = useRef(false);

  // Focus the first control of a newly opened panel, and return focus afterwards.
  useEffect(() => {
    if (mode === "delete") {
      changed.current = true;
      firstControl.current?.focus();
    } else if (mode === "view" && changed.current) {
      actionsRef.current?.focus();
    }
  }, [mode]);

  function onRename(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = validate({ name: new FormData(event.currentTarget).get("name") });
    if (!input) return;
    changed.current = true;
    // Optimistic: the list shows the new name now and reverts if the server refuses.
    setMode("view");
    rename.mutate(
      { id: collection.id, input },
      {
        onError: (err) => {
          setMode("rename");
          handleServerError(err);
        },
      },
    );
  }

  const count =
    collection.documentCount === 1 ? "1 item" : `${String(collection.documentCount)} items`;

  return (
    <li className="flex flex-col gap-3 p-4">
      {mode === "rename" ? (
        <form
          ref={formRef}
          noValidate
          onSubmit={onRename}
          aria-label={`Rename ${collection.name}`}
          className="flex flex-col gap-3"
        >
          {formError ? <ErrorAlert>{formError}</ErrorAlert> : null}
          <TextField
            label="Collection name"
            name="name"
            defaultValue={collection.name}
            autoFocus
            required
            error={errorFor("name")}
          />
          <div className="flex flex-wrap gap-3">
            <Button type="submit">Save name</Button>
            <Button
              variant="secondary"
              onClick={() => {
                setMode("view");
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <Link
              to={`/library?collectionId=${collection.id}`}
              className="break-words font-medium text-ink underline-offset-2 hover:underline"
            >
              {collection.name}
            </Link>
            <p className="text-sm text-ink-muted">{count}</p>
          </div>
          {mode === "view" ? (
            <div className="flex gap-2">
              <Button
                ref={actionsRef}
                variant="secondary"
                onClick={() => {
                  setMode("rename");
                }}
                aria-label={`Rename ${collection.name}`}
              >
                Rename
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setMode("delete");
                }}
                aria-label={`Delete ${collection.name}`}
              >
                Delete
              </Button>
            </div>
          ) : null}
        </div>
      )}
      {mode === "delete" ? (
        <div
          role="group"
          aria-label={`Confirm deleting ${collection.name}`}
          className="flex flex-col items-start gap-3 rounded-md bg-canvas p-3"
        >
          <p className="text-sm text-ink">
            Delete “{collection.name}”?{" "}
            {collection.documentCount === 0
              ? "It's empty."
              : collection.documentCount === 1
                ? "The item in it stays in your library; only the collection is removed."
                : `The ${count} in it stay in your library; only the collection is removed.`}
          </p>
          {remove.isError ? <ErrorAlert>{remove.error.message}</ErrorAlert> : null}
          <div className="flex flex-wrap gap-3">
            <Button
              ref={firstControl}
              variant="danger"
              isLoading={remove.isPending}
              loadingText="Deleting…"
              onClick={() => {
                remove.mutate(collection.id);
              }}
            >
              Yes, delete collection
            </Button>
            <Button
              variant="secondary"
              disabled={remove.isPending}
              onClick={() => {
                setMode("view");
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
    </li>
  );
}
