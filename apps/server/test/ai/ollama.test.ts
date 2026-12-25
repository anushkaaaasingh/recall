import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ChatError, createChatProvider, type ChatInput } from "../../src/ai/chat";
import { createEmbeddingProvider, EmbeddingError } from "../../src/ai/embeddings";
import { OllamaChatProvider } from "../../src/ai/ollama/chat";
import { embeddingPrefixes, OllamaEmbeddingProvider } from "../../src/ai/ollama/embeddings";

type Seen = { path: string; body: Record<string, unknown> };
let server: Server;
let baseUrl: string;
let seen: Seen[];
let reply: (seen: Seen) => { status: number; body: unknown };

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk: Buffer) => (raw += chunk.toString()));
    req.on("end", () => {
      const entry = { path: req.url ?? "", body: JSON.parse(raw) as Record<string, unknown> };
      seen.push(entry);
      const { status, body } = reply(entry);
      res.writeHead(status, { "content-type": "application/json" });
      res.end(typeof body === "string" ? body : JSON.stringify(body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) =>
    server.close(() => {
      resolve();
    }),
  );
});

beforeEach(() => {
  seen = [];
});

const vectorsFor = (body: Record<string, unknown>, dims: number) => ({
  model: body.model,
  embeddings: (body.input as string[]).map((_, i) => Array.from({ length: dims }, () => i)),
});

describe("OllamaEmbeddingProvider", () => {
  const provider = (dims = 4) =>
    new OllamaEmbeddingProvider({ baseUrl, model: "embeddinggemma", dimensions: dims });

  it("embeds in batches with the model's task prefixes and the configured size", async () => {
    reply = ({ body }) => ({ status: 200, body: vectorsFor(body, 4) });
    const texts = Array.from({ length: 20 }, (_, i) => `chunk ${String(i)}`);
    const vectors = await provider().embedDocuments(texts);
    expect(vectors).toHaveLength(20);
    expect(seen.map((s) => (s.body.input as string[]).length)).toEqual([16, 4]);
    expect(seen[0]?.path).toBe("/api/embed");
    expect(seen[0]?.body).toMatchObject({ model: "embeddinggemma", dimensions: 4, truncate: true });
    expect((seen[0]?.body.input as string[])[0]).toBe("title: none | text: chunk 0");

    await provider().embedQuery("what is bm25");
    expect((seen.at(-1)?.body.input as string[])[0]).toBe(
      "task: search result | query: what is bm25",
    );
  });

  it("knows the prefixes for Qwen3-Embedding and leaves other models alone", () => {
    expect(embeddingPrefixes("qwen3-embedding:0.6b").query).toMatch(/^Instruct: .*\nQuery: $/s);
    expect(embeddingPrefixes("qwen3-embedding:0.6b").document).toBe("");
    expect(embeddingPrefixes("nomic-embed-text")).toEqual({ query: "", document: "" });
  });

  it("refuses vectors of the wrong size instead of storing them", async () => {
    reply = ({ body }) => ({ status: 200, body: vectorsFor(body, 3) });
    await expect(provider(4).embedQuery("x")).rejects.toMatchObject({
      code: "EMBEDDING_BAD_RESPONSE",
    });
  });

  it("maps a missing model, a bad body and an unreachable server to clear errors", async () => {
    reply = () => ({ status: 404, body: { error: 'model "embeddinggemma" not found' } });
    await expect(provider().embedQuery("x")).rejects.toMatchObject({
      code: "EMBEDDING_MODEL_MISSING",
      retryable: false,
    });
    reply = () => ({ status: 200, body: "not json" });
    await expect(provider().embedQuery("x")).rejects.toMatchObject({
      code: "EMBEDDING_REQUEST_REJECTED",
    });
    const offline = new OllamaEmbeddingProvider({
      baseUrl: "http://127.0.0.1:9",
      model: "embeddinggemma",
      dimensions: 4,
    });
    const err = await offline.embedQuery("secret question").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EmbeddingError);
    expect(err).toMatchObject({ code: "EMBEDDING_UNAVAILABLE", retryable: true });
    // Inputs never leak into errors.
    expect((err as Error).message).not.toContain("secret question");
  });

  it("is chosen by EMBEDDING_PROVIDER=ollama", () => {
    const embeddings = createEmbeddingProvider({
      EMBEDDING_PROVIDER: "ollama",
      EMBEDDING_MODEL: "embeddinggemma",
      EMBEDDING_DIMENSIONS: 768,
      VOYAGE_BASE_URL: "https://ai.mongodb.com/v1",
      OLLAMA_URL: baseUrl,
    });
    expect(embeddings).toMatchObject({ name: "ollama", model: "embeddinggemma", dimensions: 768 });
  });
});

