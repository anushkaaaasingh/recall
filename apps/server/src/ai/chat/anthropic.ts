import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import {
  ChatError,
  generatedAnswerSchema,
  type ChatInput,
  type ChatProvider,
  type ChatResult,
} from "./types";

export const CHAT_EFFORTS = ["low", "medium", "high"] as const;
export type ChatEffort = (typeof CHAT_EFFORTS)[number];

/** Routes a declined request to a suitable model inside the same call, by refusal category. */
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export type AnthropicChatOptions = {
  apiKey: string;
  model: string;
  effort: ChatEffort;
  /** Covers thinking and the answer; the prompt keeps answers short. */
  maxTokens: number;
  timeoutMs: number;
  /** For tests: a fetch that never reaches the network. */
  fetch?: typeof fetch;
};

/**
 * Claude via the official SDK (D30): one non-streaming request with structured output (D31, D32).
 * The SDK retries connection errors, 429 and 5xx twice with backoff; anything left is mapped to a
 * ChatError. Thinking is adaptive (the model default) and never returned or stored.
 */
export class AnthropicChatProvider implements ChatProvider {
  readonly name = "anthropic";
  readonly model: string;
  private readonly client: Anthropic;
  private readonly effort: ChatEffort;
  private readonly maxTokens: number;

  constructor(options: AnthropicChatOptions) {
    this.model = options.model;
    this.effort = options.effort;
    this.maxTokens = options.maxTokens;
    this.client = new Anthropic({
      apiKey: options.apiKey,
      timeout: options.timeoutMs,
      maxRetries: 2,
      ...(options.fetch ? { fetch: options.fetch } : {}),
    });
  }

  async generateAnswer(input: ChatInput): Promise<ChatResult> {
    const response = await this.client.beta.messages
      .parse(
        {
          model: this.model,
          max_tokens: this.maxTokens,
          betas: [FALLBACK_BETA],
          fallbacks: "default",
          system: input.system,
          messages: input.messages.map((turn) => ({ role: turn.role, content: turn.content })),
          output_config: {
            effort: this.effort,
            format: betaZodOutputFormat(generatedAnswerSchema),
          },
        },
        input.signal ? { signal: input.signal } : undefined,
      )
      .catch((err: unknown) => {
        throw mapError(err);
      });

    const stop = response.stop_reason as string | null;
    if (stop === "refusal") {
      throw new ChatError("CHAT_REFUSED", response.stop_details?.type ?? undefined);
    }
    if (stop !== "end_turn") {
      // max_tokens, schema_enforcement_failed, pause or anything new: never use partial output.
      throw new ChatError("CHAT_BAD_OUTPUT", `stop_reason ${String(stop)}`);
    }
    const parsed = response.parsed_output;
    if (!parsed) throw new ChatError("CHAT_BAD_OUTPUT", "no structured output");
    return {
      answer: parsed.answer,
      citationIds: parsed.citationIds,
      insufficientEvidence: parsed.insufficientEvidence,
      model: response.model,
      usage: {
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
      },
    };
  }
}

function mapError(err: unknown): unknown {
  if (err instanceof ChatError) return err;
  if (err instanceof Anthropic.APIUserAbortError) return err;
  if (
    err instanceof Anthropic.AuthenticationError ||
    err instanceof Anthropic.PermissionDeniedError
  ) {
    return new ChatError("CHAT_AUTH_FAILED", `status ${String(err.status)}`, { cause: err });
  }
  if (err instanceof Anthropic.RateLimitError) {
    return new ChatError("CHAT_RATE_LIMITED", "status 429", { cause: err });
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return new ChatError("CHAT_UNAVAILABLE", err.name, { cause: err });
  }
  if (err instanceof Anthropic.APIError) {
    const raw: unknown = err.status;
    const status = typeof raw === "number" ? raw : 0;
    if (status >= 500)
      return new ChatError("CHAT_UNAVAILABLE", `status ${String(status)}`, { cause: err });
    return new ChatError("CHAT_REQUEST_REJECTED", `status ${String(status)}`, { cause: err });
  }
  if (err instanceof Anthropic.AnthropicError || err instanceof SyntaxError) {
    // parse() throws when the JSON is cut short or doesn't match the schema.
    return new ChatError("CHAT_BAD_OUTPUT", err.name, { cause: err });
  }
  return err;
}
