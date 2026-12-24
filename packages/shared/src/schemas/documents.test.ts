import { describe, expect, it } from "vitest";
import { toFieldErrors } from "../validation";
import {
  canRetryProcessing,
  UNRETRYABLE_FAILURE_CODES,
  createNoteSchema,
  createUrlDocumentSchema,
  documentSummarySchema,
  listDocumentsQuerySchema,
  NOTE_MAX_LENGTH,
  sourceUrlSchema,
  TAGS_MAX_COUNT,
  tagsSchema,
  updateDocumentSchema,
} from "./documents";

const ID_A = "507f1f77bcf86cd799439011";
const ID_B = "507f1f77bcf86cd799439012";

describe("tagsSchema", () => {
  it("normalises case and whitespace and removes duplicates", () => {
    expect(tagsSchema.parse(["  Machine   Learning ", "machine learning", "ML", "ml"])).toEqual([
      "machine learning",
      "ml",
    ]);
  });

  it("rejects empty tags, overlong tags and control characters", () => {
    expect(tagsSchema.safeParse(["   "]).success).toBe(false);
    expect(tagsSchema.safeParse(["x".repeat(41)]).success).toBe(false);
    expect(tagsSchema.safeParse(["bad\u0007tag"]).success).toBe(false);
  });

  it("counts the limit after de-duplication", () => {
    const unique = Array.from({ length: TAGS_MAX_COUNT }, (_, i) => `t${String(i)}`);
    expect(tagsSchema.safeParse([...unique, "T0"]).success).toBe(true);
    expect(tagsSchema.safeParse([...unique, "extra"]).success).toBe(false);
  });
});

describe("sourceUrlSchema", () => {
  it("accepts http(s), trims, and drops the fragment", () => {
    expect(sourceUrlSchema.parse("  https://Example.com/a/b?x=1#section ")).toBe(
      "https://example.com/a/b?x=1",
    );
  });

  it.each([
    "ftp://example.com/file",
    "javascript:alert(1)",
    "file:///etc/passwd",
    "example.com",
    "https://user:pass@example.com/",
    `https://example.com/${"a".repeat(2048)}`,
  ])("rejects %j", (value) => {
    expect(sourceUrlSchema.safeParse(value).success).toBe(false);
  });
});

describe("createNoteSchema", () => {
  it("accepts a note with optional tags and collections", () => {
    const parsed = createNoteSchema.parse({
      title: " Lecture 3 ",
      text: " TCP uses slow start. ",
      tags: ["Networking"],
      collectionIds: [ID_A, ID_A.toUpperCase()],
    });
    expect(parsed).toEqual({
      title: "Lecture 3",
      text: "TCP uses slow start.",
      tags: ["networking"],
      collectionIds: [ID_A],
    });
  });

  it("enforces the note size cap and rejects unknown fields", () => {
    expect(
      createNoteSchema.safeParse({ title: "t", text: "x".repeat(NOTE_MAX_LENGTH + 1) }).success,
    ).toBe(false);
    expect(createNoteSchema.safeParse({ title: "t", text: "x", userId: ID_A }).success).toBe(false);
  });

  it("rejects malformed collection ids with a field error", () => {
    const result = createNoteSchema.safeParse({ title: "t", text: "x", collectionIds: ["nope"] });
    expect(result.success).toBe(false);
    if (!result.success) expect(toFieldErrors(result.error)).toHaveProperty(["collectionIds.0"]);
  });
});

describe("createUrlDocumentSchema", () => {
  it("makes the title optional", () => {
    expect(createUrlDocumentSchema.parse({ url: "https://example.com" })).toEqual({
      url: "https://example.com/",
    });
  });
});

describe("updateDocumentSchema", () => {
  it("requires at least one field", () => {
    expect(updateDocumentSchema.safeParse({}).success).toBe(false);
  });

  it("allows clearing the description with null", () => {
    expect(updateDocumentSchema.parse({ description: null })).toEqual({ description: null });
  });

  it("rejects server-controlled fields", () => {
    expect(updateDocumentSchema.safeParse({ status: "ready" }).success).toBe(false);
    expect(updateDocumentSchema.safeParse({ userId: ID_B }).success).toBe(false);
  });
});

describe("listDocumentsQuerySchema", () => {
  it("applies defaults and coerces query strings", () => {
    expect(listDocumentsQuerySchema.parse({})).toEqual({
      page: 1,
      limit: 20,
      sortBy: "createdAt",
      sortOrder: "desc",
    });
    expect(listDocumentsQuerySchema.parse({ page: "3", limit: "10", tag: " ML " })).toMatchObject({
      page: 3,
      limit: 10,
      tag: "ml",
    });
  });

  it.each([
    { limit: "51" },
    { limit: "0" },
    { page: "-1" },
    { type: "docx" },
    { status: "done" },
    { sortBy: "userId" },
    { collectionId: "x" },
    { unexpected: "1" },
  ])("rejects %j", (query) => {
    expect(listDocumentsQuerySchema.safeParse(query).success).toBe(false);
  });
});

describe("documentSummarySchema", () => {
  it("rejects any field outside the public shape", () => {
    const doc = {
      id: ID_A,
      type: "note",
      status: "queued",
      title: "t",
      tags: [],
      collectionIds: [],
      createdAt: "2026-12-21T00:00:00.000Z",
      updatedAt: "2026-12-21T00:00:00.000Z",
    };
    expect(documentSummarySchema.parse(doc)).toEqual(doc);
    expect(documentSummarySchema.safeParse({ ...doc, storageKey: "users/x/y.pdf" }).success).toBe(
      false,
    );
    expect(documentSummarySchema.safeParse({ ...doc, userId: ID_B }).success).toBe(false);
  });
});

describe("canRetryProcessing", () => {
  it("allows retries only for failures a retry might fix", () => {
    const failed = (code: string) => ({
      status: "failed",
      processingError: { code, message: "m" },
    });
    expect(canRetryProcessing(failed("URL_UNREACHABLE"))).toBe(true);
    expect(canRetryProcessing(failed("PROCESSING_FAILED"))).toBe(true);
    expect(canRetryProcessing({ status: "failed" })).toBe(true);
    for (const code of UNRETRYABLE_FAILURE_CODES)
      expect(canRetryProcessing(failed(code))).toBe(false);
    expect(canRetryProcessing({ status: "ready" })).toBe(false);
    expect(canRetryProcessing({ status: "queued" })).toBe(false);
  });
});
