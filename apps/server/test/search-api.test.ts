import { Writable } from "node:stream";
import { Types } from "mongoose";
import { pino } from "pino";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TestEmbeddingProvider } from "../src/ai/embeddings";
import { connectMongo, disconnectMongo } from "../src/db/mongo";
import { SESSION_COOKIE } from "../src/modules/auth/cookies";
import { Session } from "../src/modules/auth/session.model";
import { User } from "../src/modules/auth/user.model";
import { ChunkModel } from "../src/modules/chunks/chunk.model";
import { CorpusStatsModel } from "../src/modules/chunks/corpusStats";
import { CollectionModel } from "../src/modules/collections/collection.model";
import { DocumentModel } from "../src/modules/documents/document.model";
import type { SemanticSearch } from "../src/search/semantic";
import { createIngestionProcessor } from "../src/worker/ingestionProcessor";
import { buildTestApp, tempStorage, TEST_ORIGIN } from "./helpers/app";
import { startTestMongo } from "./helpers/mongo";

const silent = pino({ level: "silent" });
let mongo: Awaited<ReturnType<typeof startTestMongo>>;

beforeAll(async () => {
  mongo = await startTestMongo();
  await connectMongo(mongo.uri, silent);
  await Promise.all([User.init(), Session.init(), DocumentModel.init(), ChunkModel.init()]);
});
afterAll(async () => {
  await disconnectMongo();
  await mongo.stop();
});
beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Session.deleteMany({}),
    DocumentModel.deleteMany({}),
    CollectionModel.deleteMany({}),
    ChunkModel.deleteMany({}),
    CorpusStatsModel.deleteMany({}),
  ]);
});

type App = ReturnType<typeof buildTestApp>;
type Account = { cookie: string; id: string };

async function signUp(app: App, email: string): Promise<Account> {
  const res = await request(app)
    .post("/api/auth/signup")
    .set("Origin", TEST_ORIGIN)
    .send({ name: "Test", email, password: "correct horse battery" });
  expect(res.status).toBe(201);
  const cookies = res.headers["set-cookie"] as unknown as string[];
  const cookie = cookies.find((c) => c.startsWith(`${SESSION_COOKIE}=`))?.split(";")[0];
  if (!cookie) throw new Error("No session cookie");
  return { cookie, id: res.body.data.user.id as string };
}

const searchAs = (app: App, user: Account, body: Record<string, unknown>) =>
  request(app).post("/api/search").set("Origin", TEST_ORIGIN).set("Cookie", user.cookie).send(body);

/** Creates a note through the API, then runs the real worker so it is indexed. */
async function indexedNote(
  app: App,
  user: Account,
  title: string,
  text: string,
  extra: Record<string, unknown> = {},
): Promise<string> {
  const res = await request(app)
    .post("/api/documents/notes")
    .set("Origin", TEST_ORIGIN)
    .set("Cookie", user.cookie)
    .send({ title, text, ...extra });
  expect(res.status).toBe(201);
  const id = res.body.data.document.id as string;
  await createIngestionProcessor({
    logger: silent,
    storage: tempStorage().storage,
    embeddings: new TestEmbeddingProvider(8),
  })({
    id: "t",
    data: { documentId: id, userId: user.id, version: 0 },
    attemptsMade: 0,
    opts: { attempts: 1 },
  });
  return id;
}

async function chunkIdsOf(documentId: string): Promise<string[]> {
  const chunks = await ChunkModel.find({ documentId, live: true }).sort({ chunkIndex: 1 }).lean();
  return chunks.map((c) => c._id.toString());
}

type Result = {
  chunkId: string;
  documentId: string;
  title: string;
  ranks: Record<string, number>;
  snippet: { text: string; highlights: [number, number][] };
};
const resultsOf = (res: request.Response) =>
  (res.body as { data: { results: Result[] } }).data.results;

/** A stand-in for Atlas Vector Search that returns chosen chunks, for fusion tests. */
function fixedSemantic(
  pick: () => Promise<{ chunkId: string; documentId: string }[]>,
): SemanticSearch {
  return async () => ({
    hits: (await pick()).map((h, i) => ({ ...h, score: 1 - i * 0.1 })),
    cachedQueryVector: false,
  });
}

let app: App;
let ada: Account;
let bob: Account;
let docs: { rrf: string; bm25: string; bread: string };

