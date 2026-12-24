import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { UnrecoverableError } from "bullmq";
import { Types } from "mongoose";
import { pino } from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  EmbeddingError,
  TestEmbeddingProvider,
  type EmbeddingProvider,
} from "../src/ai/embeddings";
import { connectMongo, disconnectMongo } from "../src/db/mongo";
import { ChunkModel } from "../src/modules/chunks/chunk.model";
import {
  CorpusStatsModel,
  getCorpusStats,
  recomputeCorpusStats,
} from "../src/modules/chunks/corpusStats";
import { repairLiveFlags } from "../src/modules/chunks/liveFlags";
import { DocumentModel } from "../src/modules/documents/document.model";
import type { IngestionJobData } from "../src/queue/ingestion";
import type { StorageProvider } from "../src/storage";
import {
  createIngestionProcessor,
  PROCESSING_FAILED,
  type IngestionProcessorDeps,
} from "../src/worker/ingestionProcessor";
import { tempStorage } from "./helpers/app";
import { startTestMongo } from "./helpers/mongo";

const silent = pino({ level: "silent" });
let mongo: Awaited<ReturnType<typeof startTestMongo>>;
let storage: StorageProvider;
let server: Server;
let port: number;
let pages: Record<string, { type: string; body: string | Buffer }>;

const alice = new Types.ObjectId();
const bob = new Types.ObjectId();
const DIMS = 16;
const SMALL_CHUNKS = { targetChars: 200, overlapChars: 40, maxChars: 300 };

const fixture = (name: string) => readFile(new URL(`./fixtures/pdf/${name}.pdf`, import.meta.url));

const ARTICLE = `<!doctype html><html><head><title>Fusion Notes</title>
<link rel="canonical" href="/canonical/fusion"></head><body><article>
<p>Reciprocal Rank Fusion merges a keyword ranking and a vector ranking by summing one over
the rank plus a constant for every list a passage appears in, so no score calibration is needed.</p>
<p>It rewards passages that both retrievers agree on, which makes hybrid search robust.</p>
</article></body></html>`;

beforeAll(async () => {
  mongo = await startTestMongo();
  await connectMongo(mongo.uri, silent);
  await Promise.all([DocumentModel.init(), ChunkModel.init()]);
  server = createServer((req, res) => {
    const page = pages[req.url ?? ""];
    if (!page) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": page.type }).end(page.body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) =>
    server.close(() => {
      resolve();
    }),
  );
  await disconnectMongo();
  await mongo.stop();
});

beforeEach(async () => {
  await Promise.all([
    DocumentModel.deleteMany({}),
    ChunkModel.deleteMany({}),
    CorpusStatsModel.deleteMany({}),
  ]);
  ({ storage } = tempStorage());
  pages = {};
});

function processorWith(overrides: Partial<IngestionProcessorDeps> = {}) {
  return createIngestionProcessor({
    logger: silent,
    storage,
    embeddings: new TestEmbeddingProvider(DIMS),
    chunkOptions: SMALL_CHUNKS,
    fetchOptions: {
      allowAnyPort: true,
      isAllowedAddress: (a) => a === "127.0.0.1",
      resolve: (host) =>
        host === "site.test"
          ? Promise.resolve([{ address: "127.0.0.1", family: 4 }])
          : Promise.reject(new Error("ENOTFOUND")),
    },
    ...overrides,
  });
}

/** An embedding provider that runs `during` before answering, to simulate concurrent changes. */
function embeddingsThat(during: () => Promise<unknown>): EmbeddingProvider {
  const inner = new TestEmbeddingProvider(DIMS);
  return {
    name: "test",
    model: inner.model,
    dimensions: DIMS,
    embedQuery: (t) => inner.embedQuery(t),
    embedDocuments: async (texts) => {
      await during();
      return inner.embedDocuments(texts);
    },
  };
}

const failingEmbeddings = (err: Error): EmbeddingProvider => ({
  name: "test",
  model: "m",
  dimensions: DIMS,
  embedQuery: () => Promise.reject(err),
  embedDocuments: () => Promise.reject(err),
});

function job(
  doc: { _id: Types.ObjectId; userId: Types.ObjectId; activeVersion: number },
  opts: { userId?: Types.ObjectId; attemptsMade?: number; attempts?: number } = {},
) {
  const data: IngestionJobData = {
    documentId: doc._id.toString(),
    userId: (opts.userId ?? doc.userId).toString(),
    version: doc.activeVersion,
  };
  return {
    id: "t",
    data,
    attemptsMade: opts.attemptsMade ?? 0,
    opts: { attempts: opts.attempts ?? 5 },
  };
}

const longText = Array.from(
  { length: 12 },
  (_, i) =>
    `Paragraph ${String(i)} explains hybrid retrieval with BM25 and vectors in some detail.`,
).join("\n\n");

const newNote = (fields: Record<string, unknown> = {}) =>
  DocumentModel.create({
    userId: alice,
    type: "note",
    title: "My note",
    noteText: longText,
    tags: ["ai"],
    ...fields,
  });

async function newPdf(name: string, fields: Record<string, unknown> = {}) {
  const bytes = await fixture(name);
  const key = `users/${alice.toString()}/${randomUUID()}.pdf`;
  await storage.put(key, Readable.from([bytes]), {
    contentType: "application/pdf",
    maxBytes: 10_000_000,
  });
  return DocumentModel.create({
    userId: alice,
    type: "pdf",
    title: name,
    autoTitle: true,
    storageKey: key,
    ...fields,
  });
}

const reload = (id: Types.ObjectId) => DocumentModel.findById(id).lean();
const chunksOf = (id: Types.ObjectId) =>
  ChunkModel.find({ documentId: id }).sort({ ingestVersion: 1, chunkIndex: 1 }).lean();

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error("expected a rejection");
    },
    (e: unknown) => e,
  );
}

