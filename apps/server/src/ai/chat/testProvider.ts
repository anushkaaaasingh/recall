import type { ChatInput, ChatProvider, ChatResult } from "./types";

/**
 * Deterministic stand-in for CI and local runs without a key. It has no understanding of the
 * text: it cites every source in the last user turn (`<source id="S1" …>`) and reports
 * insufficient evidence when there are none. Refused in production (env validation).
 */
export class TestChatProvider implements ChatProvider {
  readonly name = "test";
  readonly model = "recall-test-chat-v1";
  readonly calls: ChatInput[] = [];

  generateAnswer(input: ChatInput): Promise<ChatResult> {
    this.calls.push(input);
    const last = input.messages.at(-1)?.content ?? "";
    const ids = [
      ...new Set([...last.matchAll(/<source id="(S\d+)"/g)].map((m) => m[1] ?? "")),
    ].filter(Boolean);
    const answer =
      ids.length === 0
        ? "The supplied sources don't contain enough information to answer this."
        : `Test answer based on ${ids.map((id) => `[${id}]`).join(" ")}.`;
    return Promise.resolve({
      answer,
      citationIds: ids,
      insufficientEvidence: ids.length === 0,
      model: this.model,
      usage: {
        inputTokens: Math.ceil(last.length / 4),
        outputTokens: Math.ceil(answer.length / 4),
      },
    });
  }
}
