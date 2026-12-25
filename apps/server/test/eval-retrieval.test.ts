import mongoose, { Types } from "mongoose";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestEmbeddingProvider } from "../src/ai/embeddings";
import { connectMongo, disconnectMongo } from "../src/db/mongo";
import { formatReport, runRetrievalEval } from "../src/eval/retrieval";
import { ChunkModel } from "../src/modules/chunks/chunk.model";
import { CorpusStatsModel } from "../src/modules/chunks/corpusStats";
import { DocumentModel } from "../src/modules/documents/document.model";
import { QueryVectorCache } from "../src/search/queryCache";
import { createSemanticSearch } from "../src/search/semantic";
import { tempStorage } from "./helpers/app";
import { startTestMongo } from "./helpers/mongo";

const silent = pino({ level: "silent" });
let mongo: Awaited<ReturnType<typeof startTestMongo>>;

beforeAll(async () => {
  mongo = await startTestMongo();
  await connectMongo(mongo.uri, silent);
  await Promise.all([DocumentModel.init(), ChunkModel.init(), CorpusStatsModel.init()]);
});

afterAll(async () => {
  await disconnectMongo();
  await mongo.stop();
});

function deps(userId: Types.ObjectId) {
  const embeddings = new TestEmbeddingProvider(8);
  return {
    embeddings,
    semantic: createSemanticSearch({
      embeddings,
      cache: new QueryVectorCache(),
      connection: mongoose.connection,
    }),
    storage: tempStorage().storage,
    logger: silent,
    userId,
  };
}

describe("retrieval evaluation", () => {
  it("indexes the whole corpus through the real pipeline and measures keyword search", async () => {
    const userId = new Types.ObjectId();
    const other = new Types.ObjectId();
    await DocumentModel.create({ userId: other, type: "note", title: "Unrelated", noteText: "x" });

    const report = await runRetrievalEval(deps(userId));

    expect(report.corpus.documents).toBe(27);
    expect(report.corpus.chunks).toBeGreaterThan(27);
    expect(report.questions).toEqual({ answerable: 32, unanswerable: 8 });
    expect(await DocumentModel.countDocuments({ userId, status: "ready" })).toBe(27);
    // Another user's data is untouched by the evaluation's cleanup.
    expect(await DocumentModel.countDocuments({ userId: other })).toBe(1);

    const keyword = report.modes.keyword;
    expect(keyword.available).toBe(true);
    for (const value of [keyword.recallAt5, keyword.recallAt10, keyword.mrr, keyword.ndcgAt10]) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
    expect(keyword.recallAt10).toBeGreaterThanOrEqual(keyword.recallAt5);
    // BM25 should find most labelled passages on this corpus; a sharp drop means a regression.
    expect(keyword.recallAt10).toBeGreaterThan(0.5);
    expect(keyword.latencyMs.serverP95).toBeGreaterThanOrEqual(keyword.latencyMs.serverP50);

    // mongodb-memory-server has no vector search: semantic is reported unavailable, never
    // faked, and hybrid falls back to keywords for every question.
    expect(report.modes.semantic.available).toBe(false);
    expect(report.modes.semantic.reason).toBeTruthy();
    expect(report.modes.hybrid.available).toBe(true);
    expect(report.modes.hybrid.degraded).toBe(40);
    expect(report.calibration).toBeNull();

    const table = formatReport(report);
    expect(table).toContain("| keyword ");
    expect(table).toContain("semantic | not available");
  }, 120_000);

  it("replaces the evaluation user's library on a second run instead of adding to it", async () => {
    const userId = new Types.ObjectId();
    const first = await runRetrievalEval(deps(userId));
    const second = await runRetrievalEval(deps(userId));
    expect(second.corpus.chunks).toBe(first.corpus.chunks);
    expect(await DocumentModel.countDocuments({ userId })).toBe(27);
    expect(second.modes.keyword.recallAt10).toBe(first.modes.keyword.recallAt10);
  }, 180_000);
});
