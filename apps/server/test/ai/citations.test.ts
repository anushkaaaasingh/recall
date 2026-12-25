import { describe, expect, it } from "vitest";
import { excerptOf, resolveCitations } from "../../src/ai/citations";
import type { ContextSource } from "../../src/ai/context";

const source = (id: string, extra: Partial<ContextSource> = {}): ContextSource => ({
  id,
  chunkId: `chunk-${id}`,
  documentId: `doc-${id}`,
  title: `Title ${id}`,
  type: "note",
  text: `Text of ${id}.`,
  ...extra,
});
const sources = [source("S1"), source("S2", { pageStart: 3, pageEnd: 4 }), source("S3")];

describe("resolveCitations", () => {
  it("renumbers cited sources in order of first use and rewrites the markers", () => {
    const out = resolveCitations(
      "B is true [S2]. A too [S1]. B again [S2].",
      ["S1", "S2"],
      sources,
    );
    expect(out.content).toBe("B is true [1]. A too [2]. B again [1].");
    expect(out.citations).toEqual([
      expect.objectContaining({ index: 1, chunkId: "chunk-S2", pageStart: 3, pageEnd: 4 }),
      expect.objectContaining({ index: 2, chunkId: "chunk-S1", title: "Title S1" }),
    ]);
    expect(out.citations[1]).not.toHaveProperty("pageStart");
    expect(out.dropped).toBe(0);
  });

  it("drops invented ids from the list and removes their markers from the text", () => {
    const out = resolveCitations(
      "Real [S1]. Invented [S9]. Mixed [S9, S3].",
      ["S1", "S9", "S42"],
      sources,
    );
    expect(out.content).toBe("Real [1]. Invented. Mixed [2].");
    expect(out.citations.map((c) => c.chunkId)).toEqual(["chunk-S1", "chunk-S3"]);
    expect(out.dropped).toBe(2);
  });

  it("cites listed ids that the text never marks, after the marked ones", () => {
    const out = resolveCitations("Only one marker [S3].", ["S1", "S3"], sources);
    expect(out.citations.map((c) => c.index)).toEqual([1, 2]);
    expect(out.citations.map((c) => c.chunkId)).toEqual(["chunk-S3", "chunk-S1"]);
  });

  it("returns no citations when nothing valid is cited", () => {
    const out = resolveCitations("Nothing here [S7].", [], sources);
    expect(out).toEqual({ content: "Nothing here.", citations: [], dropped: 1 });
  });
});

describe("excerptOf", () => {
  it("collapses whitespace and cuts long text on a word boundary", () => {
    expect(excerptOf("  a\n\n b  ")).toBe("a b");
    const long = "word ".repeat(200);
    const excerpt = excerptOf(long, 50);
    expect(excerpt.length).toBeLessThanOrEqual(50);
    expect(excerpt.endsWith("word…")).toBe(true);
  });
});
