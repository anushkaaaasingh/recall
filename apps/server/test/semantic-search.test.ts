import { randomUUID } from "node:crypto";
import mongoose, { Types } from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EmbeddingError, type EmbeddingProvider } from "../src/ai/embeddings";
import { ensureVectorIndex } from "../src/db/vectorIndex";
import { ChunkModel } from "../src/modules/chunks/chunk.model";
import type { SearchFilters } from "../src/search/keyword";
import { QueryVectorCache } from "../src/search/queryCache";
import {
  createSemanticSearch,
  SemanticUnavailableError,
  vectorFilter,
} from "../src/search/semantic";
import { startTestMongo } from "./helpers/mongo";

/** Needs Atlas Vector Search: Atlas Local via docker compose, or the CI service container. */
const TEST_ATLAS_URI =
  process.env.TEST_ATLAS_URI ?? "mongodb://127.0.0.1:27017/?directConnection=true";
const DIMS = 4;
const MODEL = "fake-model";

const ada = new Types.ObjectId();
const bob = new Types.ObjectId();
const papers = new Types.ObjectId();
const docs = { a: new Types.ObjectId(), b: new Types.ObjectId(), c: new Types.ObjectId() };

/** Maps known queries to fixed vectors and counts calls, so tests control nearness exactly. */
function fakeEmbeddings(dimensions = DIMS): EmbeddingProvider & { calls: number } {
  const vectors: Record<string, number[]> = {
    east: [1, 0, 0, 0],
    north: [0, 1, 0, 0],
    northeast: [0.7, 0.7, 0, 0],
  };
  return {
    name: "fake",
    model: MODEL,
    dimensions,
    calls: 0,
    embedDocuments: () => Promise.reject(new Error("not used")),
    embedQuery(text: string) {
      this.calls += 1;
      return Promise.resolve(vectors[text.trim().replace(/\s+/g, " ")] ?? [0, 0, 0, 1]);
    },
  };
}

function chunk(
  userId: Types.ObjectId,
  documentId: Types.ObjectId,
  embedding: number[],
  fields: Record<string, unknown> = {},
) {
  return {
    userId,
    documentId,
    ingestVersion: 0,
    chunkIndex: Math.floor(Math.random() * 1e9),
    live: true,
    text: "t",
    startOffset: 0,
    endOffset: 1,
    embedding,
    embeddingModel: MODEL,
    terms: [],
    length: 1,
    type: "note",
    tags: [],
    collectionIds: [],
    ...fields,
  };
}

const ids: Record<string, string> = {};

beforeAll(async () => {
  try {
    await mongoose.connect(TEST_ATLAS_URI, {
      dbName: `recall-semantic-${randomUUID().slice(0, 8)}`,
      serverSelectionTimeoutMS: 5_000,
    });
  } catch {
    throw new Error(
      `Atlas Local is not reachable at ${TEST_ATLAS_URI}. Start it with "docker compose up -d mongodb" or set TEST_ATLAS_URI.`,
    );
  }
  const rows = await ChunkModel.insertMany([
    chunk(ada, docs.a, [1, 0, 0, 0], { tags: ["ml", "ranking"], collectionIds: [papers] }),
    chunk(ada, docs.b, [0.9, 0.1, 0, 0], { type: "pdf", tags: ["ml"] }),
    chunk(ada, docs.c, [0, 1, 0, 0]),
    // Never candidates for Ada: another user, a retired version, another model.
    chunk(bob, new Types.ObjectId(), [1, 0, 0, 0]),
    chunk(ada, docs.a, [1, 0, 0, 0], { live: false, ingestVersion: 1 }),
    chunk(ada, new Types.ObjectId(), [1, 0, 0, 0], { embeddingModel: "older-model" }),
  ]);
  ["a", "b", "c", "bob", "retired", "otherModel"].forEach((name, i) => {
    ids[name] = rows[i]?._id.toString() ?? "";
  });
  await ensureVectorIndex(mongoose.connection, DIMS);
}, 180_000);

afterAll(async () => {
  await mongoose.connection.dropDatabase().catch(() => undefined);
  await mongoose.disconnect();
});

function search(embeddings = fakeEmbeddings(), cache = new QueryVectorCache()) {
  return {
    embeddings,
    cache,
    run: createSemanticSearch({ embeddings, cache, connection: mongoose.connection }),
  };
}

/** Atlas syncs new data into the index asynchronously; retry until it shows. */
async function eventually<T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 20_000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const value = await fn();
    if (ok(value) || Date.now() > until) return value;
    await new Promise((r) => setTimeout(r, 300));
  }
}

