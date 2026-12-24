import { describe, expect, it } from "vitest";
import { termFrequencies, tokenize } from "../src/ingestion/text";
import {
  bm25Idf,
  queryTerms,
  rankBm25,
  scoreChunk,
  termFrequency,
  type Bm25Candidate,
  type Bm25Corpus,
} from "../src/search/bm25";
import { topK } from "../src/search/topK";

function chunk(id: string, text: string): Bm25Candidate {
  const { terms, length } = termFrequencies(tokenize(text));
  return { id, terms, length };
}

/** Builds N, total length and document frequencies from the chunks, as the database would. */
function corpusOf(chunks: Bm25Candidate[], query: string): Bm25Corpus {
  const docFreq = new Map<string, number>();
  for (const term of queryTerms(query)) {
    docFreq.set(term, chunks.filter((c) => termFrequency(c.terms, term) > 0).length);
  }
  return {
    chunkCount: chunks.length,
    totalLength: chunks.reduce((sum, c) => sum + c.length, 0),
    docFreq,
  };
}

function rank(query: string, chunks: Bm25Candidate[], k = 10) {
  return rankBm25(query, chunks, corpusOf(chunks, query), k);
}

describe("bm25Idf", () => {
  it("is higher for rare terms and never negative", () => {
    expect(bm25Idf(100, 1)).toBeGreaterThan(bm25Idf(100, 50));
    expect(bm25Idf(100, 100)).toBeGreaterThan(0);
    expect(bm25Idf(100, 1)).toBeCloseTo(Math.log(1 + 99.5 / 1.5), 12);
  });

  it("clamps document frequencies that drifted outside 0..N", () => {
    expect(bm25Idf(10, 12)).toBe(bm25Idf(10, 10));
    expect(bm25Idf(10, -3)).toBe(bm25Idf(10, 0));
  });
});

describe("termFrequency", () => {
  it("finds terms by binary search and returns 0 when absent", () => {
    const { terms } = termFrequencies(tokenize("delta alpha charlie alpha bravo"));
    expect(termFrequency(terms, "alpha")).toBe(2);
    expect(termFrequency(terms, "delta")).toBe(1);
    expect(termFrequency(terms, "echo")).toBe(0);
    expect(termFrequency([], "alpha")).toBe(0);
  });
});

describe("scoreChunk", () => {
  const corpus: Bm25Corpus = {
    chunkCount: 10,
    totalLength: 100,
    docFreq: new Map([["fusion", 2]]),
  };

  it("matches the formula for one term", () => {
    const c = chunk(
      "a",
      "fusion fusion ranking ranking ranking ranking ranking ranking ranking ranking",
    );
    const f = 2;
    const idf = Math.log(1 + (10 - 2 + 0.5) / (2 + 0.5));
    const norm = 1.2 * (1 - 0.75 + 0.75 * (c.length / 10));
    expect(scoreChunk(["fusion"], c, corpus).score).toBeCloseTo((idf * f * 2.2) / (f + norm), 12);
  });

  it("saturates: more occurrences add less and less", () => {
    const at = (n: number) =>
      scoreChunk(["fusion"], { id: "x", terms: [{ t: "fusion", f: n }], length: 10 }, corpus).score;
    const gain1 = at(2) - at(1);
    const gain2 = at(3) - at(2);
    expect(gain1).toBeGreaterThan(0);
    expect(gain2).toBeLessThan(gain1);
    expect(at(1000)).toBeLessThan(bm25Idf(10, 2) * 2.2);
  });

  it("normalises by length: the same count scores higher in a shorter chunk", () => {
    const short = scoreChunk(
      ["fusion"],
      { id: "s", terms: [{ t: "fusion", f: 1 }], length: 5 },
      corpus,
    );
    const long = scoreChunk(
      ["fusion"],
      { id: "l", terms: [{ t: "fusion", f: 1 }], length: 40 },
      corpus,
    );
    expect(short.score).toBeGreaterThan(long.score);
  });

  it("ignores length when b is 0, and counts when k1 is 0", () => {
    const params = { k1: 1.2, b: 0 };
    const s = scoreChunk(
      ["fusion"],
      { id: "s", terms: [{ t: "fusion", f: 1 }], length: 5 },
      corpus,
      params,
    );
    const l = scoreChunk(
      ["fusion"],
      { id: "l", terms: [{ t: "fusion", f: 1 }], length: 40 },
      corpus,
      params,
    );
    expect(s.score).toBeCloseTo(l.score, 12);
    const flat = (f: number) =>
      scoreChunk(["fusion"], { id: "x", terms: [{ t: "fusion", f }], length: 10 }, corpus, {
        k1: 0,
        b: 0.75,
      }).score;
    expect(flat(1)).toBeCloseTo(flat(9), 12);
  });

  it("falls back to no length normalisation when there is no length data", () => {
    const empty: Bm25Corpus = { chunkCount: 3, totalLength: 0, docFreq: new Map() };
    const hit = scoreChunk(
      ["fusion"],
      { id: "x", terms: [{ t: "fusion", f: 1 }], length: 0 },
      empty,
    );
    expect(Number.isFinite(hit.score)).toBe(true);
    expect(hit.score).toBeGreaterThan(0);
  });
});

