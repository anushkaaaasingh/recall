/**
 * pnpm smoke:chat — two real calls to the configured answer model, to check the key, model,
 * structured output and grounding before using Ask. It sends fixed sample sources (never user
 * data) and prints only the model, timing, token counts and check results, never the answers.
 *
 * Cost: two short requests; with Claude Opus 5.6 at list prices, about 2–5 cents in total.
 */
import { ChatError, createChatProvider } from "../ai/chat";
import { EnvValidationError, loadEnv } from "../config/env";
import { runChatSmoke } from "./lib/chatSmoke";

async function main(): Promise<void> {
  const env = loadEnv();
  const provider = createChatProvider(env);
  const strict = provider.name !== "test";
  const cases = await runChatSmoke(provider, strict);
  let failed = false;
  for (const c of cases) {
    console.log(`${c.name}:`);
    console.log(
      `  Model:     ${c.model}${c.model !== provider.model ? ` (configured ${provider.model}; a fallback answered)` : ""}`,
    );
    console.log(`  Time:      ${String(c.ms)} ms`);
    console.log(`  Tokens:    ${String(c.inputTokens)} in, ${String(c.outputTokens)} out`);
    console.log(
      `  Evidence:  ${c.insufficientEvidence ? "insufficient" : "sufficient"}, ${String(c.cited)} cited, ${String(c.dropped)} invented id(s) dropped`,
    );
    for (const problem of c.problems) console.log(`  PROBLEM:   ${problem}`);
    failed ||= c.problems.length > 0;
  }
  if (!strict)
    console.log("Note: the test provider has no understanding; behaviour checks are skipped.");
  if (failed) throw new Error("The answer model didn't behave as expected (see PROBLEM lines).");
  console.log("OK");
}

main().catch((err: unknown) => {
  if (err instanceof EnvValidationError) console.error(err.message);
  else if (err instanceof ChatError) console.error(`${err.code}: ${err.userMessage}`);
  else console.error("Chat smoke test failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