describe("successful processing", () => {
  it("turns a note into overlapping, embedded, BM25-ready chunks and marks it ready", async () => {
    const doc = await newNote();
    await expect(processorWith()(job(doc))).resolves.toMatchObject({ outcome: "ready" });

    const after = await reload(doc._id);
    const chunks = await chunksOf(doc._id);
    expect(chunks.length).toBeGreaterThan(3);
    expect(after).toMatchObject({
      status: "ready",
      indexedVersion: 0,
      chunkCount: chunks.length,
      embeddingModel: "recall-test-hash-v1",
    });
    expect(after?.processedAt).toBeInstanceOf(Date);
    expect(after?.processingStage).toBeUndefined();
    expect(after?.processingError).toBeUndefined();

    chunks.forEach((chunk, i) => {
      expect(chunk).toMatchObject({
        userId: alice,
        ingestVersion: 0,
        chunkIndex: i,
        type: "note",
        tags: ["ai"],
      });
      expect(chunk.embedding).toHaveLength(DIMS);
      expect(chunk.length).toBeGreaterThan(0);
      expect(chunk.terms.some((term) => term.t === "hybrid")).toBe(true);
    });
    expect(chunks[1]?.startOffset).toBeLessThan(chunks[0]?.endOffset ?? 0); // overlap
  });

  it("keeps PDF page numbers and replaces a server-chosen title with the PDF's own", async () => {
    const doc = await newPdf("three-pages");
    await processorWith({ chunkOptions: { targetChars: 100, overlapChars: 0, maxChars: 120 } })(
      job(doc),
    );
    const after = await reload(doc._id);
    expect(after).toMatchObject({
      status: "ready",
      pageCount: 3,
      title: "Recall Fixture Document",
    });
    const chunks = await chunksOf(doc._id);
    expect(chunks.length).toBeGreaterThan(1);
    // Every page's sentence sits in a chunk whose page range includes that page.
    const sentences = ["Recall keeps", "Hybrid search combines", "Answers cite"];
    sentences.forEach((sentence, i) => {
      const chunk = chunks.find((c) => c.text.includes(sentence));
      expect(chunk?.pageStart).toBeLessThanOrEqual(i + 1);
      expect(chunk?.pageEnd).toBeGreaterThanOrEqual(i + 1);
    });
    expect(chunks.at(-1)?.pageEnd).toBe(3);
  });

  it("never replaces a title the user typed", async () => {
    const doc = await newPdf("three-pages", { title: "My reading", autoTitle: false });
    await processorWith()(job(doc));
    expect((await reload(doc._id))?.title).toBe("My reading");
  });

  it("fetches a saved link and stores its canonical URL and page title", async () => {
    pages["/post"] = { type: "text/html", body: ARTICLE };
    const sourceUrl = `http://site.test:${String(port)}/post`;
    const doc = await DocumentModel.create({
      userId: alice,
      type: "url",
      title: sourceUrl,
      autoTitle: true,
      sourceUrl,
    });
    await processorWith()(job(doc));
    const after = await reload(doc._id);
    expect(after).toMatchObject({
      status: "ready",
      title: "Fusion Notes",
      canonicalUrl: `http://site.test:${String(port)}/canonical/fusion`,
    });
    expect((await chunksOf(doc._id))[0]?.text).toContain("Reciprocal Rank Fusion");
  });
});

