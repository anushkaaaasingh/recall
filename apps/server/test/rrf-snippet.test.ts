import { describe, expect, it } from "vitest";
import { normalizeWord, tokenize, WORD_PATTERN } from "../src/ingestion/text";
import { capPerDocument, fuseRrf, type RankedChunk } from "../src/search/rrf";
import { buildSnippet } from "../src/search/snippet";

/** True when no UTF-16 surrogate is left unpaired (String#isWellFormed, without needing ES2024 types). */
const wellFormed = (text: string) =>
  !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text);

const c = (id: string, documentId = `doc-${id}`): RankedChunk => ({ id, documentId });
const ids = (results: { item: RankedChunk }[]) => results.map((r) => r.item.id);

describe("fuseRrf", () => {
  it("scores 1 / (k + rank) and sums across lists", () => {
    const fused = fuseRrf(
      [
        { name: "keyword", items: [c("a"), c("b")] },
        { name: "semantic", items: [c("b"), c("c")] },
      ],
      { limit: 10 },
    );
    expect(ids(fused)).toEqual(["b", "a", "c"]);
    const b = fused[0];
    expect(b?.score).toBeCloseTo(1 / 62 + 1 / 61, 12);
    expect(b?.ranks).toEqual({ keyword: 2, semantic: 1 });
    expect(fused[1]?.score).toBeCloseTo(1 / 61, 12);
    expect(fused[1]?.ranks).toEqual({ keyword: 1 });
  });

  it("puts a result found by both lists above one found by one list at the same rank", () => {
    const fused = fuseRrf(
      [
        { name: "keyword", items: [c("solo"), c("both")] },
        { name: "semantic", items: [c("x"), c("both")] },
      ],
      { limit: 10 },
    );
    expect(ids(fused)[0]).toBe("both");
  });

  it("handles one list, empty lists and no lists", () => {
    expect(ids(fuseRrf([{ name: "keyword", items: [c("a"), c("b")] }], { limit: 5 }))).toEqual([
      "a",
      "b",
    ]);
    expect(
      fuseRrf(
        [
          { name: "keyword", items: [] },
          { name: "semantic", items: [] },
        ],
        { limit: 5 },
      ),
    ).toEqual([]);
    expect(fuseRrf([], { limit: 5 })).toEqual([]);
  });

  it("breaks equal scores by best single rank, then by id", () => {
    // a and z each appear once at rank 1, so they tie on score and best rank.
    const fused = fuseRrf(
      [
        { name: "keyword", items: [c("z"), c("m")] },
        { name: "semantic", items: [c("a"), c("n")] },
      ],
      { limit: 10 },
    );
    expect(ids(fused)).toEqual(["a", "z", "m", "n"]);
  });

  it("counts a chunk repeated within one list only once, at its best position", () => {
    const fused = fuseRrf([{ name: "keyword", items: [c("a"), c("a"), c("b")] }], { limit: 10 });
    expect(ids(fused)).toEqual(["a", "b"]);
    expect(fused[1]?.ranks).toEqual({ keyword: 2 });
  });

  it("a larger k narrows the gap between ranks", () => {
    const lists = [{ name: "keyword", items: [c("a"), c("b")] }];
    const gap = (k: number) => {
      const [first, second] = fuseRrf(lists, { k, limit: 2 });
      return (first?.score ?? 0) / (second?.score ?? 1);
    };
    expect(gap(1)).toBeGreaterThan(gap(60));
  });

  it("keeps at most maxPerDocument passages per document, then applies the limit", () => {
    const items = ["1", "2", "3", "4"].map((id) => c(id, "long-pdf"));
    const fused = fuseRrf([{ name: "keyword", items: [...items, c("5", "other")] }], {
      limit: 10,
      maxPerDocument: 3,
    });
    expect(ids(fused)).toEqual(["1", "2", "3", "5"]);
    expect(ids(fuseRrf([{ name: "keyword", items }], { limit: 2 }))).toEqual(["1", "2"]);
  });

  it("rejects invalid options", () => {
    expect(() => fuseRrf([], { k: 0, limit: 5 })).toThrow(RangeError);
    expect(() => fuseRrf([], { limit: -1 })).toThrow(RangeError);
    expect(() => fuseRrf([], { limit: 5, maxPerDocument: 0 })).toThrow(RangeError);
  });
});

describe("capPerDocument", () => {
  it("keeps order and works for single-mode results", () => {
    const rows = [
      { id: "a", doc: "1" },
      { id: "b", doc: "1" },
      { id: "c", doc: "2" },
      { id: "d", doc: "1" },
    ];
    expect(
      capPerDocument(rows, (r) => r.doc, { limit: 10, maxPerDocument: 2 }).map((r) => r.id),
    ).toEqual(["a", "b", "c"]);
  });
});

