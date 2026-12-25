import mongoose, { Types } from "mongoose";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ChatError,
  TestChatProvider,
  type ChatInput,
  type ChatProvider,
  type ChatResult,
} from "../src/ai/chat";
import { TestEmbeddingProvider } from "../src/ai/embeddings";
import { connectMongo, disconnectMongo } from "../src/db/mongo";
import {
  estimateAnswerCost,
  formatAnswerReport,
  runAnswerEval,
  scoreCitations,
} from "../src/eval/answers";
import { costUsd } from "../src/eval/pricing";
import { indexCorpus } from "../src/eval/retrieval";
import { ChunkModel } from "../src/modules/chunks/chunk.model";
import { CorpusStatsModel } from "../src/modules/chunks/corpusStats";
import { DocumentModel } from "../src/modules/documents/document.model";
import { QueryVectorCache } from "../src/search/queryCache";
import { createSemanticSearch } from "../src/search/semantic";
import { tempStorage } from "./helpers/app";
import { startTestMongo } from "./helpers/mongo";

describe("answer scoring", () => {
  it("scores citations against labels, counting each label once", () => {
    expect(scoreCitations(["a1", "x", "a2"], [["a1", "a2"], ["b"]])).toEqual({
      cited: 3,
      citedRelevant: 2,
      labelsCited: 1,
    });
    expect(scoreCitations([], [["a"]])).toEqual({ cited: 0, citedRelevant: 0, labelsCited: 0 });
    expect(scoreCitations(["a", "a"], [["a"]])).toEqual({
      cited: 1,
      citedRelevant: 1,
      labelsCited: 1,
    });
  });

  it("prices usage from the table and refuses to guess unknown models", () => {
    expect(costUsd("claude-opus-5-6", { inputTokens: 1_000_000, outputTokens: 100_000 })).toBe(6);
    expect(costUsd("claude-sonnet-5-6", { inputTokens: 500_000, outputTokens: 0 })).toBe(1);
    expect(costUsd("some-new-model", { inputTokens: 1, outputTokens: 1 })).toBeNull();
  });
});

const silent = pino({ level: "silent" });
let mongo: Awaited<ReturnType<typeof startTestMongo>>;
const userId = new Types.ObjectId();
let indexed: Awaited<ReturnType<typeof indexCorpus>>;
const embeddings = new TestEmbeddingProvider(8);
const semantic = () =>
  createSemanticSearch({
    embeddings,
    cache: new QueryVectorCache(),
    connection: mongoose.connection,
  });

/**
 * A scripted provider with known behaviour: it cites the first source, reports insufficient
 * evidence for the questions listed, and fails with a ChatError for one.
 */
class ScriptedProvider implements ChatProvider {
  readonly name = "scripted";
  readonly model = "claude-sonnet-5-6";
  constructor(
    private readonly insufficientFor: readonly string[],
    private readonly failFor: string,
  ) {}
  generateAnswer(input: ChatInput): Promise<ChatResult> {
    const last = input.messages.at(-1)?.content ?? "";
    if (last.includes(this.failFor)) return Promise.reject(new ChatError("CHAT_UNAVAILABLE"));
    const insufficient = this.insufficientFor.some((q) => last.includes(q));
    return Promise.resolve({
      answer: insufficient ? "Not in the sources." : "An answer [S1].",
      citationIds: insufficient ? [] : ["S1"],
      insufficientEvidence: insufficient,
      model: "claude-sonnet-5-6",
      usage: { inputTokens: 1000, outputTokens: 100 },
    });
  }
}

describe("answer evaluation", () => {
  beforeAll(async () => {
    mongo = await startTestMongo();
    await connectMongo(mongo.uri, silent);
    await Promise.all([DocumentModel.init(), ChunkModel.init(), CorpusStatsModel.init()]);
    indexed = await indexCorpus({
      semantic: semantic(),
      embeddings,
      storage: tempStorage().storage,
      logger: silent,
      userId,
    });
  }, 120_000);

  afterAll(async () => {
    await disconnectMongo();
    await mongo.stop();
  });

  it("runs every question through the answer logic with the test provider (dry run)", async () => {
    const chat = new TestChatProvider();
    const deps = { chat, semantic: semantic(), logger: silent, userId };
    const report = await runAnswerEval(indexed.queries, indexed.labels, deps, chat);

    expect(chat.calls).toHaveLength(40);
    expect(report.questions).toEqual({ answerable: 32, unanswerable: 8 });
    expect(report.errors).toBe(0);
    // The test provider cites everything it is given, so recall can't exceed the context rate.
    expect(report.answerable.citationRecall).toBeLessThanOrEqual(1);
    expect(report.answerable.citationPrecision).toBeGreaterThan(0);
    expect(report.answerable.labelInContextRate).toBeGreaterThan(0.5);
    expect(report.usage.totalCostUsd).toBe(0);
    expect(formatAnswerReport(report)).toContain("NOTE: dry run");
    // No answer text in the report.
    expect(JSON.stringify(report)).not.toContain("Test answer based on");
  }, 60_000);

  it("scores a scripted model: abstentions, failures and cost from reported usage", async () => {
    const unanswerable = indexed.queries.filter((q) => q.relevant.length === 0);
    const answerable = indexed.queries.filter((q) => q.relevant.length > 0);
    const abstainOn = [...unanswerable.slice(0, 6), ...answerable.slice(0, 1)].map(
      (q) => q.question,
    );
    const failOn = answerable[1]?.question ?? "";
    const chat = new ScriptedProvider(abstainOn, failOn);
    const deps = { chat, semantic: semantic(), logger: silent, userId };
    const report = await runAnswerEval(indexed.queries, indexed.labels, deps, chat);

    expect(report.errors).toBe(1);
    expect(report.perQuestion.find((s) => s.id === answerable[1]?.id)?.error).toBe(
      "CHAT_UNAVAILABLE",
    );
    expect(report.unanswerable.insufficientRate).toBeCloseTo(6 / 8);
    expect(report.unanswerable.answered).toEqual(unanswerable.slice(6).map((q) => q.id));
    expect(report.answerable.falseInsufficient).toEqual([answerable[0]?.id]);
    expect(report.answerable.answeredRate).toBeCloseTo(30 / 31);
    // Cost is unknown overall because the failed call may have been billed.
    expect(report.usage.totalCostUsd).toBeNull();
    expect(report.usage.inputTokens).toBe(39 * 1000);
    expect(report.usage.models).toEqual(["claude-sonnet-5-6"]);
  }, 60_000);

  it("estimates cost from the real prompts without calling the model", async () => {
    const chat = new TestChatProvider();
    const deps = { chat, semantic: semantic(), logger: silent, userId };
    const estimate = await estimateAnswerCost(indexed.queries, deps, "claude-opus-5-6", 8000);
    expect(chat.calls).toHaveLength(0);
    expect(estimate.calls).toBe(40);
    expect(estimate.inputTokens).toBeGreaterThan(40 * 500);
    expect(estimate.highUsd).toBeGreaterThan(estimate.lowUsd ?? Infinity);
    const unknown = await estimateAnswerCost(indexed.queries.slice(0, 2), deps, "unknown", 8000);
    expect(unknown.lowUsd).toBeNull();
  }, 60_000);
});