describe("versions and races", () => {
  it("replaces the previous version's chunks only once the new version is ready", async () => {
    const doc = await newNote();
    const run = processorWith();
    await run(job(doc));
    const v0 = await chunksOf(doc._id);

    // The user edits the note: a new version is queued.
    const edited = await DocumentModel.findOneAndUpdate(
      { _id: doc._id },
      {
        $set: { noteText: "Completely new text about vector databases.", status: "queued" },
        $inc: { activeVersion: 1 },
      },
      { returnDocument: "after" },
    ).lean();
    if (!edited) throw new Error("missing");

    let seenDuring:
      { indexedVersion: number | null | undefined; chunkVersions: number[] } | undefined;
    await processorWith({
      embeddings: embeddingsThat(async () => {
        const d = await reload(doc._id);
        const chunks = await chunksOf(doc._id);
        seenDuring = {
          indexedVersion: d?.indexedVersion,
          chunkVersions: [...new Set(chunks.map((c) => c.ingestVersion))],
        };
      }),
    })(job(edited));

    // While v1 was being built, v0 was still the live version.
    expect(seenDuring).toEqual({ indexedVersion: 0, chunkVersions: [0] });
    const after = await reload(doc._id);
    const v1 = await chunksOf(doc._id);
    expect(after).toMatchObject({ status: "ready", indexedVersion: 1, chunkCount: 1 });
    expect(v1.map((c) => c.ingestVersion)).toEqual([1]);
    expect(v1[0]?.text).toContain("vector databases");
    expect(v0.length).toBeGreaterThan(1);
  });

  it("keeps exactly one version live for search, handing over only at the swap", async () => {
    const doc = await newNote();
    await processorWith()(job(doc));
    const liveVersions = async () => [
      ...new Set(
        (await ChunkModel.find({ documentId: doc._id, live: true }).lean()).map(
          (c) => c.ingestVersion,
        ),
      ),
    ];
    expect(await liveVersions()).toEqual([0]);

    const edited = await DocumentModel.findOneAndUpdate(
      { _id: doc._id },
      {
        $set: { noteText: "New text about vector databases.", status: "queued" },
        $inc: { activeVersion: 1 },
      },
      { returnDocument: "after" },
    ).lean();
    if (!edited) throw new Error("missing");
    let liveDuring: number[] = [];
    let notLiveDuring = 0;
    await processorWith({
      embeddings: embeddingsThat(async () => {
        liveDuring = await liveVersions();
        notLiveDuring = await ChunkModel.countDocuments({ documentId: doc._id, live: false });
      }),
    })(job(edited));
    // While v1 was built, v0 stayed searchable and nothing of v1 was (it isn't written yet
    // when embedding runs, so nothing is hidden either).
    expect(liveDuring).toEqual([0]);
    expect(notLiveDuring).toBe(0);
    expect(await liveVersions()).toEqual([1]);
    expect(await ChunkModel.countDocuments({ documentId: doc._id, live: false })).toBe(0);
  });

  it("repairs live flags from each document's indexed version", async () => {
    const doc = await newNote();
    await processorWith()(job(doc));
    const count = await ChunkModel.countDocuments({ documentId: doc._id });
    // Simulate chunks from before the flag existed, a stray old version, and an orphan.
    await ChunkModel.collection.updateMany({ documentId: doc._id }, { $unset: { live: "" } });
    await ChunkModel.collection.insertOne({
      userId: alice,
      documentId: doc._id,
      ingestVersion: 9,
      chunkIndex: 0,
      live: true,
    });
    await ChunkModel.collection.insertOne({
      userId: alice,
      documentId: new Types.ObjectId(),
      ingestVersion: 0,
      chunkIndex: 0,
      live: true,
    });

    const result = await repairLiveFlags();
    expect(result.changed).toBe(count + 2);
    expect(await ChunkModel.countDocuments({ live: true })).toBe(count);
    expect(
      await ChunkModel.countDocuments({ documentId: doc._id, ingestVersion: 0, live: true }),
    ).toBe(count);
    expect((await repairLiveFlags()).changed).toBe(0);
  });

  it("re-running a crashed job never duplicates chunks", async () => {
    const doc = await newNote({ status: "processing", processingStage: "indexing" });
    // Leftovers from a crash mid-write: a partial set for this version.
    await ChunkModel.collection.insertMany([
      { userId: alice, documentId: doc._id, ingestVersion: 0, chunkIndex: 0, text: "stale" },
      { userId: alice, documentId: doc._id, ingestVersion: 0, chunkIndex: 1, text: "stale" },
    ]);
    await processorWith()(job(doc));
    const chunks = await chunksOf(doc._id);
    expect(chunks.every((c) => c.text !== "stale")).toBe(true);
    expect(new Set(chunks.map((c) => c.chunkIndex)).size).toBe(chunks.length);
    expect((await reload(doc._id))?.chunkCount).toBe(chunks.length);
  });

  it("discards its work when the note is edited during processing", async () => {
    const doc = await newNote();
    const result = await processorWith({
      embeddings: embeddingsThat(() =>
        DocumentModel.updateOne(
          { _id: doc._id },
          { $set: { status: "queued", noteText: "new" }, $inc: { activeVersion: 1 } },
        ),
      ),
    })(job(doc));
    expect(result).toEqual({ outcome: "skipped", reason: "stale-version" });
    expect(await chunksOf(doc._id)).toEqual([]);
    // The newer version's state is untouched, ready for its own job.
    expect(await reload(doc._id)).toMatchObject({ status: "queued", activeVersion: 1 });
  });

  it("leaves nothing behind when the item is deleted during processing", async () => {
    const doc = await newNote();
    const result = await processorWith({
      embeddings: embeddingsThat(() => DocumentModel.deleteOne({ _id: doc._id })),
    })(job(doc));
    expect(result).toEqual({ outcome: "skipped", reason: "stale-version" });
    expect(await ChunkModel.countDocuments({ documentId: doc._id })).toBe(0);
  });

  it("skips outdated versions, deleted items and items that are already done", async () => {
    const run = processorWith();
    const stale = await newNote();
    await DocumentModel.updateOne({ _id: stale._id }, { $inc: { activeVersion: 1 } });
    await expect(run(job(stale))).resolves.toEqual({ outcome: "skipped", reason: "stale-version" });

    const gone = await newNote();
    await DocumentModel.deleteOne({ _id: gone._id });
    await expect(run(job(gone))).resolves.toEqual({ outcome: "skipped", reason: "not-found" });

    const done = await newNote({ status: "ready" });
    await expect(run(job(done))).resolves.toEqual({
      outcome: "skipped",
      reason: "not-processable",
    });
    expect(await ChunkModel.countDocuments()).toBe(0);
  });

  it("never touches another user's item", async () => {
    const doc = await newNote();
    await expect(processorWith()(job(doc, { userId: bob }))).resolves.toEqual({
      outcome: "skipped",
      reason: "not-found",
    });
    expect(await reload(doc._id)).toMatchObject({ status: "queued" });
    expect(await ChunkModel.countDocuments()).toBe(0);
  });

  it("fails malformed jobs permanently", async () => {
    await expect(
      processorWith()({
        id: "bad",
        data: { documentId: "nope" } as unknown as IngestionJobData,
        attemptsMade: 0,
        opts: {},
      }),
    ).rejects.toBeInstanceOf(UnrecoverableError);
  });
});