describe("normalizeWord", () => {
  it("agrees with tokenize word by word", () => {
    const text = "Don’t confuse CAFÉ with the ﬁle of R2-D2's x";
    const fromWords = [...text.matchAll(WORD_PATTERN)]
      .flatMap((m) => normalizeWord(m[0]) ?? [])
      .flatMap((w) => tokenize(w));
    expect(fromWords).toEqual(tokenize(text));
  });
});

describe("buildSnippet", () => {
  const filler = (n: number) => Array.from({ length: n }, (_, i) => `word${String(i)}`).join(" ");

  it("returns short text whole, with every match highlighted", () => {
    const s = buildSnippet("Reciprocal Rank Fusion merges ranked lists.", ["rank", "fusion"]);
    expect(s.text).toBe("Reciprocal Rank Fusion merges ranked lists.");
    expect(s.highlights.map(([a, b]) => s.text.slice(a, b))).toEqual(["Rank", "Fusion"]);
    expect(s).toMatchObject({ truncatedStart: false, truncatedEnd: false });
  });

  it("starts at the beginning when the match is near the start", () => {
    const s = buildSnippet(`Fusion first. ${filler(200)}`, ["fusion"], 120);
    expect(s.text.startsWith("Fusion")).toBe(true);
    expect(s.truncatedStart).toBe(false);
    expect(s.truncatedEnd).toBe(true);
    expect(s.text.length).toBeLessThanOrEqual(120);
  });

  it("centres on a match in the middle, without cutting words", () => {
    const text = `${filler(100)} the reciprocal rank fusion method ${filler(100)}`;
    const s = buildSnippet(text, ["fusion"], 120);
    expect(s.truncatedStart).toBe(true);
    expect(s.truncatedEnd).toBe(true);
    expect(s.highlights).toHaveLength(1);
    const [a, b] = s.highlights[0] ?? [0, 0];
    expect(s.text.slice(a, b)).toBe("fusion");
    expect(a).toBeGreaterThan(0);
    for (const edge of [s.text.split(" ")[0], s.text.split(" ").at(-1)]) {
      expect(edge).toMatch(/^(word\d+|the|reciprocal|rank|fusion|method)$/);
    }
  });

  it("handles a match at the very end", () => {
    const s = buildSnippet(`${filler(100)} final fusion`, ["fusion"], 100);
    expect(s.truncatedEnd).toBe(false);
    expect(s.text.endsWith("fusion")).toBe(true);
    expect(s.highlights).toHaveLength(1);
  });

  it("prefers the window with the most distinct query terms", () => {
    const text = `alpha ${filler(60)} alpha ${filler(60)} beta gamma alpha ${filler(60)}`;
    const s = buildSnippet(text, ["alpha", "beta", "gamma"], 100);
    const words = s.highlights.map(([a, b]) => s.text.slice(a, b));
    expect(new Set(words)).toEqual(new Set(["beta", "gamma", "alpha"]));
  });

  it("matches the way the index does: case and apostrophes ignored, stop words never highlighted", () => {
    const s = buildSnippet("DON'T stop the Indexing. Indexing matters", [
      "dont",
      "indexing",
      "the",
    ]);
    expect(s.highlights.map(([a, b]) => s.text.slice(a, b))).toEqual([
      "DON'T",
      "Indexing",
      "Indexing",
    ]);
  });

  it("does not highlight a term inside a longer word", () => {
    const s = buildSnippet("ranking and rank", ["rank"]);
    expect(s.highlights.map(([a, b]) => s.text.slice(a, b))).toEqual(["rank"]);
  });

  it("starts from the beginning when nothing matches (semantic-only results)", () => {
    const s = buildSnippet(`Opening line. ${filler(100)}`, [], 80);
    expect(s.text.startsWith("Opening line.")).toBe(true);
    expect(s.highlights).toEqual([]);
    expect(s.truncatedEnd).toBe(true);
  });

  it("keeps offsets correct around emoji and never splits a surrogate pair", () => {
    const text = `${"😀".repeat(30)} fusion ${"😀".repeat(30)}`;
    const s = buildSnippet(text, ["fusion"], 41);
    const [a, b] = s.highlights[0] ?? [0, 0];
    expect(s.text.slice(a, b)).toBe("fusion");
    expect(wellFormed(s.text)).toBe(true);
    const unbroken = buildSnippet("😀".repeat(40), [], 21);
    expect(wellFormed(unbroken.text)).toBe(true);
    expect(wellFormed("a\uD83D")).toBe(false);
  });

  it("returns plain text: markup in the chunk is not interpreted or escaped", () => {
    const s = buildSnippet('<img src=x onerror="alert(1)"> fusion', ["fusion"]);
    expect(s.text).toBe('<img src=x onerror="alert(1)"> fusion');
  });

  it("rejects an unusably small width", () => {
    expect(() => buildSnippet("text", [], 5)).toThrow(RangeError);
  });
});
