import { describe, expect, it } from "vitest";
import {
  labelRanks,
  mean,
  ndcgAt,
  percentile,
  recallAt,
  reciprocalRank,
} from "../src/eval/metrics";

const j = (retrieved: string[], labels: string[][]) => ({ retrieved, labels });

describe("ranking metrics", () => {
  it("scores a perfect ranking as 1", () => {
    const perfect = j(["a", "b", "x"], [["a"], ["b"]]);
    expect(recallAt(perfect, 5)).toBe(1);
    expect(reciprocalRank(perfect)).toBe(1);
    expect(ndcgAt(perfect, 10)).toBeCloseTo(1);
  });

  it("scores nothing found as 0", () => {
    const none = j(["x", "y"], [["a"]]);
    expect(recallAt(none, 10)).toBe(0);
    expect(reciprocalRank(none)).toBe(0);
    expect(ndcgAt(none, 10)).toBe(0);
  });

  it("matches hand-worked values for a partial ranking", () => {
    // Label 1 at rank 3, label 2 at rank 7, label 3 missing.
    const partial = j(["x", "y", "a", "z", "w", "v", "b"], [["a"], ["b"], ["c"]]);
    expect(labelRanks(partial)).toEqual([3, 7, undefined]);
    expect(recallAt(partial, 5)).toBeCloseTo(1 / 3);
    expect(recallAt(partial, 10)).toBeCloseTo(2 / 3);
    expect(reciprocalRank(partial)).toBeCloseTo(1 / 3);
    expect(reciprocalRank(partial, 2)).toBe(0);
    // DCG = 1/log2(4) + 1/log2(8) = 0.5 + 0.3333; IDCG = 1 + 1/log2(3) + 0.5 = 2.1309.
    expect(ndcgAt(partial, 10)).toBeCloseTo((0.5 + 1 / 3) / (1 + 1 / Math.log2(3) + 0.5), 6);
    expect(ndcgAt(partial, 5)).toBeCloseTo(0.5 / (1 + 1 / Math.log2(3) + 0.5), 6);
  });

  it("counts a label once even when several of its chunks are retrieved", () => {
    const overlap = j(["a1", "a2", "b"], [["a1", "a2"], ["b"]]);
    expect(labelRanks(overlap)).toEqual([1, 3]);
    expect(ndcgAt(overlap, 10)).toBeCloseTo((1 + 0.5) / (1 + 1 / Math.log2(3)), 6);
  });

  it("refuses queries without labels", () => {
    expect(() => recallAt(j(["a"], []), 5)).toThrow();
    expect(() => ndcgAt(j(["a"], []), 5)).toThrow();
  });

  it("computes means and nearest-rank percentiles", () => {
    expect(mean([1, 2, 3])).toBe(2);
    expect(mean([])).toBeNaN();
    const ms = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    expect(percentile(ms, 50)).toBe(50);
    expect(percentile(ms, 95)).toBe(100);
    expect(percentile([5], 95)).toBe(5);
  });
});
