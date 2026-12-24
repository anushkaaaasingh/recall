import type { Logger } from "pino";
import { z } from "zod";
import { EmbeddingError, type EmbeddingProvider } from "./types";

export interface VoyageOptions {
  apiKey: string;
  model: string;
  dimensions: number;
  /** https://ai.mongodb.com/v1 for keys created in MongoDB Atlas; https://api.voyageai.com/v1 for older Voyage keys. */
  baseUrl: string;
  /** Inputs per request. Voyage allows 1,000; smaller batches make each retry cheaper. */
  maxBatchSize?: number;
  /** Rough token budget per request (estimated as characters / 3). Voyage allows 1M for voyage-4-lite. */
  maxBatchTokens?: number;
  /** Retries after the first attempt, for 429, 5xx and network errors. */
  maxRetries?: number;
  requestTimeoutMs?: number;
  /** Injected in tests. */
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  logger?: Pick<Logger, "warn">;
}

const BASE_DELAY_MS = 500;
const MAX_DELAY_MS = 20_000;
const MAX_RETRY_AFTER_MS = 60_000;

const responseSchema = z.object({
  data: z.array(
    z.object({ embedding: z.array(z.number()), index: z.number().int().nonnegative() }),
  ),
});

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Retry-After as seconds or an HTTP date, capped. Undefined if absent or unparseable. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now;
  if (!Number.isFinite(ms) || ms < 0) return undefined;
  return Math.min(ms, MAX_RETRY_AFTER_MS);
}

/** Splits texts into batches under both the count and the estimated-token limits. */
export function batchTexts(
  texts: readonly string[],
  maxSize: number,
  maxTokens: number,
): string[][] {
  const batches: string[][] = [];
  let current: string[] = [];
  let tokens = 0;
  for (const text of texts) {
    const estimate = Math.ceil(text.length / 3) + 1;
    if (current.length > 0 && (current.length >= maxSize || tokens + estimate > maxTokens)) {
      batches.push(current);
      current = [];
      tokens = 0;
    }
    current.push(text);
    tokens += estimate;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

/**
 * Voyage AI embeddings over plain HTTPS (no SDK). Uses input_type "document" or "query",
 * as Voyage recommends for retrieval, and truncation off, so over-long input fails loudly
 * instead of being silently cut.
 */
export class VoyageEmbeddingProvider implements EmbeddingProvider {
  readonly name = "voyage";
  readonly model: string;
  readonly dimensions: number;
  readonly #apiKey: string;
  readonly #endpoint: string;
  readonly #maxBatchSize: number;
  readonly #maxBatchTokens: number;
  readonly #maxRetries: number;
  readonly #timeoutMs: number;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #random: () => number;
  readonly #logger: Pick<Logger, "warn"> | undefined;

  constructor(options: VoyageOptions) {
    this.model = options.model;
    this.dimensions = options.dimensions;
    this.#apiKey = options.apiKey;
    this.#endpoint = `${options.baseUrl.replace(/\/+$/, "")}/embeddings`;
    this.#maxBatchSize = options.maxBatchSize ?? 128;
    this.#maxBatchTokens = options.maxBatchTokens ?? 100_000;
    this.#maxRetries = options.maxRetries ?? 4;
    this.#timeoutMs = options.requestTimeoutMs ?? 30_000;
    this.#sleep = options.sleep ?? defaultSleep;
    this.#random = options.random ?? Math.random;
    this.#logger = options.logger;
  }

  async embedDocuments(texts: readonly string[]): Promise<number[][]> {
    const vectors: number[][] = [];
    for (const batch of batchTexts(texts, this.#maxBatchSize, this.#maxBatchTokens)) {
      vectors.push(...(await this.#embedBatch(batch, "document")));
    }
    return vectors;
  }

  async embedQuery(text: string): Promise<number[]> {
    const [vector] = await this.#embedBatch([text], "query");
    if (!vector) throw new EmbeddingError("EMBEDDING_BAD_RESPONSE", { detail: "no vector" });
    return vector;
  }

  async #embedBatch(texts: string[], inputType: "document" | "query"): Promise<number[][]> {
    if (texts.length === 0) return [];
    const body = JSON.stringify({
      input: texts,
      model: this.model,
      input_type: inputType,
      output_dimension: this.dimensions,
      truncation: false,
    });

    for (let attempt = 0; ; attempt++) {
      let retryAfterMs: number | undefined;
      let failure: EmbeddingError;

      try {
        const response = await fetch(this.#endpoint, {
          method: "POST",
          headers: { authorization: `Bearer ${this.#apiKey}`, "content-type": "application/json" },
          body,
          signal: AbortSignal.timeout(this.#timeoutMs),
        });
        if (response.ok) return this.#parse(await response.json(), texts.length);

        // Drain the body; it is logged by status only, as it can echo input text.
        await response.body?.cancel();
        const status = response.status;
        if (status === 401 || status === 403) {
          throw new EmbeddingError("EMBEDDING_AUTH_FAILED", { detail: `HTTP ${String(status)}` });
        }
        if (status !== 429 && status < 500) {
          throw new EmbeddingError("EMBEDDING_REQUEST_REJECTED", {
            detail: `HTTP ${String(status)}`,
          });
        }
        retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
        failure = new EmbeddingError("EMBEDDING_UNAVAILABLE", { detail: `HTTP ${String(status)}` });
      } catch (err) {
        if (err instanceof EmbeddingError && !err.retryable) throw err;
        failure =
          err instanceof EmbeddingError
            ? err
            : new EmbeddingError("EMBEDDING_UNAVAILABLE", {
                cause: err,
                detail: "network error or timeout",
              });
      }

      if (attempt >= this.#maxRetries) throw failure;
      // Full jitter: a random delay up to the exponential cap, unless the server said when.
      const delayMs =
        retryAfterMs ??
        Math.round(this.#random() * Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** attempt));
      this.#logger?.warn(
        { attempt: attempt + 1, delayMs, reason: failure.message, batchSize: texts.length },
        "Embedding request failed; retrying",
      );
      await this.#sleep(delayMs);
    }
  }

  #parse(json: unknown, expected: number): number[][] {
    const parsed = responseSchema.safeParse(json);
    if (!parsed.success)
      throw new EmbeddingError("EMBEDDING_BAD_RESPONSE", { detail: "invalid JSON shape" });
    const vectors = new Array<number[] | undefined>(expected);
    for (const { index, embedding } of parsed.data.data) {
      if (index >= expected || vectors[index]) {
        throw new EmbeddingError("EMBEDDING_BAD_RESPONSE", { detail: "unexpected index" });
      }
      if (embedding.length !== this.dimensions) {
        throw new EmbeddingError("EMBEDDING_BAD_RESPONSE", {
          detail: `expected ${String(this.dimensions)} dimensions, got ${String(embedding.length)}`,
        });
      }
      vectors[index] = embedding;
    }
    // A plain loop: array methods skip the holes that missing vectors leave.
    const result: number[][] = [];
    for (let i = 0; i < expected; i++) {
      const vector = vectors[i];
      if (!vector)
        throw new EmbeddingError("EMBEDDING_BAD_RESPONSE", { detail: "missing vectors" });
      result.push(vector);
    }
    return result;
  }
}
