import { describe, expect, it } from "vitest";
import {
  askRequestSchema,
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

describe("askRequestSchema", () => {
  it("trims the question, lower-cases ids and rejects unknown fields", () => {
    const id = "ABCDEF0123456789ABCDEF01";
    expect(askRequestSchema.parse({ question: "  Why?  ", documentId: id })).toEqual({
      question: "Why?",
      documentId: id.toLowerCase(),
    });
    for (const bad of [
      { question: "" },
      { question: "x".repeat(2001) },
      { question: "ok", conversationId: "123" },
      { question: "ok", userId: id },
    ]) {
      expect(askRequestSchema.safeParse(bad).success).toBe(false);
    }
  });
});
