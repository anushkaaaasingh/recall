import { describe, expect, it } from "vitest";
import { cleanText, joinPages, pageAt } from "../../src/ingestion/text";

describe("cleanText", () => {
  it("normalises line endings and collapses blank lines to one paragraph break", () => {
    expect(cleanText("one\r\ntwo\rthree\n\n\n\nfour")).toBe("one\ntwo\nthree\n\nfour");
  });

  it("turns tabs, NBSP and other spaces into single spaces and trims lines", () => {
    expect(cleanText("  a\t\tb\u00A0\u2003c   \n   d  ")).toBe("a b c\nd");
  });

  it("removes control, zero-width and soft-hyphen characters", () => {
    expect(cleanText("he\u0000l\u0007lo\u200B wor\u00ADld\uFEFF\u007F")).toBe("hello world");
  });

  it("applies NFKC so PDF ligatures and full-width forms become plain text", () => {
    expect(cleanText("\uFB01nd \uFF21\uFF22\uFF23")).toBe("find ABC");
  });

  it("treats lines of only whitespace as blank", () => {
    expect(cleanText("a\n \t \n\u00A0\nb")).toBe("a\n\nb");
  });

  it("returns an empty string for whitespace-only input", () => {
    expect(cleanText(" \n\t\u200B\n ")).toBe("");
  });

  it("keeps non-Latin text intact", () => {
    expect(cleanText("Привет  мир\n\nこんにちは")).toBe("Привет мир\n\nこんにちは");
  });

  it("is idempotent", () => {
    const once = cleanText(" a\r\n\r\n\r\n b\t c \u00A0");
    expect(cleanText(once)).toBe(once);
  });
});

describe("joinPages and pageAt", () => {
  it("records where each page starts in the joined text", () => {
    const { text, pageStarts } = joinPages(["Page one.", "  Page   two. ", "Three"]);
    expect(text).toBe("Page one.\n\nPage two.\n\nThree");
    expect(pageStarts).toEqual([0, 11, 22]);
    expect(text.slice(pageStarts[1], (pageStarts[1] ?? 0) + 4)).toBe("Page");
  });

  it("keeps an entry for empty pages and maps text to the page that holds it", () => {
    const { text, pageStarts } = joinPages(["A text", "   ", "B text"]);
    expect(pageStarts).toHaveLength(3);
    expect(text).toBe("A text\n\nB text");
    expect(pageAt(pageStarts, text.indexOf("A"))).toBe(1);
    expect(pageAt(pageStarts, text.indexOf("t", 0) + 4)).toBe(1); // last char of page 1
    expect(pageAt(pageStarts, text.indexOf("B"))).toBe(3);
  });

  it("handles leading empty pages", () => {
    const { text, pageStarts } = joinPages(["", "", "First text"]);
    expect(text).toBe("First text");
    expect(pageAt(pageStarts, 0)).toBe(3);
  });

  it("returns undefined without page data", () => {
    expect(pageAt([], 10)).toBeUndefined();
  });
});
