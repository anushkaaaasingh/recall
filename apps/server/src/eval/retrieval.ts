/**
 * The retrieval evaluation (PHASE6_PLAN Task 6.2). Indexes the evaluation corpus for one
 * throwaway user through the real worker pipeline, then runs every labelled question through
 * the same search the app uses, in keyword, semantic and hybrid mode.
 */
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { Readable } from "node:stream";
import type { SearchMode } from "@recall/shared";
import type { Types } from "mongoose";
import type { Logger } from "pino";
import type { EmbeddingProvider } from "../ai/embeddings";
import type { ExtractionLimits } from "../ingestion/extractors";
import { DEFAULT_CHUNK_OPTIONS, type ChunkOptions } from "../ingestion/text";
import { ChunkModel } from "../modules/chunks/chunk.model";
import { CorpusStatsModel } from "../modules/chunks/corpusStats";
import { DocumentModel } from "../modules/documents/document.model";
import { suggestMinScore, type Suggestion } from "../scripts/lib/calibration";
import type { SemanticSearch } from "../search/semantic";
import { runSearch, SearchUnavailableError } from "../search/service";
import { newObjectKey, type StorageProvider } from "../storage/storage";
import { createIngestionProcessor } from "../worker/ingestionProcessor";
import { chunksContaining, EVAL_DIR, loadDataset, type EvalQuery } from "./dataset";
import { mean, ndcgAt, percentile, recallAt, reciprocalRank, labelRanks } from "./metrics";

export const EVAL_TOP_K = 10;
const MODES: readonly SearchMode[] = ["keyword", "semantic", "hybrid"];
const EVAL_HOST = "eval-corpus.test";

export type ModeReport = {
  available: boolean;
  /** Why the mode couldn't run, when it couldn't. */
  reason?: string;
  /** Hybrid only: questions answered from keywords alone because semantic couldn't run. */
  degraded: number;
  recallAt5: number;
  recallAt10: number;
  mrr: number;
  ndcgAt10: number;
  /**
   * Share of answerable questions with a passage from a labelled document in the top 10. Read
   * against Recall@10: a gap means the right document was found but a different passage of it
   * ranked above the labelled one.
   */
  documentHitAt10: number;
  /** Answerable questions with no relevant passage in the top 10. */
  missed: string[];
  latencyMs: { serverP50: number; serverP95: number; wallP50: number; wallP95: number };
};

export type RetrievalReport = {
  generatedAt: string;
  corpus: { commit: string; documents: number; chunks: number };
  embedding: { provider: string; model: string; dimensions: number };
  chunkOptions: ChunkOptions;
  semanticMinScore: number | null;
  topK: number;
  questions: { answerable: number; unanswerable: number };
  modes: Record<SearchMode, ModeReport>;
  /** Top semantic score for each question, to calibrate SEMANTIC_MIN_SCORE on real material. */
  calibration: (Suggestion & { answerable: number[]; unanswerable: number[] }) | null;
  perQuery: {
    id: string;
    mode: SearchMode;
    labelRanks: (number | null)[];
    topScore: number | null;
  }[];
};

export type RetrievalEvalDeps = {
  semantic: SemanticSearch;
  embeddings: EmbeddingProvider;
  storage: StorageProvider;
  logger: Logger;
  /** The throwaway user that owns the evaluation library. Its data is replaced on every run. */
  userId: Types.ObjectId;
  semanticMinScore?: number | undefined;
  chunkOptions?: ChunkOptions;
  limits?: ExtractionLimits;
  /** Waits for the vector index to include the new chunks (Atlas syncs asynchronously). */
  waitForVectorIndex?: (chunkCount: number) => Promise<void>;
  dir?: string;
};

