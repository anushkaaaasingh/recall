import type { Connection } from "mongoose";

export const CHUNKS_COLLECTION = "chunks";
export const VECTOR_INDEX_NAME = "chunk_embedding";

/**
 * Filter fields let $vectorSearch pre-filter by owner and search filters *before* ranking
 * (PHASE1_PLAN gap 3). `userId` is always applied; the rest back the search filters.
 */
export const VECTOR_FILTER_FIELDS = [
  "userId",
  "documentId",
  "ingestVersion",
  "live",
  // Vectors from different models are never compared (AI_SEARCH §4): queries filter on it.
  "embeddingModel",
  "type",
  "tags",
  "collectionIds",
] as const;

export function vectorIndexDefinition(dimensions: number) {
  return {
    fields: [
      { type: "vector", path: "embedding", numDimensions: dimensions, similarity: "cosine" },
      ...VECTOR_FILTER_FIELDS.map((path) => ({ type: "filter", path })),
    ],
  };
}

type SearchIndexInfo = {
  name: string;
  queryable?: boolean;
  status?: string;
  latestDefinition?: { fields?: unknown[] };
};

export class VectorSearchUnsupportedError extends Error {
  constructor(cause: unknown) {
    super(
      "This MongoDB deployment doesn't support Atlas Vector Search. Use MongoDB Atlas, or the " +
        "mongodb-atlas-local image from docker-compose.yml.",
      { cause },
    );
    this.name = "VectorSearchUnsupportedError";
  }
}

/** Plain mongod (and mongodb-memory-server) reject search index commands and `$vectorSearch`. */
export function isVectorSearchUnsupported(err: unknown): boolean {
  const e = err as { code?: number; codeName?: string; message?: string };
  return (
    e.code === 59 || // CommandNotFound
    e.code === 115 || // CommandNotSupported
    e.codeName === "CommandNotFound" ||
    /search index|atlas|not supported|mongot/i.test(e.message ?? "")
  );
}

function sameDefinition(
  existing: SearchIndexInfo,
  wanted: ReturnType<typeof vectorIndexDefinition>,
): boolean {
  const normalise = (fields: unknown[] | undefined) =>
    JSON.stringify(
      (fields ?? [])
        .map((f) => f as Record<string, unknown>)
        .map((f) => Object.fromEntries(Object.entries(f).sort(([a], [b]) => a.localeCompare(b))))
        .sort((a, b) => String(a.path).localeCompare(String(b.path))),
    );
  return normalise(existing.latestDefinition?.fields) === normalise(wanted.fields);
}

/**
 * Creates or updates the chunk vector index so it matches EMBEDDING_DIMENSIONS, then waits
 * until it can be queried. Safe to run repeatedly (deploys, local setup).
 */
export async function ensureVectorIndex(
  connection: Connection,
  dimensions: number,
  { timeoutMs = 120_000, pollMs = 1_000 } = {},
): Promise<"created" | "updated" | "unchanged"> {
  const db = connection.db;
  if (!db) throw new Error("MongoDB is not connected");
  const existingCollections = await db.listCollections({ name: CHUNKS_COLLECTION }).toArray();
  if (existingCollections.length === 0) await db.createCollection(CHUNKS_COLLECTION);
  const collection = db.collection(CHUNKS_COLLECTION);
  const definition = vectorIndexDefinition(dimensions);

  let outcome: "created" | "updated" | "unchanged";
  try {
    const [existing] = (await collection
      .listSearchIndexes(VECTOR_INDEX_NAME)
      .toArray()) as SearchIndexInfo[];
    if (!existing) {
      await collection.createSearchIndex({
        name: VECTOR_INDEX_NAME,
        type: "vectorSearch",
        definition,
      });
      outcome = "created";
    } else if (!sameDefinition(existing, definition)) {
      // Drop and recreate rather than updateSearchIndex: Atlas Local rejects in-place updates of
      // vector indexes ("mappings is required"), and a dimension change means every chunk is
      // re-embedded anyway, so nothing usable is lost.
      await collection.dropSearchIndex(VECTOR_INDEX_NAME);
      await waitUntil(
        async () => (await collection.listSearchIndexes(VECTOR_INDEX_NAME).toArray()).length === 0,
        timeoutMs,
        pollMs,
        "dropped",
      );
      await collection.createSearchIndex({
        name: VECTOR_INDEX_NAME,
        type: "vectorSearch",
        definition,
      });
      outcome = "updated";
    } else {
      outcome = "unchanged";
    }
  } catch (err) {
    if (isVectorSearchUnsupported(err)) throw new VectorSearchUnsupportedError(err);
    throw err;
  }

  await waitUntil(
    async () => {
      const [index] = (await collection
        .listSearchIndexes(VECTOR_INDEX_NAME)
        .toArray()) as SearchIndexInfo[];
      const ready =
        index?.queryable === true && (index.status === undefined || index.status === "READY");
      return ready && sameDefinition(index, definition);
    },
    timeoutMs,
    pollMs,
    "queryable",
  );
  return outcome;
}

async function waitUntil(
  check: () => Promise<boolean>,
  timeoutMs: number,
  pollMs: number,
  what: string,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) {
      throw new Error(
        `Vector index "${VECTOR_INDEX_NAME}" was not ${what} after ${String(timeoutMs)} ms`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

export type VectorIndexState = "ready" | "missing" | "building" | "outdated" | "unsupported";

/**
 * Whether `$vectorSearch` can be trusted right now. Atlas answers a query on a missing or
 * still-building index with no results rather than an error, which would look like "nothing
 * found", so search checks this first (D27) and says what is wrong instead.
 */
export async function vectorIndexState(
  connection: Connection,
  dimensions: number,
): Promise<VectorIndexState> {
  const db = connection.db;
  if (!db) throw new Error("MongoDB is not connected");
  let index: SearchIndexInfo | undefined;
  try {
    [index] = (await db
      .collection(CHUNKS_COLLECTION)
      .listSearchIndexes(VECTOR_INDEX_NAME)
      .toArray()) as SearchIndexInfo[];
  } catch (err) {
    if (isVectorSearchUnsupported(err)) return "unsupported";
    throw err;
  }
  if (!index) return "missing";
  if (!sameDefinition(index, vectorIndexDefinition(dimensions))) return "outdated";
  const ready =
    index.queryable === true && (index.status === undefined || index.status === "READY");
  return ready ? "ready" : "building";
}
