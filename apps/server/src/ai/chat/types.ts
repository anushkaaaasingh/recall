import { z } from "zod";

/**
 * Provider-agnostic chat (ARCHITECTURE §7, D30). The rest of the app only sees this interface;
 * vendor request and response mapping stays inside adapters.
 */
export interface ChatProvider {
  /** "anthropic", "ollama" or "test". */
  readonly name: string;
  /** The configured model id. The model that actually answered is in the result. */
  readonly model: string;
  generateAnswer(input: ChatInput): Promise<ChatResult>;
}

export type ChatTurn = { role: "user" | "assistant"; content: string };

export type ChatInput = {
  /** Fixed instructions (Task 5.3). Retrieved passages go in `messages`, marked as data. */
  system: string;
  /** Alternating turns, starting and ending with the user. */
  messages: readonly ChatTurn[];
  signal?: AbortSignal;
};

/** The structured output every provider must return (AI_SEARCH §9, D31). */
export const generatedAnswerSchema = z.object({
  /** The answer, with `[S1]`-style markers after the claims each source supports. */
  answer: z.string(),
  /** Source ids the answer relied on. Validated against the context by the caller. */
  citationIds: z.array(z.string()),
  /** True when the supplied sources don't support an answer. */
  insufficientEvidence: z.boolean(),
});
export type GeneratedAnswer = z.infer<typeof generatedAnswerSchema>;

export type ChatResult = GeneratedAnswer & {
  /** The model that produced this answer (can differ from the configured one after a fallback). */
  model: string;
  usage: { inputTokens: number; outputTokens: number };
};

export const CHAT_ERRORS = {
  CHAT_NOT_CONFIGURED: {
    status: 503,
    message: "Answering questions isn't set up on this server yet (no chat API key).",
  },
  CHAT_AUTH_FAILED: {
    status: 503,
    message: "The answer service rejected this server's credentials.",
  },
  CHAT_RATE_LIMITED: {
    status: 503,
    message: "The answer service is busy right now. Please try again in a minute.",
  },
  CHAT_UNAVAILABLE: {
    status: 503,
    message: "The answer service is unavailable right now. Please try again later.",
  },
  CHAT_REQUEST_REJECTED: {
    status: 502,
    message: "The answer service couldn't process this question.",
  },
  CHAT_LOCAL_UNREACHABLE: {
    status: 503,
    message: "Recall can't reach Ollama on this computer. Start Ollama, then ask again.",
  },
  CHAT_MODEL_MISSING: {
    status: 503,
    message:
      "The answer model isn't installed on this computer. Run `ollama pull` for it, then ask again.",
  },
  CHAT_REFUSED: {
    status: 422,
    message: "Recall couldn't answer this question. Try rephrasing it.",
  },
  CHAT_BAD_OUTPUT: {
    status: 502,
    message: "The answer service returned an incomplete answer. Please try again.",
  },
} as const satisfies Record<string, { status: number; message: string }>;

export type ChatErrorCode = keyof typeof CHAT_ERRORS;

/**
 * `userMessage` is safe to show. Provider details go only into `message` and `cause` for logs;
 * questions, passages, answers and API keys are never included.
 */
export class ChatError extends Error {
  readonly code: ChatErrorCode;
  readonly status: number;
  readonly userMessage: string;

  constructor(code: ChatErrorCode, detail?: string, options?: { cause?: unknown }) {
    super(detail ? `${code}: ${detail}` : code, options);
    this.name = "ChatError";
    this.code = code;
    this.status = CHAT_ERRORS[code].status;
    this.userMessage = CHAT_ERRORS[code].message;
  }
}
