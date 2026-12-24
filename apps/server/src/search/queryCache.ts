/**
 * In-process LRU cache for query embeddings (D26, AI_SEARCH §8 and §11).
 *
 * It holds vectors, not search results. A query's vector depends only on the model and the
 * query text, never on the library, so entries never go stale when documents change and need
 * no invalidation. Entries expire after a TTL anyway, so a model change behind the same name
 * can't linger. Map insertion order gives LRU order: a hit is re-inserted at the end, and the
 * oldest key is evicted first. get/set are O(1).
 *
 * Keys include the model, so two providers never share entries. Cached query text lives only
 * in this process's memory and is never logged.
 */
export interface QueryVectorCacheOptions {
  maxEntries?: number;
  ttlMs?: number;
  now?: () => number;
}

export class QueryVectorCache {
  readonly maxEntries: number;
  readonly ttlMs: number;
  private readonly now: () => number;
  private readonly entries = new Map<string, { vector: readonly number[]; expiresAt: number }>();

  constructor({
    maxEntries = 500,
    ttlMs = 60 * 60 * 1000,
    now = Date.now,
  }: QueryVectorCacheOptions = {}) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1)
      throw new RangeError("maxEntries must be ≥ 1");
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) throw new RangeError("ttlMs must be > 0");
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
    this.now = now;
  }

  /** Whitespace differences don't change meaning, so they don't create new entries. */
  static key(model: string, query: string): string {
    return `${model}\u0000${query.normalize("NFKC").trim().replace(/\s+/g, " ")}`;
  }

  get(model: string, query: string): readonly number[] | undefined {
    const key = QueryVectorCache.key(model, query);
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    if (entry.expiresAt <= this.now()) return undefined;
    this.entries.set(key, entry);
    return entry.vector;
  }

  set(model: string, query: string, vector: readonly number[]): void {
    const key = QueryVectorCache.key(model, query);
    this.entries.delete(key);
    this.entries.set(key, {
      vector: Object.freeze([...vector]),
      expiresAt: this.now() + this.ttlMs,
    });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
  }

  get size(): number {
    return this.entries.size;
  }
}
