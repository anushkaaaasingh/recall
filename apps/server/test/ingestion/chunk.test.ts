import { describe, expect, it } from "vitest";
import {
  chunkText,
  cleanText,
  DEFAULT_CHUNK_OPTIONS,
  joinPages,
  type ChunkOptions,
  type TextChunk,
} from "../../src/ingestion/text";

/** Array element that must exist; fails the test clearly instead of using a non-null assertion. */
function nth<T>(items: readonly T[], i: number): T {
  const item = items.at(i);
  if (item === undefined) throw new Error(`no item at ${String(i)}`);
  return item;
}

const SMALL: ChunkOptions = { targetChars: 200, overlapChars: 40, maxChars: 300 };

/** A deterministic pseudo-random generator so "random" inputs are reproducible. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function randomText(seed: number, length: number): string {
  const next = rng(seed);
  const words = ["alpha", "beta", "gamma", "delta", "retrieval", "vector", "über", "数据", "x"];
  let out = "";
  while (out.length < length) {
    const r = next();
    out += nth(words, Math.floor(next() * words.length));
    out += r < 0.03 ? "\n\n" : r < 0.06 ? "\n" : r < 0.12 ? ". " : r < 0.16 ? ", " : " ";
  }
  return cleanText(out);
}

function expectInvariants(source: string, chunks: TextChunk[], options: ChunkOptions) {
  chunks.forEach((chunk, i) => {
    expect(chunk.index).toBe(i);
    expect(chunk.text).toBe(source.slice(chunk.startOffset, chunk.endOffset));
    expect(chunk.text.length).toBeGreaterThan(0);
    expect(chunk.text.length).toBeLessThanOrEqual(options.maxChars);
    expect(chunk.text).toBe(chunk.text.trim());
    if (i > 0) {
      const prev = nth(chunks, i - 1);
      expect(chunk.startOffset).toBeGreaterThan(prev.startOffset); // always progresses
      expect(chunk.startOffset).toBeLessThanOrEqual(prev.endOffset + 2); // never skips text
    }
  });
  if (chunks.length > 0) {
    expect(nth(chunks, 0).startOffset).toBe(0);
    expect(nth(chunks, -1).endOffset).toBe(source.length);
  }
}

describe("chunkText", () => {
  it("returns no chunks for empty text", () => {
    expect(chunkText({ text: "" })).toEqual([]);
  });

  it("returns one chunk when the text fits within the maximum", () => {
    const text = "A short note.";
    expect(chunkText({ text })).toEqual([{ index: 0, text, startOffset: 0, endOffset: 13 }]);
  });

  it("prefers paragraph boundaries near the target", () => {
    const para = (n: number) => `${"word ".repeat(n).trim()}.`;
    const text = [para(30), para(10), para(30)].join("\n\n"); // ~150, ~50, ~150 chars
    const chunks = chunkText({ text }, SMALL);
    expect(chunks.length).toBeGreaterThan(1);
    expect(nth(chunks, 0).text.endsWith(".")).toBe(true);
    expect(text.slice(nth(chunks, 0).endOffset, nth(chunks, 0).endOffset + 2)).toBe("\n\n");
  });

  it("falls back to sentence boundaries inside a long paragraph", () => {
    const text = Array.from({ length: 20 }, (_, i) => `Sentence number ${String(i)} is here.`).join(
      " ",
    );
    const chunks = chunkText({ text }, SMALL);
    for (const chunk of chunks.slice(0, -1)) expect(chunk.text.endsWith(".")).toBe(true);
    expectInvariants(text, chunks, SMALL);
  });

  it("overlaps consecutive chunks by about overlapChars, starting on a word", () => {
    const text = randomText(1, 3000);
    const chunks = chunkText({ text }, SMALL);
    for (let i = 1; i < chunks.length; i++) {
      const prev = nth(chunks, i - 1);
      const cur = nth(chunks, i);
      const overlap = prev.endOffset - cur.startOffset;
      expect(overlap).toBeGreaterThan(0);
      expect(overlap).toBeLessThanOrEqual(SMALL.overlapChars);
      expect(/\s/.test(text[cur.startOffset - 1] ?? " ")).toBe(true);
    }
  });

  it("creates no overlap when overlapChars is 0", () => {
    const text = randomText(2, 2000);
    const options = { ...SMALL, overlapChars: 0 };
    const chunks = chunkText({ text }, options);
    for (let i = 1; i < chunks.length; i++) {
      expect(nth(chunks, i).startOffset).toBeGreaterThanOrEqual(nth(chunks, i - 1).endOffset);
    }
    expectInvariants(text, chunks, options);
  });

  it("hard-cuts text that has no spaces at all", () => {
    const text = "x".repeat(1000);
    const chunks = chunkText({ text }, SMALL);
    expectInvariants(text, chunks, SMALL);
    expect(chunks.length).toBeGreaterThan(3);
  });

  it("maps chunks to the PDF pages they span", () => {
    const pages = Array.from(
      { length: 6 },
      (_, p) => `Page ${String(p + 1)}. ${"lorem ipsum ".repeat(12)}`,
    );
    const { text, pageStarts } = joinPages(pages);
    const chunks = chunkText({ text, pageStarts }, SMALL);
    expect(nth(chunks, 0).pageStart).toBe(1);
    expect(nth(chunks, -1).pageEnd).toBe(6);
    for (const chunk of chunks) {
      expect(chunk.pageStart).toBeLessThanOrEqual(Number(chunk.pageEnd));
      // Every "Page N." marker inside a chunk lies within its page range.
      for (const m of chunk.text.matchAll(/Page (\d+)\./g)) {
        const page = Number(m[1]);
        expect(page).toBeGreaterThanOrEqual(Number(chunk.pageStart));
        expect(page).toBeLessThanOrEqual(Number(chunk.pageEnd));
      }
    }
  });

  it("leaves page fields out when no page data is given", () => {
    const [chunk] = chunkText({ text: "No pages here." });
    expect(chunk).not.toHaveProperty("pageStart");
  });

  it("holds its invariants across many random inputs and the default options", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const text = randomText(seed, 500 + seed * 250);
      expectInvariants(text, chunkText({ text }, SMALL), SMALL);
      expectInvariants(text, chunkText({ text }), DEFAULT_CHUNK_OPTIONS);
    }
  });

  it("is deterministic", () => {
    const text = randomText(7, 5000);
    expect(chunkText({ text })).toEqual(chunkText({ text }));
  });

  it("keeps most chunks close to the target length", () => {
    const text = randomText(9, 40_000);
    const lengths = chunkText({ text })
      .slice(0, -1)
      .map((c) => c.text.length);
    const { targetChars } = DEFAULT_CHUNK_OPTIONS;
    for (const length of lengths) expect(length).toBeGreaterThanOrEqual(targetChars * 0.6 - 1);
    const mean = lengths.reduce((a, b) => a + b, 0) / lengths.length;
    expect(Math.abs(mean - targetChars)).toBeLessThan(targetChars * 0.25);
  });

  it.each([
    [{ targetChars: 50, overlapChars: 0, maxChars: 100 }, "at least 100"],
    [{ targetChars: 500, overlapChars: 50, maxChars: 400 }, "maxChars"],
    [{ targetChars: 500, overlapChars: 300, maxChars: 800 }, "half"],
    [{ targetChars: 500.5, overlapChars: 0, maxChars: 800 }, "integer"],
    [{ targetChars: 500, overlapChars: -1, maxChars: 800 }, "integer"],
  ])("rejects invalid options %o", (options, message) => {
    expect(() => chunkText({ text: "x" }, options)).toThrow(message);
  });
});
