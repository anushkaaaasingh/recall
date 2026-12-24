import { UnrecoverableError } from "bullmq";
import type { Redis } from "ioredis";
import { Types } from "mongoose";
import { pino } from "pino";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connectMongo, disconnectMongo } from "../src/db/mongo";
import { SESSION_COOKIE } from "../src/modules/auth/cookies";
import { Session } from "../src/modules/auth/session.model";
import { User } from "../src/modules/auth/user.model";
import { CollectionModel } from "../src/modules/collections/collection.model";
import { DocumentModel } from "../src/modules/documents/document.model";
import { ChunkModel } from "../src/modules/chunks/chunk.model";
import { CorpusStatsModel, getCorpusStats } from "../src/modules/chunks/corpusStats";
import {
  createIngestionEnqueuer,
  createIngestionQueue,
  type IngestionQueue,
} from "../src/queue/ingestion";
import {
  createStorageCleanupEnqueuer,
  createStorageCleanupProcessor,
  createStorageCleanupQueue,
  type EnqueueStorageCleanup,
  type StorageCleanupQueue,
} from "../src/queue/storageCleanup";
import type { StorageProvider } from "../src/storage";
import { buildTestApp, tempStorage, TEST_ORIGIN } from "./helpers/app";
import { startTestMongo } from "./helpers/mongo";
import { connectTestRedis, deleteKeys, uniquePrefix } from "./helpers/redis";

const silent = pino({ level: "silent" });
let mongo: Awaited<ReturnType<typeof startTestMongo>>;
let redis: Redis;
let queue: IngestionQueue;
let cleanupQueue: StorageCleanupQueue;
const prefix = uniquePrefix();
let storage: StorageProvider;

beforeAll(async () => {
  mongo = await startTestMongo();
  await connectMongo(mongo.uri, silent);
  await Promise.all([User.init(), Session.init(), DocumentModel.init(), CollectionModel.init()]);
  redis = await connectTestRedis();
  queue = createIngestionQueue(redis, prefix);
  cleanupQueue = createStorageCleanupQueue(redis, prefix);
});

afterAll(async () => {
  await Promise.all([queue.close(), cleanupQueue.close()]);
  await deleteKeys(redis, prefix);
  await redis.quit();
  await disconnectMongo();
  await mongo.stop();
});

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Session.deleteMany({}),
    DocumentModel.deleteMany({}),
    CollectionModel.deleteMany({}),
    ChunkModel.collection.deleteMany({}),
    CorpusStatsModel.deleteMany({}),
    queue.obliterate({ force: true }),
    cleanupQueue.obliterate({ force: true }),
  ]);
  ({ storage } = tempStorage());
});

type App = ReturnType<typeof buildTestApp>;

function appWith(overrides: { enqueueStorageCleanup?: EnqueueStorageCleanup } = {}) {
  return buildTestApp({
    documents: {
      storage,
      enqueue: createIngestionEnqueuer(queue),
      enqueueStorageCleanup:
        overrides.enqueueStorageCleanup ?? createStorageCleanupEnqueuer(cleanupQueue),
    },
  });
}

type User = { cookie: string; id: string };

