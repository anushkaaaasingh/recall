import { UnrecoverableError, Worker } from "bullmq";
import type { Redis } from "ioredis";
import { Types } from "mongoose";
import { pino } from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connectMongo, disconnectMongo } from "../src/db/mongo";
import { DocumentModel } from "../src/modules/documents/document.model";
import {
  createIngestionQueue,
  enqueueIngestion,
  INGESTION_QUEUE,
  type IngestionJobData,
  type IngestionQueue,
} from "../src/queue/ingestion";
import { isRedisReady } from "../src/queue/redis";
import {
  AWAITING_EXTRACTION,
  createIngestionProcessor,
  type IngestionResult,
} from "../src/worker/ingestionProcessor";
import { startTestMongo } from "./helpers/mongo";
import { connectTestRedis, deleteKeys, uniquePrefix } from "./helpers/redis";

const silent = pino({ level: "silent" });
let mongo: Awaited<ReturnType<typeof startTestMongo>>;
let redis: Redis;
let queue: IngestionQueue;
const prefix = uniquePrefix();

const alice = new Types.ObjectId();
const bob = new Types.ObjectId();

beforeAll(async () => {
  mongo = await startTestMongo();
  await connectMongo(mongo.uri, silent);
  await DocumentModel.init();
  redis = await connectTestRedis();
  queue = createIngestionQueue(redis, prefix);
});

afterAll(async () => {
  await queue.close();
  await deleteKeys(redis, prefix);
  await redis.quit();
  await disconnectMongo();
  await mongo.stop();
});

beforeEach(async () => {
  await DocumentModel.deleteMany({});
  await queue.obliterate({ force: true });
});

const newNote = (userId = alice) =>
  DocumentModel.create({ userId, type: "note", title: "n", noteText: "x" });

const jobFor = (doc: { _id: Types.ObjectId; activeVersion: number }, userId = alice) => ({
  id: "test",
  data: {
    documentId: doc._id.toString(),
    userId: userId.toString(),
    version: doc.activeVersion,
  },
});

describe("enqueueIngestion", () => {
  it("collapses repeat enqueues of the same document version into one job", async () => {
    const data = {
      documentId: new Types.ObjectId().toString(),
      userId: alice.toString(),
      version: 0,
    };
    await enqueueIngestion(queue, data);
    await enqueueIngestion(queue, data);
    await enqueueIngestion(queue, { ...data, version: 1 });
    expect(await queue.getJobCountByTypes("waiting")).toBe(2);
  });

  it("stores only identifiers and retries with exponential backoff", async () => {
    const data = {
      documentId: new Types.ObjectId().toString(),
      userId: alice.toString(),
      version: 0,
    };
    const job = await enqueueIngestion(queue, data);
    expect(job.data).toEqual(data);
    expect(job.opts.attempts).toBe(5);
    expect(job.opts.backoff).toEqual({ type: "exponential", delay: 5000 });
  });

  it("refuses malformed payloads before they reach Redis", async () => {
    await expect(
      enqueueIngestion(queue, { documentId: "x", userId: alice.toString(), version: 0 }),
    ).rejects.toThrow();
    expect(await queue.getJobCountByTypes("waiting")).toBe(0);
  });
});

describe("ingestion processor", () => {
  const process = createIngestionProcessor(silent);

  it("records the honest Week 2 stage and leaves the document queued", async () => {
    const doc = await newNote();
    await expect(process(jobFor(doc))).resolves.toEqual({
      outcome: "recorded",
      stage: AWAITING_EXTRACTION,
    });
    const after = await DocumentModel.findById(doc._id).lean();
    expect(after?.status).toBe("queued");
    expect(after?.processingStage).toBe(AWAITING_EXTRACTION);
  });

  it("never touches a document owned by someone else", async () => {
    const doc = await newNote(alice);
    await expect(process(jobFor(doc, bob))).resolves.toEqual({
      outcome: "skipped",
      reason: "not-found",
    });
    expect((await DocumentModel.findById(doc._id).lean())?.processingStage).toBeUndefined();
  });

  it("skips jobs for an outdated version or a deleted document", async () => {
    const doc = await newNote();
    await DocumentModel.updateOne({ _id: doc._id }, { $inc: { activeVersion: 1 } });
    await expect(process(jobFor(doc))).resolves.toMatchObject({ reason: "stale-version" });

    const gone = await newNote();
    await DocumentModel.deleteOne({ _id: gone._id });
    await expect(process(jobFor(gone))).resolves.toMatchObject({ reason: "not-found" });
  });

  it("does not overwrite documents that are no longer queued", async () => {
    const doc = await DocumentModel.create({
      userId: alice,
      type: "note",
      title: "n",
      noteText: "x",
      status: "failed",
    });
    await expect(process(jobFor(doc))).resolves.toMatchObject({ reason: "not-queued" });
  });

  it("fails malformed jobs permanently instead of retrying", async () => {
    await expect(
      process({ id: "bad", data: { documentId: "nope" } as unknown as IngestionJobData }),
    ).rejects.toBeInstanceOf(UnrecoverableError);
  });
});

describe("worker end to end", () => {
  it("consumes a queued job from Redis and updates the owner's document", async () => {
    const doc = await newNote();
    const worker = new Worker<IngestionJobData, IngestionResult>(
      INGESTION_QUEUE,
      createIngestionProcessor(silent),
      { connection: redis.duplicate(), prefix, concurrency: 1 },
    );
    const completed = new Promise<IngestionResult>((resolve, reject) => {
      worker.on("completed", (_job, result) => {
        resolve(result);
      });
      worker.on("failed", (_job, err) => {
        reject(err);
      });
    });

    await enqueueIngestion(queue, jobFor(doc).data);
    await expect(completed).resolves.toEqual({ outcome: "recorded", stage: AWAITING_EXTRACTION });
    expect((await DocumentModel.findById(doc._id).lean())?.processingStage).toBe(
      AWAITING_EXTRACTION,
    );
    await worker.close();
  });
});

describe("isRedisReady", () => {
  it("is true for a live connection and false once it is closed", async () => {
    const conn = redis.duplicate();
    await conn.ping();
    expect(await isRedisReady(conn)).toBe(true);
    await conn.quit();
    expect(await isRedisReady(conn)).toBe(false);
  });
});