describe("OllamaChatProvider", () => {
  const input: ChatInput = {
    system: "Answer only from the sources.",
    messages: [
      {
        role: "user",
        content: '<source id="S1">BM25 ranks by term frequency.</source> What is BM25?',
      },
    ],
  };
  const provider = () =>
    new OllamaChatProvider({
      baseUrl,
      model: "qwen3.5:9b",
      maxTokens: 2000,
      contextTokens: 16384,
      timeoutMs: 10_000,
    });
  const answer = (content: unknown, extra: Record<string, unknown> = {}) => ({
    status: 200,
    body: {
      model: "qwen3.5:9b",
      done: true,
      done_reason: "stop",
      message: {
        role: "assistant",
        content: typeof content === "string" ? content : JSON.stringify(content),
      },
      prompt_eval_count: 812,
      eval_count: 64,
      ...extra,
    },
  });

  it("asks for the answer schema and returns the structured answer with usage", async () => {
    reply = () =>
      answer({
        answer: "BM25 ranks by term frequency [S1].",
        citationIds: ["S1"],
        insufficientEvidence: false,
      });
    const result = await provider().generateAnswer(input);
    expect(result).toEqual({
      answer: "BM25 ranks by term frequency [S1].",
      citationIds: ["S1"],
      insufficientEvidence: false,
      model: "qwen3.5:9b",
      usage: { inputTokens: 812, outputTokens: 64 },
    });
    const body = seen[0]?.body ?? {};
    expect(seen[0]?.path).toBe("/api/chat");
    expect(body).toMatchObject({
      model: "qwen3.5:9b",
      stream: false,
      options: { temperature: 0, num_ctx: 16384, num_predict: 2000 },
    });
    expect(body.format).toMatchObject({
      type: "object",
      required: expect.arrayContaining(["answer", "citationIds", "insufficientEvidence"]),
    });
    const messages = body.messages as { role: string; content: string }[];
    expect(messages[0]?.role).toBe("system");
    expect(messages[0]?.content).toContain("Answer only from the sources.");
    expect(messages[1]).toEqual(input.messages[0]);
  });

  it("never uses cut-off or malformed replies", async () => {
    reply = () => answer({ answer: "partial" }, { done_reason: "length" });
    await expect(provider().generateAnswer(input)).rejects.toMatchObject({
      code: "CHAT_BAD_OUTPUT",
    });
    reply = () => answer("{ not json");
    await expect(provider().generateAnswer(input)).rejects.toMatchObject({
      code: "CHAT_BAD_OUTPUT",
    });
    reply = () => answer({ answer: "no fields" });
    await expect(provider().generateAnswer(input)).rejects.toMatchObject({
      code: "CHAT_BAD_OUTPUT",
    });
  });

  it("tells the user when Ollama isn't running or the model isn't pulled", async () => {
    reply = () => ({
      status: 404,
      body: { error: 'model "qwen3.5:9b" not found, try pulling it first' },
    });
    const missing = await provider()
      .generateAnswer(input)
      .catch((e: unknown) => e);
    expect(missing).toBeInstanceOf(ChatError);
    expect(missing).toMatchObject({ code: "CHAT_MODEL_MISSING", status: 503 });

    const offline = new OllamaChatProvider({
      baseUrl: "http://127.0.0.1:9",
      model: "qwen3.5:9b",
      maxTokens: 100,
      contextTokens: 4096,
      timeoutMs: 5000,
    });
    const err = await offline.generateAnswer(input).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: "CHAT_LOCAL_UNREACHABLE" });
    expect((err as ChatError).userMessage).toMatch(/Start Ollama/);
    expect((err as Error).message).not.toContain("What is BM25");
  });

  it("is chosen by CHAT_PROVIDER=ollama", () => {
    const chat = createChatProvider({
      CHAT_PROVIDER: "ollama",
      CHAT_MODEL: "qwen3.5:9b",
      CHAT_EFFORT: "medium",
      CHAT_MAX_OUTPUT_TOKENS: 8000,
      CHAT_TIMEOUT_MS: 60000,
      OLLAMA_URL: baseUrl,
    });
    expect(chat).toMatchObject({ name: "ollama", model: "qwen3.5:9b" });
  });
});
