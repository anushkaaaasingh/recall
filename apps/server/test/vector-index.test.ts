import { randomUUID } from "node:crypto";
import mongoose, { type Connection } from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CHUNKS_COLLECTION,
  ensureVectorIndex,
  VECTOR_INDEX_NAME,
  vectorIndexDefinition,
  VectorSearchUnsupportedError,
} from "../src/db/vectorIndex";
import { startTestMongo } from "./helpers/mongo";

/**
 * Vector search needs a deployment with Atlas Search: MongoDB Atlas, or the
 * mongodb-atlas-local image (docker compose locally, a service container in CI).
 */
const TEST_ATLAS_URI =
  process.env.TEST_ATLAS_URI ?? "mongodb://127.0.0.1:27017/?directConnection=true";

let atlas: Connection;
const dbName = `recall-vector-test-${randomUUID().slice(0, 8)}`;

beforeAll(async () => {
  atlas = mongoose.createConnection(TEST_ATLAS_URI, { dbName, serverSelectionTimeoutMS: 5_000 });
  try {
    await atlas.asPromise();
  } catch {
    throw new Error(
      `Atlas Local is not reachable at ${TEST_ATLAS_URI}. Start it with "docker compose up -d mongodb" or set TEST_ATLAS_URI.`,
    );
  }
}, 30_000);

afterAll(async () => {
  await atlas.dropDatabase().catch(() => undefined);
  await atlas.close();
});

describe("vectorIndexDefinition", () => {
  it("indexes the embedding with cosine similarity and every search filter field", () => {
    expect(vectorIndexDefinition(1024)).toEqual({
      fields: [
        { type: "vector", path: "embedding", numDimensions: 1024, similarity: "cosine" },
        { type: "filter", path: "userId" },
        { type: "filter", path: "documentId" },
        { type: "filter", path: "ingestVersion" },
        { type: "filter", path: "live" },
        { type: "filter", path: "embeddingModel" },
        { type: "filter", path: "type" },
        { type: "filter", path: "tags" },
        { type: "filter", path: "collectionIds" },
      ],
    });
  });
});

describe("ensureVectorIndex on Atlas Local", () => {
  it("creates the index, is a no-op when run again, and updates it when dimensions change", async () => {
    expect(await ensureVectorIndex(atlas, 4, { pollMs: 500 })).toBe("created");
    expect(await ensureVectorIndex(atlas, 4, { pollMs: 500 })).toBe("unchanged");
    expect(await ensureVectorIndex(atlas, 8, { pollMs: 500 })).toBe("updated");
    const [index] = (await atlas
      .collection(CHUNKS_COLLECTION)
      .listSearchIndexes(VECTOR_INDEX_NAME)
      .toArray()) as { latestDefinition?: { fields: unknown[] } }[];
    expect(index?.latestDefinition?.fields[0]).toMatchObject({ numDimensions: 8 });
    await ensureVectorIndex(atlas, 4, { pollMs: 500 });
  }, 150_000);

  it("answers $vectorSearch queries pre-filtered to one user", async () => {
    await ensureVectorIndex(atlas, 4, { pollMs: 500 });
    const ada = new mongoose.Types.ObjectId();
    const bob = new mongoose.Types.ObjectId();
    const chunks = atlas.collection(CHUNKS_COLLECTION);
    await chunks.insertMany([
      {
        userId: ada,
        documentId: new mongoose.Types.ObjectId(),
        ingestVersion: 0,
        type: "note",
        tags: ["ai"],
        collectionIds: [],
        embedding: [1, 0, 0, 0],
        text: "ada close",
      },
      {
        userId: ada,
        documentId: new mongoose.Types.ObjectId(),
        ingestVersion: 0,
        type: "pdf",
        tags: [],
        collectionIds: [],
        embedding: [0, 1, 0, 0],
        text: "ada far",
      },
      {
        userId: bob,
        documentId: new mongoose.Types.ObjectId(),
        ingestVersion: 0,
        type: "note",
        tags: ["ai"],
        collectionIds: [],
        embedding: [1, 0, 0, 0],
        text: "bob close",
      },
    ]);

    const search = (filter: Record<string, unknown>) =>
      chunks
        .aggregate<{ text: string }>([
          {
            $vectorSearch: {
              index: VECTOR_INDEX_NAME,
              path: "embedding",
              queryVector: [1, 0, 0, 0],
              numCandidates: 10,
              limit: 10,
              filter,
            },
          },
          { $project: { _id: 0, text: 1 } },
        ])
        .toArray();

    // Newly inserted documents become searchable shortly after they are written.
    let results: { text: string }[] = [];
    for (let i = 0; i < 60 && results.length < 2; i++) {
      results = await search({ userId: ada });
      if (results.length < 2) await new Promise((r) => setTimeout(r, 500));
    }
    expect(results.map((r) => r.text)).toEqual(["ada close", "ada far"]);
    expect((await search({ userId: ada, type: "pdf" })).map((r) => r.text)).toEqual(["ada far"]);
    expect((await search({ userId: bob })).map((r) => r.text)).toEqual(["bob close"]);
  }, 150_000);
});

describe("ensureVectorIndex on plain MongoDB", () => {
  it("explains that Atlas Vector Search is needed", async () => {
    const plain = await startTestMongo();
    const conn = await mongoose.createConnection(plain.uri).asPromise();
    try {
      await expect(ensureVectorIndex(conn, 4, { timeoutMs: 1000 })).rejects.toBeInstanceOf(
        VectorSearchUnsupportedError,
      );
    } finally {
      await conn.close();
      await plain.stop();
    }
  }, 60_000);
});