describe("failures", () => {
  it("fails a scanned PDF immediately with a clear reason and no retries", async () => {
    const doc = await newPdf("no-text");
    const err = await rejection(processorWith()(job(doc)));
    expect(err).toBeInstanceOf(UnrecoverableError);
    expect(await reload(doc._id)).toMatchObject({
      status: "failed",
      processingError: { code: "NO_TEXT_FOUND" },
    });
    expect((await reload(doc._id))?.processingError?.message).toMatch(/scanned/);
    expect(await ChunkModel.countDocuments()).toBe(0);
  });

  it("fails a link to a private address without fetching it", async () => {
    const doc = await DocumentModel.create({
      userId: alice,
      type: "url",
      title: "x",
      sourceUrl: "http://169.254.169.254/latest/meta-data/",
    });
    await rejection(processorWith({ fetchOptions: {} })(job(doc)));
    expect(await reload(doc._id)).toMatchObject({
      status: "failed",
      processingError: { code: "URL_BLOCKED" },
    });
  });

  it("retries a busy embedding service, then fails with its reason on the last attempt", async () => {
    const doc = await newNote();
    const run = processorWith({
      embeddings: failingEmbeddings(new EmbeddingError("EMBEDDING_UNAVAILABLE")),
    });

    const first = await rejection(run(job(doc, { attemptsMade: 0, attempts: 3 })));
    expect(first).toBeInstanceOf(EmbeddingError); // BullMQ will retry this
    expect(first).not.toBeInstanceOf(UnrecoverableError);
    expect(await reload(doc._id)).toMatchObject({ status: "processing" });

    const last = await rejection(run(job(doc, { attemptsMade: 2, attempts: 3 })));
    expect(last).toBeInstanceOf(UnrecoverableError);
    expect(await reload(doc._id)).toMatchObject({
      status: "failed",
      processingError: { code: "EMBEDDING_UNAVAILABLE" },
    });
  });

  it("fails clearly when no embedding API key is configured", async () => {
    const doc = await newNote();
    await rejection(
      processorWith({
        embeddings: failingEmbeddings(new EmbeddingError("EMBEDDINGS_NOT_CONFIGURED")),
      })(job(doc)),
    );
    expect(await reload(doc._id)).toMatchObject({
      status: "failed",
      processingError: { code: "EMBEDDINGS_NOT_CONFIGURED" },
    });
  });

  it("shows a generic reason for unexpected errors and never leaks internal details", async () => {
    const doc = await newNote();
    const run = processorWith({
      embeddings: failingEmbeddings(new Error("connect ECONNREFUSED 10.0.0.7:27017 secret-host")),
    });
    await rejection(run(job(doc, { attemptsMade: 4, attempts: 5 })));
    const after = await reload(doc._id);
    expect(after?.processingError).toEqual(PROCESSING_FAILED);
    expect(JSON.stringify(after)).not.toContain("secret-host");
  });

  it("can succeed on a later attempt after a transient failure", async () => {
    const doc = await newNote();
    let calls = 0;
    const flaky = embeddingsThat(() => {
      calls++;
      return calls === 1
        ? Promise.reject(new EmbeddingError("EMBEDDING_UNAVAILABLE"))
        : Promise.resolve();
    });
    const run = processorWith({ embeddings: flaky });
    await rejection(run(job(doc, { attemptsMade: 0 })));
    await expect(run(job(doc, { attemptsMade: 1 }))).resolves.toMatchObject({ outcome: "ready" });
    expect((await reload(doc._id))?.status).toBe("ready");
  });
});

