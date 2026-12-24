import { describe, expect, it } from "vitest";
import { MAX_TOKEN_LENGTH, termFrequencies, tokenize } from "../../src/ingestion/text";

describe("tokenize", () => {
  it("lower-cases, splits on punctuation and drops stop words", () => {
    expect(tokenize("The Quick-Brown fox, and the LAZY dog!")).toEqual([
      "quick",
      "brown",
      "fox",
      "lazy",
      "dog",
    ]);
  });

  it("joins inner apostrophes (straight and curly)", () => {
    expect(tokenize("Don't stop. Ada’s")).toEqual(["dont", "stop", "adas"]);
  });

  it("keeps numbers and single digits but drops single Latin letters", () => {
    expect(tokenize("Version 2 of x and y: BM25 3.14")).toEqual([
      "version",
      "2",
      "bm25",
      "3",
      "14",
    ]);
  });

  it("keeps accented and non-Latin words", () => {
    expect(tokenize("Café naïve Über Москва")).toEqual(["café", "naïve", "über", "москва"]);
  });

  it("folds full-width and ligature forms like cleanText does", () => {
    expect(tokenize("\uFB01le \uFF21\uFF22\uFF23")).toEqual(["file", "abc"]);
  });

  it("skips over-long tokens such as hashes", () => {
    const hash = "a".repeat(MAX_TOKEN_LENGTH + 1);
    expect(tokenize(`commit ${hash} merged`)).toEqual(["commit", "merged"]);
    expect(tokenize("b".repeat(MAX_TOKEN_LENGTH))).toHaveLength(1);
  });

  it("returns nothing for empty or punctuation-only input", () => {
    expect(tokenize("")).toEqual([]);
    expect(tokenize(" -- ... !!! ")).toEqual([]);
  });

  it("tokenises a query the same way as a chunk", () => {
    expect(tokenize("Reciprocal Rank Fusion?")).toEqual(tokenize("reciprocal rank-fusion"));
  });
});

describe("termFrequencies", () => {
  it("counts terms, sorts them and reports the token count as length", () => {
    expect(termFrequencies(tokenize("search vector search hybrid search"))).toEqual({
      terms: [
        { t: "hybrid", f: 1 },
        { t: "search", f: 3 },
        { t: "vector", f: 1 },
      ],
      length: 5,
    });
  });

  it("handles no tokens", () => {
    expect(termFrequencies([])).toEqual({ terms: [], length: 0 });
  });
});
