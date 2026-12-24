import { z } from "zod";
import { objectIdSchema } from "./common";

export const DOCUMENT_TYPES = ["pdf", "url", "note"] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const DOCUMENT_STATUSES = ["queued", "processing", "ready", "failed"] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

/** What the worker is doing while a document is "processing", in order. Real stages, not estimates. */
export const PROCESSING_STAGES = ["extracting", "chunking", "embedding", "indexing"] as const;
export type ProcessingStage = (typeof PROCESSING_STAGES)[number];

export const TITLE_MAX_LENGTH = 300;
export const DESCRIPTION_MAX_LENGTH = 2000;
export const TAG_MAX_LENGTH = 40;
export const TAGS_MAX_COUNT = 20;
export const URL_MAX_LENGTH = 2048;
/** Notes are capped so a single document stays far below MongoDB's 16 MB limit. */
export const NOTE_MAX_LENGTH = 100_000;
export const COLLECTIONS_PER_DOCUMENT_MAX = 50;
export const LIST_LIMIT_MAX = 50;
/** Server default for MAX_UPLOAD_MB. The web app uses it only for a friendly pre-check. */
export const DEFAULT_MAX_UPLOAD_MB = 25;

export const titleSchema = z
  .string({ error: "Title is required." })
  .trim()
  .min(1, "Title is required.")
  .max(TITLE_MAX_LENGTH, `Title must be at most ${String(TITLE_MAX_LENGTH)} characters.`);

export const descriptionSchema = z
  .string()
  .trim()
  .max(
    DESCRIPTION_MAX_LENGTH,
    `Description must be at most ${String(DESCRIPTION_MAX_LENGTH)} characters.`,
  );

/** Tags are case-insensitive labels: trimmed, inner whitespace collapsed, lower-cased. */
export const tagSchema = z
  .string()
  .trim()
  .toLowerCase()
  .transform((tag) => tag.replace(/\s+/g, " "))
  .pipe(
    z
      .string()
      .min(1, "Tags can't be empty.")
      .max(TAG_MAX_LENGTH, `Tags must be at most ${String(TAG_MAX_LENGTH)} characters.`)
      // eslint-disable-next-line no-control-regex -- rejecting control characters is the point
      .regex(/^[^\u0000-\u001f\u007f]+$/, "Tags can't contain control characters."),
  );

/** De-duplicates after normalisation, so "ML" and "ml " count once. */
export const tagsSchema = z
  .array(tagSchema)
  .transform((tags) => [...new Set(tags)])
  .pipe(z.array(z.string()).max(TAGS_MAX_COUNT, `At most ${String(TAGS_MAX_COUNT)} tags.`));

export const collectionIdsSchema = z
  .array(objectIdSchema)
  .transform((ids) => [...new Set(ids)])
  .pipe(
    z
      .array(z.string())
      .max(
        COLLECTIONS_PER_DOCUMENT_MAX,
        `At most ${String(COLLECTIONS_PER_DOCUMENT_MAX)} collections.`,
      ),
  );

/**
 * Public web URL to save. Only http(s); embedded credentials are rejected
 * (they would be stored and later sent by the fetcher). The fragment is dropped
 * because it never changes what the server returns, which also makes
 * duplicate detection reliable.
 */
export const sourceUrlSchema = z
  .string({ error: "URL is required." })
  .trim()
  .max(URL_MAX_LENGTH, `URL must be at most ${String(URL_MAX_LENGTH)} characters.`)
  .pipe(z.url({ protocol: /^https?$/, error: "Enter a full http:// or https:// URL." }))
  // Zod runs refinements even after an earlier check failed, so guard the parse.
  .refine((value) => {
    if (!URL.canParse(value)) return true; // already reported by z.url()
    const url = new URL(value);
    return url.username === "" && url.password === "";
  }, "URLs with a username or password can't be saved.")
  .transform((value) => {
    if (!URL.canParse(value)) return value;
    const url = new URL(value);
    url.hash = "";
    return url.href;
  });

export const noteTextSchema = z
  .string({ error: "Note text is required." })
  .trim()
  .min(1, "Note text is required.")
  .max(NOTE_MAX_LENGTH, `Notes must be at most ${String(NOTE_MAX_LENGTH)} characters.`);

const sharedCreateFields = {
  tags: tagsSchema.optional(),
  collectionIds: collectionIdsSchema.optional(),
};

export const createNoteSchema = z.strictObject({
  title: titleSchema,
  text: noteTextSchema,
  ...sharedCreateFields,
});
export type CreateNoteInput = z.infer<typeof createNoteSchema>;

