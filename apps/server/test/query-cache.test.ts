import { describe, expect, it } from "vitest";
import { QueryVectorCache } from "../src/search/queryCache";

describe("QueryVectorCache", () => {
  it("evicts the least recently used entry first", () => {
    const cache = new QueryVectorCache({ maxEntries: 2 });
    cache.set("m", "a", [1]);
    cache.set("m", "b", [2]);
    expect(cache.get("m", "a")).toEqual([1]); // a is now most recent
    cache.set("m", "c", [3]);
    expect(cache.get("m", "b")).toBeUndefined();
    expect(cache.get("m", "a")).toEqual([1]);
    expect(cache.get("m", "c")).toEqual([3]);
    expect(cache.size).toBe(2);
  });

  it("expires entries after the TTL", () => {
    let t = 0;
    const cache = new QueryVectorCache({ ttlMs: 1000, now: () => t });
    cache.set("m", "q", [1]);
    t = 999;
    expect(cache.get("m", "q")).toEqual([1]);
    t = 2000;
    expect(cache.get("m", "q")).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  it("keeps models apart and ignores whitespace differences", () => {
    const cache = new QueryVectorCache();
    cache.set("model-a", "rank  fusion", [1]);
    expect(cache.get("model-b", "rank fusion")).toBeUndefined();
    expect(cache.get("model-a", " rank fusion\n")).toEqual([1]);
    expect(cache.get("model-a", "Rank fusion")).toBeUndefined();
  });

  it("stores a frozen copy, so callers can't change cached vectors", () => {
    const cache = new QueryVectorCache();
    const v = [1, 2];
    cache.set("m", "q", v);
    v[0] = 99;
    const cached = cache.get("m", "q");
    expect(cached).toEqual([1, 2]);
    expect(Object.isFrozen(cached)).toBe(true);
  });

  it("rejects invalid options", () => {
    expect(() => new QueryVectorCache({ maxEntries: 0 })).toThrow(RangeError);
    expect(() => new QueryVectorCache({ ttlMs: 0 })).toThrow(RangeError);
  });
});