describe("BM25 corpus stats and chunk filter fields", () => {
  const sums = async (userId: Types.ObjectId) => {
    const chunks = await ChunkModel.find({ userId }).lean();
    return { chunkCount: chunks.length, totalLength: chunks.reduce((s, c) => s + c.length, 0) };
  };

  it("adds a newly ready item's chunks and lengths to its owner's stats only", async () => {
    const doc = await newNote();
    await processorWith()(job(doc));
    const expected = await sums(alice);
    expect(expected.chunkCount).toBeGreaterThan(0);
    expect(await getCorpusStats(alice)).toEqual(expected);
    expect(await getCorpusStats(bob)).toEqual({ chunkCount: 0, totalLength: 0 });
  });

  it("replaces, not adds, the counts when an item is reprocessed", async () => {
    const doc = await newNote();
    await processorWith()(job(doc));
    const edited = await DocumentModel.findOneAndUpdate(
      { _id: doc._id },
      {
        $set: { noteText: "Short replacement text.", status: "queued" },
        $inc: { activeVersion: 1 },
      },
      { returnDocument: "after" },
    ).lean();
    if (!edited) throw new Error("missing");
    await processorWith()(job(edited));
    expect(await getCorpusStats(alice)).toEqual(await sums(alice));
    expect((await getCorpusStats(alice)).chunkCount).toBe(1);
  });

  it("can recompute stats from live chunks to repair drift", async () => {
    await processorWith()(job(await newNote()));
    await processorWith()(job(await newNote({ noteText: "Another note about rank fusion." })));
    const correct = await getCorpusStats(alice);
    await CorpusStatsModel.updateOne(
      { userId: alice },
      { $set: { chunkCount: 999, totalLength: 1 } },
    );
    // A leftover chunk from an abandoned version must not be counted.
    const [first] = await DocumentModel.find({ userId: alice }).lean();
    await ChunkModel.collection.insertOne({
      userId: alice,
      documentId: first?._id,
      ingestVersion: 7,
      chunkIndex: 0,
      length: 50,
    });
    expect(await recomputeCorpusStats(alice)).toEqual(correct);
    expect(await getCorpusStats(alice)).toEqual(correct);
  });

  it("copies tag and collection edits made during processing onto the new chunks", async () => {
    const doc = await newNote();
    const collectionId = new Types.ObjectId();
    await processorWith({
      embeddings: embeddingsThat(() =>
        DocumentModel.updateOne(
          { _id: doc._id },
          { $set: { tags: ["edited"], collectionIds: [collectionId] } },
        ),
      ),
    })(job(doc));
    const chunks = await chunksOf(doc._id);
    expect(chunks.length).toBeGreaterThan(0);
    for (const chunk of chunks) {
      expect(chunk.tags).toEqual(["edited"]);
      expect(chunk.collectionIds).toEqual([collectionId]);
    }
  });
});
