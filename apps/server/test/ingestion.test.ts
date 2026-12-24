import { Worker } from "bullmq";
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
import { createIngestionProcessor, type IngestionResult } from "../src/worker/ingestionProcessor";
import { TestEmbeddingProvider } from "../src/ai/embeddings";
import { ChunkModel } from "../src/modules/chunks/chunk.model";
import { tempStorage } from "./helpers/app";
import { startTestMongo } from "./helpers/mongo";
import { connectTestRedis, deleteKeys, uniquePrefix } from "./helpers/redis";

const silent = pino({ level: "silent" });
let mongo: Awaited<ReturnType<typeof startTestMongo>>;
let redis: Redis;
let queue: IngestionQueue;
const prefix = uniquePrefix();

const alice = new Types.ObjectId();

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
  await Promise.all([DocumentModel.deleteMany({}), ChunkModel.deleteMany({})]);
  await queue.obliterate({ force: true });
});

const newNote = (userId = alice) =>
  DocumentModel.create({
    userId,
    type: "note",
    title: "n",
    noteText: "A short note about embeddings.",
  });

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

describe("worker end to end", () => {
  it("consumes a queued job from Redis and makes the owner's note searchable", async () => {
    const doc = await newNote();
    const worker = new Worker<IngestionJobData, IngestionResult>(
      INGESTION_QUEUE,
      createIngestionProcessor({
        logger: silent,
        storage: tempStorage().storage,
        embeddings: new TestEmbeddingProvider(8),
      }),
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
    await expect(completed).resolves.toEqual({ outcome: "ready", chunkCount: 1 });
    expect(await DocumentModel.findById(doc._id).lean()).toMatchObject({
      status: "ready",
      indexedVersion: 0,
    });
    expect(await ChunkModel.countDocuments({ documentId: doc._id, userId: alice })).toBe(1);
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