export const createUrlDocumentSchema = z.strictObject({
  url: sourceUrlSchema,
  /** Optional: the worker fills in the page title when it is missing. */
  title: titleSchema.optional(),
  ...sharedCreateFields,
});
export type CreateUrlDocumentInput = z.infer<typeof createUrlDocumentSchema>;

/**
 * Text fields sent alongside a PDF in multipart/form-data. `tags` and
 * `collectionIds` are repeated form fields. The file itself goes in the `file`
 * part; its size and type are checked by the server while it streams.
 */
export const uploadPdfFieldsSchema = z.strictObject({
  /** Optional: defaults to the file name without ".pdf". */
  title: titleSchema.optional(),
  ...sharedCreateFields,
});
export type UploadPdfFields = z.infer<typeof uploadPdfFieldsSchema>;

/** Form field names accepted by POST /documents/upload, besides the `file` part. */
export const UPLOAD_FORM_FIELDS = ["title", "tags", "collectionIds"] as const;

export const updateDocumentSchema = z
  .strictObject({
    title: titleSchema.optional(),
    /** `null` clears the description. */
    description: descriptionSchema.nullable().optional(),
    tags: tagsSchema.optional(),
    collectionIds: collectionIdsSchema.optional(),
    /** Notes only: changing the text re-queues processing. */
    noteText: noteTextSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "Provide at least one field to update.");
export type UpdateDocumentInput = z.infer<typeof updateDocumentSchema>;

export const DOCUMENT_SORT_FIELDS = ["createdAt", "updatedAt", "title"] as const;

export const listDocumentsQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(LIST_LIMIT_MAX).default(20),
  type: z.enum(DOCUMENT_TYPES).optional(),
  status: z.enum(DOCUMENT_STATUSES).optional(),
  tag: tagSchema.optional(),
  collectionId: objectIdSchema.optional(),
  sortBy: z.enum(DOCUMENT_SORT_FIELDS).default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
  /** Title/description search (metadata only; content search is /search). */
  q: z.string().trim().min(1).max(200).optional(),
});
export type ListDocumentsQuery = z.infer<typeof listDocumentsQuerySchema>;

/**
 * Failures that a retry can't fix, because the saved input itself is the problem: the same
 * file fails the same way every time, and a blocked address stays blocked. The API refuses to
 * reprocess these and the UI offers no Retry, telling the user what to change instead.
 * Website errors are left out on purpose: the site may change, so a later retry can work.
 */
export const UNRETRYABLE_FAILURE_CODES = [
  "PDF_ENCRYPTED",
  "PDF_UNREADABLE",
  "PDF_TOO_MANY_PAGES",
  "NO_TEXT_FOUND",
  "TEXT_TOO_LONG",
  "URL_BLOCKED",
] as const;

export function canRetryProcessing(doc: {
  status: string;
  processingError?: { code: string } | null | undefined;
}): boolean {
  if (doc.status !== "failed") return false;
  const code = doc.processingError?.code ?? "";
  return !(UNRETRYABLE_FAILURE_CODES as readonly string[]).includes(code);
}

export const processingErrorSchema = z.strictObject({
  code: z.string(),
  message: z.string(),
});

export const documentSummarySchema = z.strictObject({
  id: z.string(),
  type: z.enum(DOCUMENT_TYPES),
  status: z.enum(DOCUMENT_STATUSES),
  title: z.string(),
  description: z.string().optional(),
  sourceUrl: z.string().optional(),
  mimeType: z.string().optional(),
  sizeBytes: z.number().int().nonnegative().optional(),
  pageCount: z.number().int().nonnegative().optional(),
  chunkCount: z.number().int().nonnegative().optional(),
  canonicalUrl: z.string().optional(),
  tags: z.array(z.string()),
  collectionIds: z.array(z.string()),
  processingStage: z.string().optional(),
  processingError: processingErrorSchema.optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  processedAt: z.iso.datetime().optional(),
});
export type DocumentSummary = z.infer<typeof documentSummarySchema>;

export const documentDetailSchema = documentSummarySchema.extend({
  noteText: z.string().optional(),
});
export type DocumentDetail = z.infer<typeof documentDetailSchema>;

/** Response body (`data`) of the three create endpoints. */
export type CreateDocumentResponse = { document: DocumentDetail };

export function paginatedSchema<T extends z.ZodType>(item: T) {
  return z.strictObject({
    items: z.array(item),
    page: z.number().int().min(1),
    limit: z.number().int().min(1),
    total: z.number().int().nonnegative(),
  });
}
export type Paginated<T> = { items: T[]; page: number; limit: number; total: number };
