import type { CollectionWithCount } from "@recall/shared";
import { TextField } from "../../components/ui/TextField";

/** "ML, papers ,  ai" → ["ML", "papers", "ai"]. The shared schema normalises case and duplicates. */
export function parseTags(value: FormDataEntryValue | null): string[] {
  if (typeof value !== "string") return [];
  return value
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
}

export function TagsField({
  error,
  defaultValue,
}: {
  error?: string | undefined;
  defaultValue?: string;
}) {
  return (
    <TextField
      label="Tags (optional)"
      name="tags"
      hint="Separate tags with commas."
      autoComplete="off"
      error={error}
      {...(defaultValue === undefined ? {} : { defaultValue })}
    />
  );
}

/** Checkbox list of the user's collections. Renders nothing when they have none. */
export function CollectionPicker({
  collections,
  selected = [],
  error,
}: {
  collections: CollectionWithCount[] | undefined;
  selected?: string[];
  error?: string | undefined;
}) {
  if (!collections || collections.length === 0) return null;
  return (
    <fieldset
      className="flex flex-col gap-2"
      aria-describedby={error ? "collections-error" : undefined}
    >
      <legend className="text-sm font-medium text-ink">Collections (optional)</legend>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {collections.map((collection) => (
          <label
            key={collection.id}
            className="inline-flex min-h-11 items-center gap-2 text-sm text-ink"
          >
            <input
              type="checkbox"
              name="collectionIds"
              value={collection.id}
              defaultChecked={selected.includes(collection.id)}
              className="size-4"
            />
            {collection.name}
          </label>
        ))}
      </div>
      {error ? (
        <p id="collections-error" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

export function selectedCollections(form: FormData): string[] {
  return form.getAll("collectionIds").filter((v): v is string => typeof v === "string");
}
