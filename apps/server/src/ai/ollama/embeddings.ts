import { z } from "zod";
import { EmbeddingError, type EmbeddingProvider } from "../embeddings/types";
import { OllamaRequestError, ollamaPost } from "./client";

/** Texts per request; small batches keep a slow local model from hitting the timeout. */
const BATCH_SIZE = 16;

const embedResponseSchema = z.object({ embeddings: z.array(z.array(z.number())) });

/**
 * Task prefixes the model cards ask for: retrieval quality drops noticeably without them.
 * Other models get the text as is.
 */
export function embeddingPrefixes(model: string): { query: string; document: string } {
  const name = model.toLowerCase();
  if (name.startsWith("embeddinggemma")) {
    return { query: "task: search result | query: ", document: "title: none | text: " };
  }
  if (name.startsWith("qwen3-embedding")) {
    return {
      query:
        "Instruct: Given a question, retrieve passages from the user's notes and documents that answer it\nQuery: ",
      document: "",
    };
  }
  return { query: "", document: "" };
}

export type OllamaEmbeddingOptions = {
  baseUrl: string;
  model: string;
  dimensions: number;
  timeoutMs?: number;
};

/** Free, local embeddings through Ollama's /api/embed. */
export class OllamaEmbeddingProvider implements EmbeddingProvider {
  readonly name = "ollama";
  readonly model: string;
  readonly dimensions: number;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly prefixes: { query: string; document: string };

  constructor({ baseUrl, model, dimensions, timeoutMs = 120_000 }: OllamaEmbeddingOptions) {
    this.baseUrl = baseUrl;
    this.model = model;
    this.dimensions = dimensions;
    this.timeoutMs = timeoutMs;
    this.prefixes = embeddingPrefixes(model);
  }

  async embedDocuments(texts: readonly string[]): Promise<number[][]> {
    const vectors: number[][] = [];
    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
      const batch = texts.slice(i, i + BATCH_SIZE).map((t) => this.prefixes.document + t);
      vectors.push(...(await this.embed(batch)));
    }
    return vectors;
  }

  async embedQuery(text: string): Promise<number[]> {
    const [vector] = await this.embed([this.prefixes.query + text]);
    if (!vector) throw new EmbeddingError("EMBEDDING_BAD_RESPONSE", { detail: "no vector" });
    return vector;
  }

  private async embed(input: string[]): Promise<number[][]> {
    let body: unknown;
    try {
      body = await ollamaPost(
        this.baseUrl,
        "/api/embed",
        { model: this.model, input, dimensions: this.dimensions, truncate: true },
        { timeoutMs: this.timeoutMs },
      );
    } catch (err) {
      if (!(err instanceof OllamaRequestError)) throw err;
      throw new EmbeddingError(
        err.failure === "model-missing"
          ? "EMBEDDING_MODEL_MISSING"
          : err.failure === "http"
            ? "EMBEDDING_REQUEST_REJECTED"
            : "EMBEDDING_UNAVAILABLE",
        { cause: err, detail: err.message },
      );
    }
    const parsed = embedResponseSchema.safeParse(body);
    if (!parsed.success || parsed.data.embeddings.length !== input.length) {
      throw new EmbeddingError("EMBEDDING_BAD_RESPONSE", { detail: "unexpected /api/embed body" });
    }
    for (const vector of parsed.data.embeddings) {
      if (vector.length !== this.dimensions) {
        // The model can't produce the configured size: vectors must never be mixed or padded.
        throw new EmbeddingError("EMBEDDING_BAD_RESPONSE", {
          detail: `got ${String(vector.length)} dimensions, EMBEDDING_DIMENSIONS is ${String(this.dimensions)}`,
        });
      }
    }
    return parsed.data.embeddings;
  }
}