describe("semantic search", () => {
  it("returns the user's live chunks, nearest first, with similarity scores", async () => {
    const { run } = search();
    const result = await eventually(
      () => run(ada, "east", { limit: 10 }),
      (r) => r.hits.length === 3,
    );
    expect(result.hits.map((h) => h.chunkId)).toEqual([ids.a, ids.b, ids.c]);
    expect(result.hits[0]?.documentId).toBe(docs.a.toString());
    expect(result.hits[0]?.score).toBeGreaterThan(result.hits[2]?.score ?? 1);
    // Bob's identical vector, the retired version and the other model's vector never appear.
    for (const excluded of [ids.bob, ids.retired, ids.otherModel]) {
      expect(result.hits.map((h) => h.chunkId)).not.toContain(excluded);
    }
  });

  it("applies type, all-tags and collection filters before ranking", async () => {
    const { run } = search();
    const chunkIds = async (filters: SearchFilters) =>
      (await run(ada, "east", { limit: 10, filters })).hits.map((h) => h.chunkId);
    expect(await chunkIds({ types: ["pdf"] })).toEqual([ids.b]);
    expect(await chunkIds({ tags: ["ml"] })).toEqual([ids.a, ids.b]);
    expect(await chunkIds({ tags: ["ml", "ranking"] })).toEqual([ids.a]);
    expect(await chunkIds({ collectionId: papers.toString() })).toEqual([ids.a]);
    expect(await chunkIds({ types: ["url"] })).toEqual([]);
    expect(await chunkIds({ documentId: docs.b.toString() })).toEqual([ids.b]);
  });

  it("drops hits below the minimum score when one is set (D33)", async () => {
    const { run: all } = search();
    const scores = (await all(ada, "east", { limit: 10 })).hits.map((h) => h.score);
    const cut = ((scores[0] ?? 1) + (scores[2] ?? 0)) / 2;
    const embeddings = fakeEmbeddings();
    const strict = createSemanticSearch({
      embeddings,
      cache: new QueryVectorCache(),
      connection: mongoose.connection,
      minScore: cut,
    });
    const kept = (await strict(ada, "east", { limit: 10 })).hits;
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(scores.length);
    expect(kept.every((h) => h.score >= cut)).toBe(true);
  });

  it("respects the limit", async () => {
    const { run } = search();
    expect((await run(ada, "north", { limit: 1 })).hits.map((h) => h.chunkId)).toEqual([ids.c]);
  });

  it("reuses a cached query vector instead of calling the provider again", async () => {
    const { run, embeddings } = search();
    const first = await run(ada, "northeast", { limit: 3 });
    const second = await run(ada, "  northeast ", { limit: 3 });
    expect(embeddings.calls).toBe(1);
    expect(first.cachedQueryVector).toBe(false);
    expect(second.cachedQueryVector).toBe(true);
    expect(second.hits).toEqual(first.hits);
  });

  it("makes no embedding call for an empty query", async () => {
    const { run, embeddings } = search();
    expect(await run(ada, "   ", { limit: 5 })).toEqual({ hits: [], cachedQueryVector: false });
    expect(embeddings.calls).toBe(0);
  });

  it("passes on embedding failures, such as a missing API key", async () => {
    const embeddings = fakeEmbeddings();
    embeddings.embedQuery = () => Promise.reject(new EmbeddingError("EMBEDDINGS_NOT_CONFIGURED"));
    const { run } = search(embeddings);
    await expect(run(ada, "east", { limit: 5 })).rejects.toMatchObject({
      code: "EMBEDDINGS_NOT_CONFIGURED",
    });
  });

  it("says the index is outdated when its dimensions don't match the provider", async () => {
    const { run } = search(fakeEmbeddings(8));
    await expect(run(ada, "east", { limit: 5 })).rejects.toMatchObject({
      name: "SemanticUnavailableError",
      reason: "outdated",
    });
  });

  it("says the index is missing on a database without one", async () => {
    const other = mongoose.createConnection(TEST_ATLAS_URI, {
      dbName: `recall-semantic-empty-${randomUUID().slice(0, 8)}`,
    });
    await other.asPromise();
    await other.createCollection("chunks");
    try {
      const run = createSemanticSearch({
        embeddings: fakeEmbeddings(),
        cache: new QueryVectorCache(),
        connection: other,
      });
      const err = await run(ada, "east", { limit: 5 }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(SemanticUnavailableError);
      expect(err).toMatchObject({ reason: "missing" });
    } finally {
      await other.dropDatabase();
      await other.close();
    }
  });

  it("says vector search is unsupported on plain MongoDB", async () => {
    const plain = await startTestMongo();
    const conn = mongoose.createConnection(plain.uri);
    await conn.asPromise();
    try {
      const run = createSemanticSearch({
        embeddings: fakeEmbeddings(),
        cache: new QueryVectorCache(),
        connection: conn,
      });
      await expect(run(ada, "east", { limit: 5 })).rejects.toMatchObject({ reason: "unsupported" });
    } finally {
      await conn.close();
      await plain.stop();
    }
  }, 60_000);
});

describe("vectorFilter", () => {
  it("always scopes to the user, live chunks and the provider's model", () => {
    const filter = vectorFilter(ada, MODEL, { tags: ["a", "b"] });
    expect(filter.$and.slice(0, 3)).toEqual([
      { userId: { $eq: ada } },
      { live: { $eq: true } },
      { embeddingModel: { $eq: MODEL } },
    ]);
    expect(filter.$and.slice(3)).toEqual([{ tags: { $eq: "a" } }, { tags: { $eq: "b" } }]);
  });
});
