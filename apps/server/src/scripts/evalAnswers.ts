/**
 * pnpm eval:answers — measures grounded answers on the evaluation set (PHASE6_PLAN Task 6.3).
 *
 * Indexes the corpus like eval:retrieval, then puts all 40 questions through the same answer
 * logic as POST /api/ai/ask. It scores whether answerable questions get answered with citations
 * of the labelled passages, whether the 8 unanswerable ones are reported as insufficient
 * evidence, and the real token usage and cost.
 *
 *   pnpm eval:answers --dry-run   test chat provider, free, checks the harness only
 *   pnpm eval:answers             the configured model. Local (Ollama) models are free and run
 *                                 at once; a paid model shows the estimated cost and asks (D39)
 *   pnpm eval:answers --yes       the same without the question, for a run you've already priced
 *
 * Prints counts, rates and question ids only, never answer text. The JSON report in
 * eval/results/ has per-question scores, not answers.
 */
import { createInterface } from "node:readline/promises";
import { z } from "zod";
import { ChatError, createChatProvider, TestChatProvider } from "../ai/chat";
import { EmbeddingError } from "../ai/embeddings";
import { EnvValidationError, loadEnv } from "../config/env";
import { disconnectMongo } from "../db/mongo";
import { estimateAnswerCost, formatAnswerReport, isLocal, runAnswerEval } from "../eval/answers";
import { indexCorpus } from "../eval/retrieval";
import { setUpEval, writeResult } from "./lib/evalSetup";

async function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(es)?$/i.test((await rl.question(question)).trim());
  } finally {
    rl.close();
  }
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has("--dry-run");
  const env = loadEnv();
  const chat = dryRun ? new TestChatProvider() : createChatProvider(env);
  if (chat.name === "unconfigured") {
    throw new Error("ANTHROPIC_API_KEY isn't set. Add it to .env, or use --dry-run.");
  }

  const { deps } = await setUpEval();
  try {
    console.log("Indexing the corpus…");
    const { queries, labels } = await indexCorpus(deps);
    const answerDeps = {
      chat,
      semantic: deps.semantic,
      logger: deps.logger,
      userId: deps.userId,
      contextTokens: env.CHAT_CONTEXT_TOKENS,
    };

    if (!isLocal(chat)) {
      const estimate = await estimateAnswerCost(
        queries,
        answerDeps,
        chat.model,
        env.CHAT_MAX_OUTPUT_TOKENS,
      );
      const usd = (n: number | null) =>
        n === null ? "unknown (no price for this model)" : `$${n.toFixed(2)}`;
      console.log(
        `\n${String(estimate.calls)} of ${String(queries.length)} questions will call ${chat.model} (effort ${env.CHAT_EFFORT}).`,
      );
      console.log(`Estimated input: about ${String(estimate.inputTokens)} tokens.`);
      console.log(
        `Estimated cost at list prices: ${usd(estimate.lowUsd)} with short answers, up to ${usd(estimate.highUsd)} if every answer used the ${String(env.CHAT_MAX_OUTPUT_TOKENS)}-token cap.`,
      );
      if (!args.has("--yes") && !(await confirm("Run it? (y/N) "))) {
        console.log("Cancelled. Nothing was sent to the model.");
        return;
      }
    }

    console.log("");
    const report = await runAnswerEval(queries, labels, answerDeps, chat, (done, total) => {
      process.stdout.write(`\rAnswered ${String(done)}/${String(total)}`);
    });
    console.log("\n");
    console.log(formatAnswerReport(report));
    const file = writeResult("answers", report.generatedAt, report.chat.model, report);
    console.log("");
    console.log(`Full report: ${file}`);
  } finally {
    await disconnectMongo();
  }
}

main().catch((err: unknown) => {
  if (err instanceof EnvValidationError || err instanceof EmbeddingError)
    console.error(err.message);
  else if (err instanceof ChatError) console.error(`${err.code}: ${err.userMessage}`);
  else if (err instanceof z.ZodError) console.error(err.issues[0]?.message);
  else console.error("Evaluation failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
