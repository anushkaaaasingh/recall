/**
 * Provider-agnostic embeddings (ARCHITECTURE §7). Vendor request/response mapping stays
 * inside adapters; the rest of the app only sees this interface.
 */
export interface EmbeddingProvider {
  /** "voyage", "ollama" or "test". Stored with chunks for traceability. */
  readonly name: string;
  /** Model id, stored on every chunk so vectors from different models are never mixed. */
  readonly model: string;
  readonly dimensions: number;
  /** One vector per text, in the same order. Texts are document chunks. */
  embedDocuments(texts: readonly string[]): Promise<number[][]>;
  /** One vector for a search query. */
  embedQuery(text: string): Promise<number[]>;
}

export const EMBEDDING_ERRORS = {
  EMBEDDINGS_NOT_CONFIGURED: {
    retryable: false,
    message: "Search indexing isn't set up on this server yet (no embedding API key).",
  },
  EMBEDDING_AUTH_FAILED: {
    retryable: false,
    message: "The embedding service rejected this server's credentials.",
  },
  EMBEDDING_REQUEST_REJECTED: {
    retryable: false,
    message: "The embedding service couldn't process this text.",
  },
  EMBEDDING_UNAVAILABLE: {
    retryable: true,
    message: "The embedding service is busy or unavailable. Try again later.",
  },
  EMBEDDING_MODEL_MISSING: {
    retryable: false,
    message:
      "The embedding model isn't installed on this computer. Run `ollama pull` for it, then retry.",
  },
  EMBEDDING_BAD_RESPONSE: {
    retryable: false,
    message: "The embedding service returned an unexpected response.",
  },
} as const satisfies Record<string, { retryable: boolean; message: string }>;

export type EmbeddingErrorCode = keyof typeof EMBEDDING_ERRORS;

/**
 * Safe to show users (`userMessage`). Provider response bodies and HTTP details go only into
 * `message` and `cause` for logs; inputs and API keys are never included anywhere.
 */
export class EmbeddingError extends Error {
  readonly code: EmbeddingErrorCode;
  readonly retryable: boolean;
  readonly userMessage: string;

  constructor(code: EmbeddingErrorCode, options?: { cause?: unknown; detail?: string }) {
    const { message, retryable } = EMBEDDING_ERRORS[code];
    super(options?.detail ? `${message} (${options.detail})` : message, { cause: options?.cause });
    this.name = "EmbeddingError";
    this.code = code;
    this.retryable = retryable;
    this.userMessage = message;
  }
}
