import { z } from "zod";
import {
  ChatError,
  generatedAnswerSchema,
  type ChatInput,
  type ChatProvider,
  type ChatResult,
} from "../chat/types";
import { OllamaRequestError, ollamaPost } from "./client";

const ANSWER_JSON_SCHEMA = z.toJSONSchema(generatedAnswerSchema);

const chatResponseSchema = z.object({
  model: z.string(),
  done_reason: z.string().optional(),
  message: z.object({ content: z.string() }),
  prompt_eval_count: z.number().optional(),
  eval_count: z.number().optional(),
});

export type OllamaChatOptions = {
  baseUrl: string;
  model: string;
  /** Answer tokens, passed as num_predict. */
  maxTokens: number;
  /** Context window (num_ctx). Ollama's default of 4,096 is too small for Recall's passages. */
  contextTokens: number;
  timeoutMs: number;
};

/**
 * Free, local answers through Ollama's /api/chat, with the same structured output as the
 * Anthropic adapter (D31): the reply must match `generatedAnswerSchema`, and citations are
 * validated by the caller exactly as before.
 */
export class OllamaChatProvider implements ChatProvider {
  readonly name = "ollama";
  readonly model: string;
  private readonly options: OllamaChatOptions;

  constructor(options: OllamaChatOptions) {
    this.model = options.model;
    this.options = options;
  }

  async generateAnswer(input: ChatInput): Promise<ChatResult> {
    let body: unknown;
    try {
      body = await ollamaPost(
        this.options.baseUrl,
        "/api/chat",
        {
          model: this.model,
          stream: false,
          // Ollama's guide recommends repeating the schema in the prompt as well.
          messages: [
            {
              role: "system",
              content: `${input.system}\n\nReply with JSON only, matching this schema:\n${JSON.stringify(ANSWER_JSON_SCHEMA)}`,
            },
            ...input.messages,
          ],
          format: ANSWER_JSON_SCHEMA,
          options: {
            temperature: 0,
            num_ctx: this.options.contextTokens,
            num_predict: this.options.maxTokens,
          },
        },
        { timeoutMs: this.options.timeoutMs, signal: input.signal },
      );
    } catch (err) {
      if (!(err instanceof OllamaRequestError)) throw err;
      const code =
        err.failure === "unreachable"
          ? "CHAT_LOCAL_UNREACHABLE"
          : err.failure === "model-missing"
            ? "CHAT_MODEL_MISSING"
            : err.failure === "timeout"
              ? "CHAT_UNAVAILABLE"
              : "CHAT_REQUEST_REJECTED";
      throw new ChatError(code, err.message, { cause: err });
    }

    const parsed = chatResponseSchema.safeParse(body);
    if (!parsed.success) throw new ChatError("CHAT_BAD_OUTPUT", "unexpected /api/chat body");
    const response = parsed.data;
    // "length" means the answer was cut off: never use partial output.
    if (response.done_reason && response.done_reason !== "stop") {
      throw new ChatError("CHAT_BAD_OUTPUT", `done_reason ${response.done_reason}`);
    }
    let answer;
    try {
      answer = generatedAnswerSchema.parse(JSON.parse(response.message.content));
    } catch (err) {
      throw new ChatError("CHAT_BAD_OUTPUT", "reply doesn't match the answer schema", {
        cause: err,
      });
    }
    return {
      ...answer,
      model: response.model,
      usage: {
        inputTokens: response.prompt_eval_count ?? 0,
        outputTokens: response.eval_count ?? 0,
      },
    };
  }
}
