import type { Logger } from "pino";
import { DEFAULT_OLLAMA_URL } from "../ollama/client";
import { OllamaEmbeddingProvider } from "../ollama/embeddings";
import { TestEmbeddingProvider } from "./testProvider";
import { EmbeddingError, type EmbeddingProvider } from "./types";
import { VoyageEmbeddingProvider } from "./voyage";

export { TestEmbeddingProvider } from "./testProvider";
export {
  EMBEDDING_ERRORS,
  EmbeddingError,
  type EmbeddingErrorCode,
  type EmbeddingProvider,
} from "./types";
export { batchTexts, parseRetryAfter, VoyageEmbeddingProvider } from "./voyage";

export interface EmbeddingEnv {
  EMBEDDING_PROVIDER: "voyage" | "ollama" | "test";
  EMBEDDING_MODEL: string;
  EMBEDDING_DIMENSIONS: number;
  VOYAGE_API_KEY?: string | undefined;
  VOYAGE_BASE_URL: string;
  OLLAMA_URL?: string;
}

/**
 * Stands in when no API key is configured (D19): the app still starts, and items fail with a
 * clear EMBEDDINGS_NOT_CONFIGURED reason instead of getting meaningless vectors.
 */
class UnconfiguredEmbeddingProvider implements EmbeddingProvider {
  readonly name = "unconfigured";
  constructor(
    readonly model: string,
    readonly dimensions: number,
  ) {}
  embedDocuments(): Promise<number[][]> {
    return Promise.reject(new EmbeddingError("EMBEDDINGS_NOT_CONFIGURED"));
  }
  embedQuery(): Promise<number[]> {
    return Promise.reject(new EmbeddingError("EMBEDDINGS_NOT_CONFIGURED"));
  }
}

export function createEmbeddingProvider(
  env: EmbeddingEnv,
  logger?: Pick<Logger, "warn">,
): EmbeddingProvider {
  if (env.EMBEDDING_PROVIDER === "test") return new TestEmbeddingProvider(env.EMBEDDING_DIMENSIONS);
  if (env.EMBEDDING_PROVIDER === "ollama") {
    return new OllamaEmbeddingProvider({
      baseUrl: env.OLLAMA_URL ?? DEFAULT_OLLAMA_URL,
      model: env.EMBEDDING_MODEL,
      dimensions: env.EMBEDDING_DIMENSIONS,
    });
  }
  if (!env.VOYAGE_API_KEY) {
    logger?.warn("VOYAGE_API_KEY is not set: items will fail with EMBEDDINGS_NOT_CONFIGURED");
    return new UnconfiguredEmbeddingProvider(env.EMBEDDING_MODEL, env.EMBEDDING_DIMENSIONS);
  }
  return new VoyageEmbeddingProvider({
    apiKey: env.VOYAGE_API_KEY,
    model: env.EMBEDDING_MODEL,
    dimensions: env.EMBEDDING_DIMENSIONS,
    baseUrl: env.VOYAGE_BASE_URL,
    ...(logger ? { logger } : {}),
  });
}