async function signUp(app: App, email: string): Promise<User> {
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

const as = (app: App, user: User) => ({
  get: (path: string) => request(app).get(path).set("Cookie", user.cookie),
  post: (path: string) =>
    request(app).post(path).set("Origin", TEST_ORIGIN).set("Cookie", user.cookie),
  patch: (path: string) =>
    request(app).patch(path).set("Origin", TEST_ORIGIN).set("Cookie", user.cookie),
  delete: (path: string) =>
    request(app).delete(path).set("Origin", TEST_ORIGIN).set("Cookie", user.cookie),
});

async function note(app: App, user: User, body: Record<string, unknown> = {}): Promise<string> {
  const res = await as(app, user)
    .post("/api/documents/notes")
    .send({ title: "Note", text: "body", ...body });
  expect(res.status).toBe(201);
  return res.body.data.document.id as string;
}

const PDF = Buffer.from("%PDF-1.7\n%%EOF\n");

async function pdf(app: App, user: User): Promise<{ id: string; storageKey: string }> {
  const res = await as(app, user).post("/api/documents/upload").attach("file", PDF, "a.pdf");
  expect(res.status).toBe(201);
  const id = res.body.data.document.id as string;
  const stored = await DocumentModel.findById(id).lean();
  return { id, storageKey: stored?.storageKey ?? "" };
}

async function collection(user: User, name = "Papers"): Promise<string> {
  const c = await CollectionModel.create({ userId: user.id, name });
  return c._id.toString();
}

type Item = { id: string; title: string };
const itemsOf = (res: request.Response): Item[] =>
  (res.body as { data: { items: Item[] } }).data.items;
const idsOf = (res: request.Response) => itemsOf(res).map((d) => d.id);

let app: App;
let ada: User;
let bob: User;

beforeEach(async () => {
  app = appWith();
  ada = await signUp(app, "ada@example.com");
  bob = await signUp(app, "bob@example.com");
});

describe("GET /api/documents", () => {
  it("returns an empty first page for a new user", async () => {
    const res = await as(app, ada).get("/api/documents");
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ items: [], page: 1, limit: 20, total: 0 });
  });

  it("lists only the caller's documents, newest first, without note text", async () => {
    const first = await note(app, ada, { title: "First" });
    const second = await note(app, ada, { title: "Second" });
    await note(app, bob, { title: "Bob's" });

    const res = await as(app, ada).get("/api/documents");
    expect(res.body.data.total).toBe(2);
    expect(idsOf(res)).toEqual([second, first]);
    expect(res.text).not.toMatch(/noteText|Bob's|storageKey|userId/);
  });

  it("paginates without repeating or skipping items", async () => {
    const ids = [];
    for (let i = 0; i < 5; i++) ids.push(await note(app, ada, { title: `N${String(i)}` }));

    const seen: string[] = [];
    for (const page of [1, 2, 3]) {
      const res = await as(app, ada).get(`/api/documents?limit=2&page=${String(page)}`);
      expect(res.body.data).toMatchObject({ page, limit: 2, total: 5 });
      seen.push(...idsOf(res));
    }
    expect(seen.sort()).toEqual([...ids].sort());
    const beyond = await as(app, ada).get("/api/documents?limit=2&page=4");
    expect(beyond.body.data.items).toEqual([]);
  });

  it("filters by type, status, tag and collection", async () => {
    const papers = await collection(ada);
    const tagged = await note(app, ada, { tags: ["ML"], collectionIds: [papers] });
    await note(app, ada);
    const { id: pdfId } = await pdf(app, ada);
    await DocumentModel.updateOne({ _id: pdfId }, { status: "failed" });

    const ids = async (qs: string) => idsOf(await as(app, ada).get(`/api/documents?${qs}`));
    expect(await ids("type=pdf")).toEqual([pdfId]);
    expect(await ids("status=failed")).toEqual([pdfId]);
    expect(await ids("tag=ml")).toEqual([tagged]);
    expect(await ids("tag=ML")).toEqual([tagged]);
    expect(await ids(`collectionId=${papers}`)).toEqual([tagged]);
    // Another user's collection id simply matches nothing.
    expect(await ids(`collectionId=${await collection(bob)}`)).toEqual([]);
  });

  it("searches title and description case-insensitively, treating regex characters literally", async () => {
    const cpp = await note(app, ada, { title: "Learning C++ templates" });
    const described = await note(app, ada, { title: "Other" });
    await as(app, ada).patch(`/api/documents/${described}`).send({ description: "about c++" });
    await note(app, ada, { title: "Ccc" });

    const res = await as(app, ada).get(`/api/documents?q=${encodeURIComponent("C++")}`);
    expect(idsOf(res).sort()).toEqual([cpp, described].sort());
    const wildcard = await as(app, ada).get(`/api/documents?q=${encodeURIComponent(".*")}`);
    expect(wildcard.body.data.total).toBe(0);
  });

  it("sorts by title case-insensitively", async () => {
    await note(app, ada, { title: "banana" });
    await note(app, ada, { title: "Apple" });
    await note(app, ada, { title: "cherry" });
    const res = await as(app, ada).get("/api/documents?sortBy=title&sortOrder=asc");
    expect(itemsOf(res).map((d) => d.title)).toEqual(["Apple", "banana", "cherry"]);
  });

  it.each(["limit=500", "page=0", "type=video", "sortBy=password", "unknown=1", "tag=a&tag=b"])(
    "rejects the query %s",
    async (qs) => {
      const res = await as(app, ada).get(`/api/documents?${qs}`);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    },
  );

  it("requires a session", async () => {
    expect((await request(app).get("/api/documents")).status).toBe(401);
  });
});

