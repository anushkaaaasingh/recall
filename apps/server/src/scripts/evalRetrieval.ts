/**
 * pnpm eval:retrieval — measures search quality on the evaluation set (PHASE6_PLAN Task 6.2).
 *
 * It indexes eval/corpus/ into a separate database for a throwaway user, runs the 40 labelled
 * questions in every mode, prints the metrics and writes the full report to eval/results/.
 *
 * Needs EVAL_MONGODB_URI, a database used only for evaluation (its evaluation user's data is
 * replaced on every run). Use Atlas or Atlas Local for semantic and hybrid results; on plain
 * MongoDB only keyword search runs. Cost with Voyage: the corpus is about 250,000 characters
 * (roughly 65,000 tokens) plus 40 short queries, a fraction of a cent at list prices.
 */
import { z } from "zod";
import { EmbeddingError } from "../ai/embeddings";
import { EnvValidationError } from "../config/env";
import { disconnectMongo } from "../db/mongo";
import { formatReport, runRetrievalEval } from "../eval/retrieval";
import { setUpEval, writeResult } from "./lib/evalSetup";

async function main(): Promise<void> {
  const { deps } = await setUpEval();
  try {
    console.log("Indexing the corpus and running 40 questions in 3 modes…");
    const report = await runRetrievalEval(deps);
    console.log("");
    console.log(formatReport(report));
    const file = writeResult("retrieval", report.generatedAt, report.embedding.model, report);
    console.log("");
    console.log(`Full report: ${file}`);
  } finally {
    await disconnectMongo();
  }
}

main().catch((err: unknown) => {
  if (err instanceof EnvValidationError || err instanceof EmbeddingError)
    console.error(err.message);
  else if (err instanceof z.ZodError) console.error(err.issues[0]?.message);
  else console.error("Evaluation failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