describe("rankBm25", () => {
  const chunks = [
    chunk("c1", "Reciprocal rank fusion merges ranked lists from keyword and vector search."),
    chunk("c2", "Keyword search with BM25 scores term frequency against document length."),
    chunk("c3", "Sourdough bread needs a starter, flour, water and patience."),
    chunk("c4", "Vector search finds passages by meaning rather than exact words."),
  ];

  it("ranks the chunk with the rare term first, and leaves out non-matching chunks", () => {
    const hits = rank("rank fusion search", chunks);
    expect(hits[0]?.id).toBe("c1");
    expect(hits.map((h) => h.id)).not.toContain("c3");
    expect(hits[0]?.matchedTerms).toEqual(["rank", "fusion", "search"]);
  });

  it("prefers a rare term over a common one", () => {
    // "search" is in 3 of 4 chunks, "sourdough" in 1.
    const hits = rank("search sourdough", chunks);
    expect(hits[0]?.id).toBe("c3");
  });

  it("returns nothing for an empty query or one made only of stop words", () => {
    expect(rank("", chunks)).toEqual([]);
    expect(rank("the and of", chunks)).toEqual([]);
    expect(rank("?!…", chunks)).toEqual([]);
  });

  it("returns nothing for an empty corpus", () => {
    expect(rank("fusion", [])).toEqual([]);
    expect(
      rankBm25("fusion", chunks, { chunkCount: 0, totalLength: 0, docFreq: new Map() }, 5),
    ).toEqual([]);
  });

  it("counts a repeated query word once", () => {
    const corpus = corpusOf(chunks, "fusion");
    expect(rankBm25("fusion fusion fusion", chunks, corpus, 5)).toEqual(
      rankBm25("fusion", chunks, corpus, 5),
    );
  });

  it("uses the same tokeniser as indexing (case, Unicode, apostrophes)", () => {
    const c = [chunk("x", "Don’t confuse CAFÉ with cafe"), chunk("y", "unrelated words here")];
    expect(rank("dont café", c).map((h) => h.id)).toEqual(["x"]);
  });

  it("returns at most k results, best first, with ties broken by id", () => {
    const same = ["b", "a", "d", "c"].map((id) => chunk(id, "identical text about fusion"));
    const hits = rank("fusion", same, 3);
    expect(hits.map((h) => h.id)).toEqual(["a", "b", "c"]);
    expect(rank("fusion", same, 0)).toEqual([]);
  });

  it("rejects invalid parameters", () => {
    const corpus = corpusOf(chunks, "fusion");
    expect(() => rankBm25("fusion", chunks, corpus, 5, { k1: -1, b: 0.75 })).toThrow(RangeError);
    expect(() => rankBm25("fusion", chunks, corpus, 5, { k1: 1.2, b: 1.5 })).toThrow(RangeError);
  });
});

describe("topK", () => {
  const desc = (a: number, b: number) => a > b;

  it("matches a full sort for many random inputs", () => {
    let seed = 42;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed;
    };
    for (let run = 0; run < 50; run += 1) {
      const items = Array.from({ length: 200 }, () => rand() % 1000);
      const k = 1 + (run % 25);
      const expected = [...items].sort((a, b) => b - a).slice(0, k);
      expect(topK(items, k, desc)).toEqual(expected);
    }
  });

  it("handles k larger than the input, k = 0 and empty input", () => {
    expect(topK([3, 1, 2], 10, desc)).toEqual([3, 2, 1]);
    expect(topK([3, 1, 2], 0, desc)).toEqual([]);
    expect(topK([], 5, desc)).toEqual([]);
  });

  it("works on any iterable, including generators", () => {
    function* gen() {
      yield* [5, 9, 1, 7];
    }
    expect(topK(gen(), 2, desc)).toEqual([9, 7]);
  });

  it("rejects negative or fractional k", () => {
    expect(() => topK([1], -1, desc)).toThrow(RangeError);
    expect(() => topK([1], 1.5, desc)).toThrow(RangeError);
  });
});