/** Serves the corpus's HTML pages locally, so web pages go through the real URL path. */
async function serveCorpus(dir: string): Promise<{ server: Server; port: number }> {
  const server = createServer((req, res) => {
    const name = path.basename(new URL(req.url ?? "/", "http://x").pathname);
    if (!/^[a-z0-9-]+\.html$/.test(name)) {
      res.writeHead(404).end();
      return;
    }
    readFile(path.join(dir, "corpus", name)).then(
      (body) => res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body),
      () => res.writeHead(404).end(),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, port: (server.address() as AddressInfo).port };
}

/** Replaces the evaluation user's library with the corpus, processed by the real worker code. */
export async function indexCorpus(deps: RetrievalEvalDeps) {
  const dir = deps.dir ?? EVAL_DIR;
  const { manifest, queries } = await loadDataset(dir);
  const { userId } = deps;
  await Promise.all([
    DocumentModel.deleteMany({ userId }),
    ChunkModel.deleteMany({ userId }),
    CorpusStatsModel.deleteMany({ userId }),
  ]);

  const { server, port } = await serveCorpus(dir);
  try {
    const process = createIngestionProcessor({
      logger: deps.logger,
      storage: deps.storage,
      embeddings: deps.embeddings,
      chunkOptions: deps.chunkOptions ?? DEFAULT_CHUNK_OPTIONS,
      ...(deps.limits ? { limits: deps.limits } : {}),
      fetchOptions: {
        allowAnyPort: true,
        isAllowedAddress: (address) => address === "127.0.0.1",
        resolve: (host) =>
          host === EVAL_HOST
            ? Promise.resolve([{ address: "127.0.0.1", family: 4 }])
            : Promise.reject(new Error("ENOTFOUND")),
      },
    });
    const documentIds = new Map<string, string>();
    for (const doc of manifest.documents) {
      const base = { userId, type: doc.type, title: doc.title, status: "queued" as const };
      let created;
      if (doc.type === "note") {
        const noteText = await readFile(path.join(dir, "corpus", doc.file), "utf8");
        created = await DocumentModel.create({ ...base, noteText });
      } else if (doc.type === "url") {
        created = await DocumentModel.create({
          ...base,
          sourceUrl: `http://${EVAL_HOST}:${String(port)}/${doc.file}`,
        });
      } else {
        const key = newObjectKey(userId.toString(), "pdf");
        const bytes = await readFile(path.join(dir, "corpus", doc.file));
        await deps.storage.put(key, Readable.from([bytes]), {
          contentType: "application/pdf",
          maxBytes: 50_000_000,
        });
        created = await DocumentModel.create({
          ...base,
          storageKey: key,
          mimeType: "application/pdf",
        });
      }
      const result = await process({
        id: `eval-${doc.id}`,
        data: { documentId: created._id.toString(), userId: userId.toString(), version: 0 },
        attemptsMade: 0,
        opts: { attempts: 1 },
      });
      if (result.outcome !== "ready") throw new Error(`Indexing ${doc.id} was skipped`);
      documentIds.set(doc.id, created._id.toString());
    }

    // Labels become the chunk ids that contain each anchor.
    const chunks = await ChunkModel.find({ userId, live: true }).select("documentId text").lean();
    const labels = new Map<string, string[][]>();
    const labelDocs = new Map<string, string[]>();
    for (const q of queries) {
      labelDocs.set(
        q.id,
        q.relevant.map((label) => documentIds.get(label.doc) ?? ""),
      );
      labels.set(
        q.id,
        q.relevant.map((label) => {
          const documentId = documentIds.get(label.doc);
          const ids = chunksContaining(
            chunks.filter((c) => c.documentId.toString() === documentId),
            label.anchor,
          ).map((c) => c._id.toString());
          if (ids.length === 0)
            throw new Error(`${q.id}: no chunk contains its anchor in ${label.doc}`);
          return ids;
        }),
      );
    }
    await deps.waitForVectorIndex?.(chunks.length);
    return { manifest, queries, labels, labelDocs, chunkCount: chunks.length };
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) =>
      server.close(() => {
        resolve();
      }),
    );
  }
}

