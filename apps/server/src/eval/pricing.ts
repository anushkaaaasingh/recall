/**
 * List prices in US dollars per million tokens, used only to report what an evaluation run
 * cost. Source: Anthropic's model pricing table as of 2026-12-10 (claude.com/pricing). Thinking
 * tokens are billed as output and are included in the output count the API reports.
 */
export const PRICES_PER_MTOK: Readonly<Record<string, { input: number; output: number }>> = {
  "claude-fable-5-2": { input: 8, output: 40 },
  "claude-opus-5-6": { input: 4, output: 20 },
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-opus-5": { input: 5, output: 25 },
  "claude-opus-4-8": { input: 5, output: 25 },
  "claude-sonnet-5-6": { input: 2, output: 10 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-sonnet-5": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  // The test provider is free.
  "recall-test-chat-v1": { input: 0, output: 0 },
};

/** Dollars for this usage, or null when the model's price isn't in the table. */
export function costUsd(
  model: string,
  usage: { inputTokens: number; outputTokens: number },
): number | null {
  const price = PRICES_PER_MTOK[model];
  if (!price) return null;
  return (usage.inputTokens * price.input + usage.outputTokens * price.output) / 1_000_000;
}