beforeEach(async () => {
  app = buildTestApp();
  ada = await signUp(app, "ada@example.com");
  bob = await signUp(app, "bob@example.com");
  docs = {
    rrf: await indexedNote(
      app,
      ada,
      "Fusion notes",
      "Reciprocal rank fusion merges keyword and vector rankings.",
    ),
    bm25: await indexedNote(
      app,
      ada,
      "BM25 notes",
      "BM25 keyword ranking uses term frequency and length.",
      { tags: ["ir"] },
    ),
    bread: await indexedNote(
      app,
      ada,
      "Bread",
      "Sourdough bread needs a starter, flour and water.",
    ),
  };
});

describe("POST /api/search validation and access", () => {
  it("requires a signed-in user", async () => {
    const res = await request(app)
      .post("/api/search")
      .set("Origin", TEST_ORIGIN)
      .send({ query: "fusion" });
    expect(res.status).toBe(401);
  });

  it.each([
    [{ query: "" }, "query"],
    [{ query: "   " }, "query"],
    [{ query: "x".repeat(501) }, "query"],
    [{ query: "fusion", topK: 51 }, "topK"],
    [{ query: "fusion", topK: 0 }, "topK"],
    [{ query: "fusion", mode: "fuzzy" }, "mode"],
    [{ query: "fusion", filters: { collectionId: "nope" } }, "filters.collectionId"],
    [{ query: "fusion", filters: { type: ["video"] } }, "filters.type.0"],
    [{ query: "fusion", userId: new Types.ObjectId().toString() }, ""],
  ])("rejects %j", async (body, field) => {
    const res = await searchAs(app, ada, body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    const fieldErrors = (res.body as { error: { fieldErrors?: Record<string, unknown> } }).error
      .fieldErrors;
    if (field) expect(Object.keys(fieldErrors ?? {})).toContain(field);
  });
});

describe("keyword mode", () => {
  it("returns titled, highlighted passages ranked by BM25, with timings", async () => {
    const res = await searchAs(app, ada, { query: "keyword ranking", mode: "keyword" });
    expect(res.status).toBe(200);
    const results = resultsOf(res);
    expect(results.map((r) => r.documentId)).toEqual([docs.bm25, docs.rrf]);
    expect(results[0]).toMatchObject({ title: "BM25 notes", type: "note", ranks: { keyword: 1 } });
    const { text, highlights } = results[0]?.snippet ?? { text: "", highlights: [] };
    expect(highlights.map(([a, b]) => text.slice(a, b))).toEqual(["keyword", "ranking"]);
    expect(res.body.data.meta).toMatchObject({
      mode: "keyword",
      degraded: [],
      candidatesCapped: false,
    });
    expect(res.body.data.meta.timingsMs.total).toBeGreaterThanOrEqual(0);
    expect(res.body.data.meta.timingsMs.keyword).toBeGreaterThanOrEqual(0);
  });

  it("applies filters and the topK limit", async () => {
    const tagged = await searchAs(app, ada, {
      query: "ranking",
      mode: "keyword",
      filters: { tags: ["ir"] },
    });
    expect(resultsOf(tagged).map((r) => r.documentId)).toEqual([docs.bm25]);
    const one = await searchAs(app, ada, { query: "keyword ranking", mode: "keyword", topK: 1 });
    expect(resultsOf(one)).toHaveLength(1);
  });

  it("only ever searches the signed-in user's library", async () => {
    const res = await searchAs(app, bob, { query: "fusion sourdough keyword", mode: "keyword" });
    expect(res.status).toBe(200);
    expect(resultsOf(res)).toEqual([]);
  });
});

describe("semantic and hybrid modes when vector search is unavailable", () => {
  it("semantic mode answers 503 with the reason instead of empty results", async () => {
    const res = await searchAs(app, ada, { query: "fusion", mode: "semantic" });
    expect(res.status).toBe(503);
    expect(res.body.error).toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    expect(res.body.error.message).toMatch(/Atlas Vector Search/);
  });

  it("hybrid mode returns keyword results and says semantic search was skipped", async () => {
    const res = await searchAs(app, ada, { query: "rank fusion" });
    expect(res.status).toBe(200);
    expect(res.body.data.meta).toMatchObject({ mode: "hybrid", degraded: ["semantic"] });
    expect(res.body.data.meta.degradedReason).toMatch(/Atlas Vector Search/);
    expect(resultsOf(res).map((r) => r.documentId)).toEqual([docs.rrf]);
    expect(resultsOf(res)[0]?.ranks).toEqual({ keyword: 1 });
  });
});

describe("hybrid fusion", () => {
  it("fuses keyword and semantic ranks with RRF", async () => {
    const semanticApp = buildTestApp({
      search: {
        semantic: fixedSemantic(async () => [
          { chunkId: (await chunkIdsOf(docs.bread))[0] ?? "", documentId: docs.bread },
          { chunkId: (await chunkIdsOf(docs.rrf))[0] ?? "", documentId: docs.rrf },
        ]),
      },
    });
    const res = await searchAs(semanticApp, ada, { query: "rank fusion" });
    expect(res.status).toBe(200);
    const results = resultsOf(res);
    // RRF note: keyword rank 1 + semantic rank 2 beats bread's semantic rank 1 alone.
    expect(results.map((r) => r.documentId)).toEqual([docs.rrf, docs.bread]);
    expect(results[0]?.ranks).toEqual({ keyword: 1, semantic: 2 });
    expect(results[1]?.ranks).toEqual({ semantic: 1 });
    expect(res.body.data.meta.degraded).toEqual([]);
    // Semantic-only results still highlight query words they contain (none here).
    expect(results[1]?.snippet.highlights).toEqual([]);
  });

  it("never shows another user's chunk, even if retrieval returned it", async () => {
    const leaky = buildTestApp({
      search: {
        semantic: fixedSemantic(async () => [
          { chunkId: (await chunkIdsOf(docs.rrf))[0] ?? "", documentId: docs.rrf },
        ]),
      },
    });
    const res = await searchAs(leaky, bob, { query: "fusion", mode: "semantic" });
    expect(res.status).toBe(200);
    expect(resultsOf(res)).toEqual([]);
  });

  it("keeps at most 3 passages per document", async () => {
    const long = Array.from(
      { length: 12 },
      (_, i) => `Paragraph ${String(i)} about fusion and rankings in detail.`,
    ).join("\n\n");
    const many = await indexedNote(app, ada, "Long", long.repeat(20));
    const chunks = await chunkIdsOf(many);
    expect(chunks.length).toBeGreaterThan(3);
    const res = await searchAs(app, ada, { query: "fusion rankings", mode: "keyword", topK: 20 });
    const fromLong = resultsOf(res).filter((r) => r.documentId === many);
    expect(fromLong).toHaveLength(3);
  });
});

describe("search logging", () => {
  it("logs timings and counts but never the query text", async () => {
    const lines: string[] = [];
    const logger = pino(
      { level: "info" },
      new Writable({
        write(chunk: Buffer, _enc, done) {
          lines.push(chunk.toString());
          done();
        },
      }),
    );
    const logged = buildTestApp({ logger });
    await searchAs(logged, ada, { query: "secret-diagnosis-term", mode: "keyword" });
    const all = lines.join("\n");
    expect(all).toContain("Search completed");
    expect(all).not.toContain("secret-diagnosis-term");
  });
});

describe("rate limit", () => {
  it("allows 60 searches a minute per user, then answers 429", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 61; i += 1) {
      statuses.push((await searchAs(app, ada, { query: "fusion", mode: "keyword" })).status);
    }
    expect(statuses.slice(0, 60).every((s) => s === 200)).toBe(true);
    expect(statuses[60]).toBe(429);
    // Bob has his own allowance.
    expect((await searchAs(app, bob, { query: "fusion", mode: "keyword" })).status).toBe(200);
  });
});