async function runMode(
  mode: SearchMode,
  queries: readonly EvalQuery[],
  labels: Map<string, string[][]>,
  labelDocs: Map<string, string[]>,
  deps: RetrievalEvalDeps,
): Promise<{ report: ModeReport; perQuery: RetrievalReport["perQuery"] }> {
  const server: number[] = [];
  const wall: number[] = [];
  const recall5: number[] = [];
  const recall10: number[] = [];
  const rr: number[] = [];
  const ndcg: number[] = [];
  const docHit: number[] = [];
  const missed: string[] = [];
  const perQuery: RetrievalReport["perQuery"] = [];
  let degraded = 0;

  for (const q of queries) {
    const started = performance.now();
    let response;
    try {
      response = await runSearch(
        deps.userId,
        { query: q.question, mode, topK: EVAL_TOP_K, filters: {} },
        { semantic: deps.semantic, logger: deps.logger },
      );
    } catch (err) {
      if (err instanceof SearchUnavailableError) {
        return {
          report: { ...emptyReport(), available: false, reason: err.userMessage },
          perQuery: [],
        };
      }
      throw err;
    }
    wall.push(performance.now() - started);
    server.push(response.meta.timingsMs.total);
    if (response.meta.degraded.length > 0) degraded += 1;

    const retrieved = response.results.map((r) => r.chunkId);
    const qLabels = labels.get(q.id) ?? [];
    const topScore = response.results[0]?.score ?? null;
    const judgement = { retrieved, labels: qLabels };
    perQuery.push({
      id: q.id,
      mode,
      labelRanks: qLabels.length > 0 ? labelRanks(judgement).map((r) => r ?? null) : [],
      topScore,
    });
    if (qLabels.length === 0) continue;
    recall5.push(recallAt(judgement, 5));
    recall10.push(recallAt(judgement, 10));
    rr.push(reciprocalRank(judgement, EVAL_TOP_K));
    ndcg.push(ndcgAt(judgement, 10));
    const wanted = labelDocs.get(q.id) ?? [];
    docHit.push(response.results.some((r) => wanted.includes(r.documentId)) ? 1 : 0);
    if (recallAt(judgement, 10) === 0) missed.push(q.id);
  }
  return {
    report: {
      available: true,
      degraded,
      recallAt5: mean(recall5),
      recallAt10: mean(recall10),
      mrr: mean(rr),
      ndcgAt10: mean(ndcg),
      documentHitAt10: mean(docHit),
      missed,
      latencyMs: {
        serverP50: percentile(server, 50),
        serverP95: percentile(server, 95),
        wallP50: percentile(wall, 50),
        wallP95: percentile(wall, 95),
      },
    },
    perQuery,
  };
}

function emptyReport(): ModeReport {
  return {
    available: false,
    degraded: 0,
    recallAt5: Number.NaN,
    recallAt10: Number.NaN,
    mrr: Number.NaN,
    ndcgAt10: Number.NaN,
    documentHitAt10: Number.NaN,
    missed: [],
    latencyMs: {
      serverP50: Number.NaN,
      serverP95: Number.NaN,
      wallP50: Number.NaN,
      wallP95: Number.NaN,
    },
  };
}

/**
 * Semantic top scores: for answerable questions, the best-scoring relevant passage found; for
 * unanswerable ones, the best passage of any kind. The gap between them is what
 * SEMANTIC_MIN_SCORE should sit in.
 */
function calibrate(
  perQuery: RetrievalReport["perQuery"],
  queries: readonly EvalQuery[],
): RetrievalReport["calibration"] {
  const semantic = perQuery.filter((p) => p.mode === "semantic");
  const answerable: number[] = [];
  const unanswerable: number[] = [];
  for (const q of queries) {
    const row = semantic.find((p) => p.id === q.id);
    if (!row || row.topScore === null) continue;
    if (q.relevant.length === 0) unanswerable.push(row.topScore);
    // Only questions whose relevant passage ranked first, so the top score is that passage's.
    else if (row.labelRanks.includes(1)) answerable.push(row.topScore);
  }
  if (answerable.length === 0 || unanswerable.length === 0) return null;
  return { ...suggestMinScore(answerable, unanswerable), answerable, unanswerable };
}

