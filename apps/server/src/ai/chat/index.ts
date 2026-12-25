import type { Logger } from "pino";
import { AnthropicChatProvider, type ChatEffort } from "./anthropic";
import { OllamaChatProvider } from "../ollama/chat";
import { DEFAULT_OLLAMA_URL } from "../ollama/client";
import { TestChatProvider } from "./testProvider";
import { ChatError, type ChatProvider } from "./types";

export { AnthropicChatProvider, CHAT_EFFORTS, type ChatEffort } from "./anthropic";
export { TestChatProvider } from "./testProvider";
export * from "./types";

export interface ChatEnv {
  CHAT_PROVIDER: "anthropic" | "ollama" | "test";
  CHAT_MODEL: string;
  CHAT_EFFORT: ChatEffort;
  CHAT_MAX_OUTPUT_TOKENS: number;
  CHAT_TIMEOUT_MS: number;
  ANTHROPIC_API_KEY?: string | undefined;
  OLLAMA_URL?: string;
  OLLAMA_NUM_CTX?: number;
}

/** Without a key the API still starts; asking returns a clear CHAT_NOT_CONFIGURED (503). */
class UnconfiguredChatProvider implements ChatProvider {
  readonly name = "unconfigured";
  constructor(readonly model: string) {}
  generateAnswer(): never {
    throw new ChatError("CHAT_NOT_CONFIGURED");
  }
}

export function createChatProvider(env: ChatEnv, logger?: Pick<Logger, "warn">): ChatProvider {
  if (env.CHAT_PROVIDER === "test") return new TestChatProvider();
  if (env.CHAT_PROVIDER === "ollama") {
    return new OllamaChatProvider({
      baseUrl: env.OLLAMA_URL ?? DEFAULT_OLLAMA_URL,
      model: env.CHAT_MODEL,
      maxTokens: env.CHAT_MAX_OUTPUT_TOKENS,
      contextTokens: env.OLLAMA_NUM_CTX ?? 16384,
      timeoutMs: env.CHAT_TIMEOUT_MS,
    });
  }
  if (!env.ANTHROPIC_API_KEY) {
    logger?.warn("ANTHROPIC_API_KEY is not set: questions will get CHAT_NOT_CONFIGURED");
    return new UnconfiguredChatProvider(env.CHAT_MODEL);
  }
  return new AnthropicChatProvider({
    apiKey: env.ANTHROPIC_API_KEY,
    model: env.CHAT_MODEL,
    effort: env.CHAT_EFFORT,
    maxTokens: env.CHAT_MAX_OUTPUT_TOKENS,
    timeoutMs: env.CHAT_TIMEOUT_MS,
  });
}
