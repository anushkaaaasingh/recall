import { Types } from "mongoose";
import { pino } from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TestEmbeddingProvider } from "../src/ai/embeddings";
import { connectMongo, disconnectMongo } from "../src/db/mongo";
import { ChunkModel } from "../src/modules/chunks/chunk.model";
import { CorpusStatsModel } from "../src/modules/chunks/corpusStats";
import { DocumentModel } from "../src/modules/documents/document.model";
import { keywordSearch } from "../src/search/keyword";
import { createIngestionProcessor } from "../src/worker/ingestionProcessor";
import { tempStorage } from "./helpers/app";
import { startTestMongo } from "./helpers/mongo";

const silent = pino({ level: "silent" });
let mongo: Awaited<ReturnType<typeof startTestMongo>>;
const ada = new Types.ObjectId();
const bob = new Types.ObjectId();

beforeAll(async () => {
  mongo = await startTestMongo();
  await connectMongo(mongo.uri, silent);
  await Promise.all([DocumentModel.init(), ChunkModel.init(), CorpusStatsModel.init()]);
});
afterAll(async () => {
  await disconnectMongo();
  await mongo.stop();
});
beforeEach(async () => {
  await Promise.all([
    DocumentModel.deleteMany({}),
    ChunkModel.deleteMany({}),
    CorpusStatsModel.deleteMany({}),
  ]);
});

/** Adds a note and runs the real worker on it, so chunks, live flags and stats are genuine. */
async function addNote(
  userId: Types.ObjectId,
  title: string,
  noteText: string,
  fields: Record<string, unknown> = {},
) {
  const doc = await DocumentModel.create({ userId, type: "note", title, noteText, ...fields });
  const run = createIngestionProcessor({
    logger: silent,
    storage: tempStorage().storage,
    embeddings: new TestEmbeddingProvider(8),
  });
  await run({
    id: "t",
    data: { documentId: doc._id.toString(), userId: userId.toString(), version: doc.activeVersion },
    attemptsMade: 0,
    opts: { attempts: 1 },
  });
  return doc._id.toString();
}

async function library() {
  return {
    rrf: await addNote(ada, "RRF", "Reciprocal rank fusion merges keyword and vector rankings."),
    bm25: await addNote(
      ada,
      "BM25",
      "BM25 keyword ranking uses term frequency and document length.",
    ),
    bread: await addNote(ada, "Bread", "Sourdough bread needs a starter, flour and water.", {
      tags: ["cooking"],
    }),
  };
}

const search = (query: string, opts: Partial<Parameters<typeof keywordSearch>[2]> = {}) =>
  keywordSearch(ada, query, { limit: 10, ...opts });

describe("keywordSearch", () => {
  it("ranks the user's live chunks with BM25 and reports matched terms", async () => {
    const ids = await library();
    const result = await search("rank fusion");
    expect(result.terms).toEqual(["rank", "fusion"]);
    expect(result.hits.map((h) => h.documentId)).toEqual([ids.rrf]);
    expect(result.hits[0]?.matchedTerms).toEqual(["rank", "fusion"]);
    expect(result.capped).toBe(false);

    const keyword = await search("keyword ranking");
    expect(keyword.hits.map((h) => h.documentId)).toEqual([ids.bm25, ids.rrf]);
  });

  it("never returns another user's chunks, and their library doesn't change scores", async () => {
    const ids = await library();
    const before = await search("fusion");
    for (let i = 0; i < 5; i += 1)
      await addNote(bob, `Bob ${String(i)}`, "fusion fusion fusion everywhere");
    const after = await search("fusion");
    expect(after.hits.map((h) => h.documentId)).toEqual([ids.rrf]);
    expect(after.hits[0]?.score).toBeCloseTo(before.hits[0]?.score ?? -1, 12);
    const bobs = await keywordSearch(bob, "sourdough", { limit: 10 });
    expect(bobs.hits).toEqual([]);
  });

  it("ignores chunks that aren't live (versions still being built or retired)", async () => {
    const ids = await library();
    await ChunkModel.updateMany({ documentId: ids.rrf }, { $set: { live: false } });
    expect((await search("fusion")).hits).toEqual([]);
  });

  it("filters by type, by all tags and by collection, without changing IDF", async () => {
    const collection = new Types.ObjectId();
    const ids = await library();
    const tagged = await addNote(ada, "Fusion recipes", "Fusion cooking mixes cuisines.", {
      tags: ["cooking", "ideas"],
      collectionIds: [collection],
    });
    const all = await search("fusion");
    expect(all.hits.map((h) => h.documentId).sort()).toEqual([ids.rrf, tagged].sort());

    const byTag = await search("fusion", { filters: { tags: ["cooking"] } });
    expect(byTag.hits.map((h) => h.documentId)).toEqual([tagged]);
    const unfiltered = all.hits.find((h) => h.documentId === tagged);
    expect(byTag.hits[0]?.score).toBeCloseTo(unfiltered?.score ?? -1, 12);

    expect((await search("fusion", { filters: { tags: ["cooking", "missing"] } })).hits).toEqual(
      [],
    );
    expect(
      (await search("fusion", { filters: { collectionId: collection.toString() } })).hits,
    ).toHaveLength(1);
    expect((await search("fusion", { filters: { types: ["pdf", "url"] } })).hits).toEqual([]);
    expect((await search("fusion", { filters: { types: ["note"] } })).hits).toHaveLength(2);
  });

  it("caps the number of candidates scored and says so", async () => {
    for (let i = 0; i < 4; i += 1)
      await addNote(ada, `N${String(i)}`, `fusion note number ${String(i)}`);
    const result = await search("fusion", { maxCandidates: 3 });
    expect(result.capped).toBe(true);
    expect(result.candidates).toBe(3);
    expect(result.hits).toHaveLength(3);
    expect((await search("fusion")).capped).toBe(false);
  });

  it("returns nothing for empty or stop-word queries and for an empty library", async () => {
    expect(await search("fusion")).toMatchObject({ hits: [], terms: ["fusion"] });
    await library();
    expect(await search("")).toMatchObject({ hits: [], terms: [] });
    expect(await search("the of and")).toMatchObject({ hits: [], terms: [] });
    expect((await search("fusion", { limit: 0 })).hits).toEqual([]);
  });

  it("treats query text as data, not as MongoDB operators", async () => {
    await library();
    const result = await search('{"$ne": null} $where sleep(1000)');
    expect(result.terms).toEqual(["ne", "null", "where", "sleep", "1000"]);
    expect(result.hits).toEqual([]);
  });
});