export async function runRetrievalEval(deps: RetrievalEvalDeps): Promise<RetrievalReport> {
  const { manifest, queries, labels, labelDocs, chunkCount } = await indexCorpus(deps);
  const modes = {} as Record<SearchMode, ModeReport>;
  const perQuery: RetrievalReport["perQuery"] = [];
  for (const mode of MODES) {
    const result = await runMode(mode, queries, labels, labelDocs, deps);
    modes[mode] = result.report;
    perQuery.push(...result.perQuery);
  }
  const answerable = queries.filter((q) => q.relevant.length > 0).length;
  return {
    generatedAt: new Date().toISOString(),
    corpus: { commit: manifest.commit, documents: manifest.documents.length, chunks: chunkCount },
    embedding: {
      provider: deps.embeddings.name,
      model: deps.embeddings.model,
      dimensions: deps.embeddings.dimensions,
    },
    chunkOptions: deps.chunkOptions ?? DEFAULT_CHUNK_OPTIONS,
    semanticMinScore: deps.semanticMinScore ?? null,
    topK: EVAL_TOP_K,
    questions: { answerable, unanswerable: queries.length - answerable },
    modes,
    // Scores from the test provider's hashed vectors say nothing about a real model's.
    calibration: deps.embeddings.name === "test" ? null : calibrate(perQuery, queries),
    perQuery,
  };
}

/** A fixed-width summary table for the console and the README. */
export function formatReport(report: RetrievalReport): string {
  const pct = (n: number) => (Number.isNaN(n) ? "n/a" : n.toFixed(3));
  const ms = (n: number) => (Number.isNaN(n) ? "n/a" : `${n.toFixed(1)} ms`);
  const lines = [
    `Corpus: ${String(report.corpus.documents)} documents, ${String(report.corpus.chunks)} chunks (MDN @ ${report.corpus.commit.slice(0, 7)})`,
    `Questions: ${String(report.questions.answerable)} answerable, ${String(report.questions.unanswerable)} unanswerable; top ${String(report.topK)}`,
    `Embeddings: ${report.embedding.provider} (${report.embedding.model}, ${String(report.embedding.dimensions)} dims); SEMANTIC_MIN_SCORE=${report.semanticMinScore === null ? "unset" : String(report.semanticMinScore)}`,
    ...(report.embedding.provider === "test"
      ? [
          "NOTE: test embeddings (hashed words, not a model). Semantic and hybrid numbers below don't",
          "measure real meaning search. Run with EMBEDDING_PROVIDER=voyage for those.",
        ]
      : []),
    "",
    "| Mode     | Recall@5 | Recall@10 | MRR   | NDCG@10 | Doc hit@10 | Server p50 | Server p95 | Missed |",
    "| -------- | -------- | --------- | ----- | ------- | ---------- | ---------- | ---------- | ------ |",
  ];
  for (const mode of MODES) {
    const m = report.modes[mode];
    if (!m.available) {
      lines.push(`| ${mode.padEnd(8)} | not available: ${m.reason ?? "unknown"} |`);
      continue;
    }
    lines.push(
      `| ${mode.padEnd(8)} | ${pct(m.recallAt5).padEnd(8)} | ${pct(m.recallAt10).padEnd(9)} | ${pct(m.mrr)} | ${pct(m.ndcgAt10).padEnd(7)} | ${pct(m.documentHitAt10).padEnd(10)} | ${ms(m.latencyMs.serverP50).padEnd(10)} | ${ms(m.latencyMs.serverP95).padEnd(10)} | ${String(m.missed.length).padEnd(6)} |`,
    );
    if (m.degraded > 0)
      lines.push(`  (${mode}: ${String(m.degraded)} questions fell back to keywords)`);
  }
  if (report.calibration) {
    const c = report.calibration;
    lines.push(
      "",
      `Semantic top scores: answerable lowest ${c.lowestRelated.toFixed(3)}, unanswerable highest ${c.highestUnrelated.toFixed(3)} (${c.separated ? "separated" : "overlapping"})`,
      `Suggested SEMANTIC_MIN_SCORE from this corpus: ${c.minScore.toFixed(3)}`,
    );
  }
  return lines.join("\n");
}