describe("GET /api/documents/:id/chunks/:chunkId", () => {
  const passage = (user: Account, documentId: string, chunkId: string) =>
    request(app).get(`/api/documents/${documentId}/chunks/${chunkId}`).set("Cookie", user.cookie);

  it("returns the passage of the user's own document", async () => {
    const [chunkId] = await chunkIdsOf(docs.rrf);
    const res = await passage(ada, docs.rrf, chunkId ?? "");
    expect(res.status).toBe(200);
    expect(res.body.data.chunk).toMatchObject({ id: chunkId, documentId: docs.rrf, chunkIndex: 0 });
    expect(res.body.data.chunk.text).toContain("Reciprocal rank fusion");
  });

  it("answers the same 404 for other users, wrong documents, bad ids and retired chunks", async () => {
    const [chunkId = ""] = await chunkIdsOf(docs.rrf);
    expect((await passage(bob, docs.rrf, chunkId)).status).toBe(404);
    expect((await passage(ada, docs.bread, chunkId)).status).toBe(404);
    expect((await passage(ada, docs.rrf, "not-an-id")).status).toBe(404);
    expect((await passage(ada, docs.rrf, new Types.ObjectId().toString())).status).toBe(404);
    await ChunkModel.updateMany({ documentId: docs.rrf }, { $set: { live: false } });
    expect((await passage(ada, docs.rrf, chunkId)).status).toBe(404);
  });
});