describe("GET /api/documents/:id", () => {
  it("returns the caller's document including note text", async () => {
    const id = await note(app, ada, { text: "the body" });
    const res = await as(app, ada).get(`/api/documents/${id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.document).toMatchObject({ id, noteText: "the body" });
  });

  it("gives the same 404 for another user's, a missing and a malformed id", async () => {
    const adas = await note(app, ada);
    const bodies = [];
    for (const id of [adas, new Types.ObjectId().toString(), "not-an-id"]) {
      const res = await as(app, bob).get(`/api/documents/${id}`);
      expect(res.status).toBe(404);
      bodies.push(res.body);
    }
    expect(bodies[0]).toEqual(bodies[1]);
    expect(bodies[1]).toEqual(bodies[2]);
  });
});

describe("PATCH /api/documents/:id", () => {
  it("updates metadata without reprocessing", async () => {
    const papers = await collection(ada);
    const id = await note(app, ada, { tags: ["old"] });
    const res = await as(app, ada)
      .patch(`/api/documents/${id}`)
      .send({ title: " New ", description: "Desc", tags: ["A", "b"], collectionIds: [papers] });

    expect(res.status).toBe(200);
    expect(res.body.data.document).toMatchObject({
      title: "New",
      description: "Desc",
      tags: ["a", "b"],
      collectionIds: [papers],
      noteText: "body",
    });
    const stored = await DocumentModel.findById(id).lean();
    expect(stored?.activeVersion).toBe(0);
    expect(await queue.getJobCountByTypes("waiting")).toBe(1); // only the create

    const cleared = await as(app, ada).patch(`/api/documents/${id}`).send({ description: null });
    expect(cleared.body.data.document.description).toBeUndefined();
  });

  it("a typed title replaces a server-chosen one for good", async () => {
    const res = await as(app, ada).post("/api/documents/url").send({ url: "https://example.com/" });
    const id = res.body.data.document.id as string;
    expect((await DocumentModel.findById(id).lean())?.autoTitle).toBe(true);
    await as(app, ada).patch(`/api/documents/${id}`).send({ title: "Mine" });
    expect((await DocumentModel.findById(id).lean())?.autoTitle).toBe(false);
  });

  it("new note text starts a new version and queues it again", async () => {
    const id = await note(app, ada, { text: "v0" });
    await DocumentModel.updateOne(
      { _id: id },
      { processingStage: "awaiting-extraction", processingError: { code: "X", message: "x" } },
    );

    const res = await as(app, ada).patch(`/api/documents/${id}`).send({ noteText: "v1" });
    expect(res.status).toBe(200);
    expect(res.body.data.document).toMatchObject({ noteText: "v1", status: "queued" });
    expect(res.body.data.document.processingStage).toBeUndefined();
    expect(res.body.data.document.processingError).toBeUndefined();
    expect((await DocumentModel.findById(id).lean())?.activeVersion).toBe(1);

    const jobs = await queue.getJobs(["waiting"]);
    expect(jobs.map((j) => j.data.version).sort()).toEqual([0, 1]);

    // Unchanged text is not new content.
    await as(app, ada).patch(`/api/documents/${id}`).send({ noteText: "v1" });
    expect((await DocumentModel.findById(id).lean())?.activeVersion).toBe(1);
  });

  it("rejects note text for non-notes, empty updates and unknown fields", async () => {
    const { id } = await pdf(app, ada);
    const cases = [{ noteText: "x" }, {}, { status: "ready" }, { storageKey: "users/x" }];
    for (const body of cases) {
      const res = await as(app, ada).patch(`/api/documents/${id}`).send(body);
      expect(res.status).toBe(400);
    }
    const stored = await DocumentModel.findById(id).lean();
    expect(stored?.status).toBe("queued");
  });

  it("can't attach another user's collection", async () => {
    const id = await note(app, ada);
    const res = await as(app, ada)
      .patch(`/api/documents/${id}`)
      .send({ collectionIds: [await collection(bob)] });
    expect(res.status).toBe(400);
    expect((await DocumentModel.findById(id).lean())?.collectionIds).toEqual([]);
  });

  it("gives 404 for another user's document and changes nothing", async () => {
    const id = await note(app, ada, { title: "Ada's" });
    const res = await as(app, bob).patch(`/api/documents/${id}`).send({ title: "Hijacked" });
    expect(res.status).toBe(404);
    expect((await DocumentModel.findById(id).lean())?.title).toBe("Ada's");
  });

  it("requires an allowed Origin", async () => {
    const id = await note(app, ada);
    const res = await request(app)
      .patch(`/api/documents/${id}`)
      .set("Origin", "https://evil.example")
      .set("Cookie", ada.cookie)
      .send({ title: "x" });
    expect(res.status).toBe(403);
  });
});

describe("DELETE /api/documents/:id", () => {
  // Raw inserts: these tests only need chunk ownership fields, not full chunks.
  const chunks = () => ChunkModel.collection;

  it("deletes the document and its chunks, and nobody else's", async () => {
    const id = await note(app, ada);
    const keep = await note(app, ada);
    const bobs = await note(app, bob);
    await chunks().insertMany([
      { userId: new Types.ObjectId(ada.id), documentId: new Types.ObjectId(id), chunkIndex: 0 },
      { userId: new Types.ObjectId(ada.id), documentId: new Types.ObjectId(id), chunkIndex: 1 },
      { userId: new Types.ObjectId(ada.id), documentId: new Types.ObjectId(keep), chunkIndex: 0 },
      { userId: new Types.ObjectId(bob.id), documentId: new Types.ObjectId(bobs), chunkIndex: 0 },
    ]);

    const res = await as(app, ada).delete(`/api/documents/${id}`);
    expect(res.status).toBe(204);
    expect((await as(app, ada).get(`/api/documents/${id}`)).status).toBe(404);
    expect(await chunks().countDocuments({ documentId: new Types.ObjectId(id) })).toBe(0);
    expect(await chunks().countDocuments()).toBe(2);
    expect(await DocumentModel.countDocuments()).toBe(2);
  });

  it("queues a cleanup job that deletes the stored PDF", async () => {
    const { id, storageKey } = await pdf(app, ada);
    expect(await storage.exists(storageKey)).toBe(true);

    expect((await as(app, ada).delete(`/api/documents/${id}`)).status).toBe(204);
    const jobs = await cleanupQueue.getJobs(["waiting"]);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.data).toEqual({ userId: ada.id, documentId: id, storageKey });

    // Run the worker's processor on the queued job.
    await createStorageCleanupProcessor(storage, silent)(jobs[0] ?? { data: null });
    expect(await storage.exists(storageKey)).toBe(false);
  });

  it("deletes the file inline when the cleanup queue is unavailable", async () => {
    app = appWith({ enqueueStorageCleanup: () => Promise.reject(new Error("Redis down")) });
    const { id, storageKey } = await pdf(app, ada);
    expect((await as(app, ada).delete(`/api/documents/${id}`)).status).toBe(204);
    expect(await storage.exists(storageKey)).toBe(false);
  });

  it("gives 404 for another user's document and deletes nothing", async () => {
    const { id, storageKey } = await pdf(app, ada);
    const res = await as(app, bob).delete(`/api/documents/${id}`);
    expect(res.status).toBe(404);
    expect(await DocumentModel.exists({ _id: id })).not.toBeNull();
    expect(await storage.exists(storageKey)).toBe(true);
    expect(await cleanupQueue.getJobCountByTypes("waiting")).toBe(0);
  });

  it("requires an allowed Origin", async () => {
    const id = await note(app, ada);
    const res = await request(app)
      .delete(`/api/documents/${id}`)
      .set("Origin", "https://evil.example")
      .set("Cookie", ada.cookie);
    expect(res.status).toBe(403);
    expect(await DocumentModel.exists({ _id: id })).not.toBeNull();
  });
});

describe("storage cleanup processor", () => {
  it("refuses a key outside the job's user prefix, and malformed payloads", async () => {
    const run = createStorageCleanupProcessor(storage, silent);
    const otherUser = new Types.ObjectId().toString();
    await expect(
      run({
        data: {
          userId: ada.id,
          documentId: new Types.ObjectId().toString(),
          storageKey: `users/${otherUser}/0b6c2a1e-5f1d-4c3b-9a7e-2d4f6b8c0e1a.pdf`,
        },
      }),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    await expect(run({ data: { storageKey: "../etc/passwd" } })).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
  });

  it("succeeds when the file is already gone (safe to retry)", async () => {
    const run = createStorageCleanupProcessor(storage, silent);
    await expect(
      run({
        data: {
          userId: ada.id,
          documentId: new Types.ObjectId().toString(),
          storageKey: `users/${ada.id}/0b6c2a1e-5f1d-4c3b-9a7e-2d4f6b8c0e1a.pdf`,
        },
      }),
    ).resolves.toBeUndefined();
  });
});

describe("POST /api/documents/:id/reprocess", () => {
  const fail = (id: string) =>
    DocumentModel.updateOne(
      { _id: id },
      { $set: { status: "failed", processingError: { code: "PROCESSING_FAILED", message: "m" } } },
    );

  it("queues a failed item again as a new version", async () => {
    const id = await note(app, ada);
    await fail(id);
    await queue.obliterate({ force: true });

    const res = await as(app, ada).post(`/api/documents/${id}/reprocess`);
    expect(res.status).toBe(200);
    expect(res.body.data.document).toMatchObject({ id, status: "queued" });
    expect(res.body.data.document.processingError).toBeUndefined();

    const doc = await DocumentModel.findById(id).lean();
    expect(doc?.activeVersion).toBe(1);
    const jobs = await queue.getJobs(["waiting"]);
    expect(jobs.map((j) => j.data)).toEqual([{ documentId: id, userId: ada.id, version: 1 }]);
  });

  it("refuses failures that a retry can't fix", async () => {
    const id = await note(app, ada);
    await DocumentModel.updateOne(
      { _id: id },
      { $set: { status: "failed", processingError: { code: "PDF_ENCRYPTED", message: "m" } } },
    );
    const res = await as(app, ada).post(`/api/documents/${id}/reprocess`);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/Retrying won't help/);
    expect((await DocumentModel.findById(id).lean())?.activeVersion).toBe(0);
  });

  it("refuses items that haven't failed", async () => {
    const id = await note(app, ada);
    const res = await as(app, ada).post(`/api/documents/${id}/reprocess`);
    expect(res.status).toBe(409);
    expect((await DocumentModel.findById(id).lean())?.activeVersion).toBe(0);
  });

  it("starts only one new version when retried twice at once", async () => {
    const id = await note(app, ada);
    await fail(id);
    const results = await Promise.all([
      as(app, ada).post(`/api/documents/${id}/reprocess`),
      as(app, ada).post(`/api/documents/${id}/reprocess`),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await DocumentModel.findById(id).lean())?.activeVersion).toBe(1);
  });

  it("gives 404 for another user's item and leaves it unchanged", async () => {
    const id = await note(app, ada);
    await fail(id);
    expect((await as(app, bob).post(`/api/documents/${id}/reprocess`)).status).toBe(404);
    expect((await DocumentModel.findById(id).lean())?.status).toBe("failed");
  });

  it("marks the item failed again if the queue is down", async () => {
    const down = buildTestApp({
      documents: {
        storage,
        enqueue: () => Promise.reject(new Error("Redis down")),
        enqueueStorageCleanup: () => Promise.resolve(),
      },
    });
    const id = await note(app, ada);
    await fail(id);
    const res = await as(down, ada).post(`/api/documents/${id}/reprocess`);
    expect(res.status).toBe(200);
    expect(res.body.data.document).toMatchObject({
      status: "failed",
      processingError: { code: "QUEUE_UNAVAILABLE" },
    });
  });

  it("limits retries per user", async () => {
    const id = await note(app, ada);
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) {
      statuses.push((await as(app, ada).post(`/api/documents/${id}/reprocess`)).status);
    }
    expect(statuses.slice(0, 30).every((s) => s === 409)).toBe(true);
    expect(statuses[30]).toBe(429);
    // Another user has their own allowance.
    expect((await as(app, bob).post(`/api/documents/${id}/reprocess`)).status).toBe(404);
  });
});

describe("chunk copies of tags, collections and corpus stats", () => {
  const chunk = (userId: string, documentId: string, extra: Record<string, unknown> = {}) => ({
    userId: new Types.ObjectId(userId),
    documentId: new Types.ObjectId(documentId),
    ingestVersion: 0,
    chunkIndex: 0,
    length: 10,
    tags: [],
    collectionIds: [],
    ...extra,
  });

  it("copies tag and collection edits onto the item's chunks only", async () => {
    const id = await note(app, ada);
    const other = await note(app, ada);
    await ChunkModel.collection.insertMany([chunk(ada.id, id), chunk(ada.id, other)]);
    const col = await as(app, ada).post("/api/collections").send({ name: "Reading" });
    const colId = col.body.data.collection.id as string;

    const res = await as(app, ada)
      .patch(`/api/documents/${id}`)
      .send({ tags: ["ml"], collectionIds: [colId] });
    expect(res.status).toBe(200);
    const [edited] = await ChunkModel.find({ documentId: id }).lean();
    expect(edited?.tags).toEqual(["ml"]);
    expect(edited?.collectionIds.map(String)).toEqual([colId]);
    const [untouched] = await ChunkModel.find({ documentId: other }).lean();
    expect(untouched?.tags).toEqual([]);
  });

  it("removes a deleted collection from chunks too", async () => {
    const col = await as(app, ada).post("/api/collections").send({ name: "Temp" });
    const colId = col.body.data.collection.id as string;
    const id = await note(app, ada, { collectionIds: [colId] });
    await ChunkModel.collection.insertOne(
      chunk(ada.id, id, { collectionIds: [new Types.ObjectId(colId)] }),
    );

    expect((await as(app, ada).delete(`/api/collections/${colId}`)).status).toBe(204);
    const [after] = await ChunkModel.find({ documentId: id }).lean();
    expect(after?.collectionIds).toEqual([]);
  });

  it("subtracts a deleted item's live chunks from its owner's stats", async () => {
    const id = await note(app, ada);
    await DocumentModel.updateOne(
      { _id: id },
      { $set: { indexedVersion: 0, chunkCount: 2, indexedLength: 30 } },
    );
    await CorpusStatsModel.create({ userId: ada.id, chunkCount: 5, totalLength: 100 });

    expect((await as(app, ada).delete(`/api/documents/${id}`)).status).toBe(204);
    expect(await getCorpusStats(ada.id)).toEqual({ chunkCount: 3, totalLength: 70 });
  });
});
