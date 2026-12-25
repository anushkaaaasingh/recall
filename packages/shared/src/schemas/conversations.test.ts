import { describe, expect, it } from "vitest";
import {
  listConversationsQuerySchema,
  titleFromQuestion,
  updateConversationSchema,
} from "./conversations";

describe("titleFromQuestion", () => {
  it("keeps short questions and flattens whitespace", () => {
    expect(titleFromQuestion("  What is   BM25?\n")).toBe("What is BM25?");
  });
  it("shortens long questions on a word boundary", () => {
    const title = titleFromQuestion(
      "How does reciprocal rank fusion compare with weighted score blending for hybrid search?",
    );
    expect(title).toBe("How does reciprocal rank fusion compare with weighted score…");
    expect(title.length).toBeLessThanOrEqual(61);
  });
  it("cuts a single very long word", () => {
    expect(titleFromQuestion("x".repeat(80))).toBe(`${"x".repeat(60)}…`);
  });
});

describe("conversation schemas", () => {
  it("applies list defaults and limits", () => {
    expect(listConversationsQuerySchema.parse({})).toEqual({ page: 1, limit: 20 });
    expect(listConversationsQuerySchema.safeParse({ limit: "51" }).success).toBe(false);
  });
  it("trims titles and rejects empty or unknown fields", () => {
    expect(updateConversationSchema.parse({ title: " Hi " })).toEqual({ title: "Hi" });
    expect(updateConversationSchema.safeParse({ title: "" }).success).toBe(false);
    expect(updateConversationSchema.safeParse({ title: "Hi", extra: 1 }).success).toBe(false);
  });
});
