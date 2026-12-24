import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import { pino } from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  batchTexts,
  createEmbeddingProvider,
  EmbeddingError,
  parseRetryAfter,
  TestEmbeddingProvider,
  VoyageEmbeddingProvider,
  type EmbeddingErrorCode,
} from "../../src/ai/embeddings";
import { EnvValidationError, loadWorkerEnv } from "../../src/config/env";

const API_KEY = "pa-test-secret-key-0123456789";
const DIMS = 4;

interface Received {
  auth: string | undefined;
  body: {
    input: string[];
    model: string;
    input_type: string;
    output_dimension: number;
    truncation: boolean;
  };
}
type Reply = (req: Received, res: ServerResponse) => void;

let server: Server;
let baseUrl: string;
let received: Received[];
let replies: Reply[];

/** Default reply: a valid response, vectors encode the input position so order can be checked. */
const ok: Reply = (req, res) => {
  const data = req.body.input.map((_, i) => ({
    object: "embedding",
    index: i,
    embedding: [i, 0.5, 0.25, 1],
  }));
  res.writeHead(200, { "content-type": "application/json" });
  res.end(
    JSON.stringify({
      object: "list",
      data: data.reverse(),
      model: req.body.model,
      usage: { total_tokens: 10 },
    }),
  );
};
const status =
  (code: number, headers: Record<string, string> = {}): Reply =>
  (_req, res) => {
    res.writeHead(code, { "content-type": "application/json", ...headers });
    res.end(JSON.stringify({ detail: "Input 'secret chunk text' was rejected" }));
  };
const json =
  (payload: unknown): Reply =>
  (_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(payload));
  };

function provider(
  overrides: Partial<ConstructorParameters<typeof VoyageEmbeddingProvider>[0]> = {},
) {
  const sleeps: number[] = [];
  const instance = new VoyageEmbeddingProvider({
    apiKey: API_KEY,
    model: "voyage-4-lite",
    dimensions: DIMS,
    baseUrl,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    random: () => 0.5,
    ...overrides,
  });
  return { instance, sleeps };
}

async function expectCode(
  promise: Promise<unknown>,
  code: EmbeddingErrorCode,
): Promise<EmbeddingError> {
  const err: unknown = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(EmbeddingError);
  expect((err as EmbeddingError).code).toBe(code);
  return err as EmbeddingError;
}

beforeAll(async () => {
  server = createServer((req: IncomingMessage, res) => {
    let raw = "";
    req.on("data", (chunk: Buffer) => (raw += chunk.toString()));
    req.on("end", () => {
      const entry: Received = {
        auth: req.headers.authorization,
        body: JSON.parse(raw) as Received["body"],
      };
      received.push(entry);
      (replies.shift() ?? ok)(entry, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/v1/`;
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
  received = [];
  replies = [];
});

describe("VoyageEmbeddingProvider", () => {
  it("sends documents with the Voyage request shape and returns vectors in input order", async () => {
    const { instance } = provider();
    const vectors = await instance.embedDocuments(["first", "second", "third"]);
    expect(vectors.map((v) => v[0])).toEqual([0, 1, 2]);
    expect(received).toHaveLength(1);
    expect(received[0]?.auth).toBe(`Bearer ${API_KEY}`);
    expect(received[0]?.body).toEqual({
      input: ["first", "second", "third"],
      model: "voyage-4-lite",
      input_type: "document",
      output_dimension: DIMS,
      truncation: false,
    });
  });

  it("embeds queries with input_type query", async () => {
    const { instance } = provider();
    expect(await instance.embedQuery("what is RRF?")).toHaveLength(DIMS);
    expect(received[0]?.body.input_type).toBe("query");
  });

  it("makes no request for an empty list", async () => {
    expect(await provider().instance.embedDocuments([])).toEqual([]);
    expect(received).toHaveLength(0);
  });

  it("splits large inputs into batches and keeps the overall order", async () => {
    const { instance } = provider({ maxBatchSize: 2 });
    const vectors = await instance.embedDocuments(["a", "b", "c", "d", "e"]);
    expect(received.map((r) => r.body.input)).toEqual([["a", "b"], ["c", "d"], ["e"]]);
    expect(vectors.map((v) => v[0])).toEqual([0, 1, 0, 1, 0]);
  });

  it("retries 429 and 5xx with backoff, then succeeds", async () => {
    replies = [status(503), status(429), status(500)];
    const { instance, sleeps } = provider();
    await expect(instance.embedDocuments(["x"])).resolves.toHaveLength(1);
    expect(received).toHaveLength(4);
    // Full jitter with random() = 0.5: half of 500, 1000, 2000 ms.
    expect(sleeps).toEqual([250, 500, 1000]);
  });

  it("waits as long as Retry-After says", async () => {
    replies = [status(429, { "retry-after": "7" })];
    const { instance, sleeps } = provider();
    await instance.embedDocuments(["x"]);
    expect(sleeps).toEqual([7000]);
  });

  it("gives up after maxRetries with a retryable error", async () => {
    replies = [status(503), status(503), status(503)];
    const { instance, sleeps } = provider({ maxRetries: 2 });
    const err = await expectCode(instance.embedDocuments(["x"]), "EMBEDDING_UNAVAILABLE");
    expect(err.retryable).toBe(true);
    expect(sleeps).toHaveLength(2);
  });

  it("retries network failures and timeouts", async () => {
    replies = [
      (_req, res) => {
        res.socket?.destroy();
      },
    ];
    const { instance } = provider();
    await expect(instance.embedDocuments(["x"])).resolves.toHaveLength(1);

    replies = [
      (_req, res) =>
        setTimeout(() => {
          ok(_req, res);
        }, 500),
    ];
    const timed = provider({ requestTimeoutMs: 100, maxRetries: 0 });
    await expectCode(timed.instance.embedDocuments(["x"]), "EMBEDDING_UNAVAILABLE");
  });

  it.each([
    [401, "EMBEDDING_AUTH_FAILED"],
    [403, "EMBEDDING_AUTH_FAILED"],
    [400, "EMBEDDING_REQUEST_REJECTED"],
  ] as const)("does not retry HTTP %i (%s)", async (code, expected) => {
    replies = [status(code)];
    const { instance, sleeps } = provider();
    const err = await expectCode(instance.embedDocuments(["x"]), expected);
    expect(err.retryable).toBe(false);
    expect(sleeps).toEqual([]);
    expect(received).toHaveLength(1);
  });

  it.each([
    ["wrong dimensions", { data: [{ index: 0, embedding: [1, 2] }] }],
    ["missing vectors", { data: [] }],
    [
      "duplicate index",
      {
        data: [
          { index: 0, embedding: [1, 2, 3, 4] },
          { index: 0, embedding: [1, 2, 3, 4] },
        ],
      },
    ],
    ["not the expected shape", { result: "ok" }],
  ])("rejects a response with %s", async (_name, payload) => {
    replies = [json(payload)];
    await expectCode(provider().instance.embedDocuments(["x"]), "EMBEDDING_BAD_RESPONSE");
  });

  it("never puts the API key or input text in logs or user messages", async () => {
    let logged = "";
    const sink = new Writable({
      write(chunk: Buffer, _enc, done) {
        logged += chunk.toString();
        done();
      },
    });
    replies = [status(503), status(400)];
    const { instance } = provider({ logger: pino({ level: "warn" }, sink) });
    const err = await expectCode(
      instance.embedDocuments(["secret chunk text"]),
      "EMBEDDING_REQUEST_REJECTED",
    );
    expect(logged).toContain("Embedding request failed; retrying");
    for (const text of [logged, err.message, err.userMessage, JSON.stringify(err)]) {
      expect(text).not.toContain(API_KEY);
      expect(text).not.toContain("secret chunk text");
    }
  });
});

describe("batchTexts", () => {
  it("respects both the count and the estimated-token limits", () => {
    expect(batchTexts(["a", "b", "c"], 2, 1000)).toEqual([["a", "b"], ["c"]]);
    const long = "x".repeat(300); // ~101 estimated tokens
    expect(batchTexts([long, long, long], 10, 250)).toEqual([[long, long], [long]]);
  });

  it("puts an oversized single text in its own batch rather than dropping it", () => {
    const huge = "x".repeat(3000);
    expect(batchTexts(["a", huge, "b"], 10, 100)).toEqual([["a"], [huge], ["b"]]);
  });
});

describe("parseRetryAfter", () => {
  it("parses seconds and HTTP dates, and caps long waits", () => {
    expect(parseRetryAfter("3")).toBe(3000);
    expect(
      parseRetryAfter("Thu, 24 Dec 2026 15:00:10 GMT", Date.parse("2026-12-24T15:00:00Z")),
    ).toBe(10_000);
    expect(parseRetryAfter("3600")).toBe(60_000);
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter("soon")).toBeUndefined();
  });
});

describe("TestEmbeddingProvider", () => {
  const cosine = (a: number[], b: number[]) => a.reduce((sum, v, i) => sum + v * (b[i] ?? 0), 0);

  it("is deterministic, normalised and has the configured dimensions", async () => {
    const test = new TestEmbeddingProvider(32);
    const [a] = await test.embedDocuments(["hybrid search with vectors"]);
    const b = await test.embedQuery("hybrid search with vectors");
    expect(a).toEqual(b);
    expect(a).toHaveLength(32);
    expect(Math.hypot(...(a ?? []))).toBeCloseTo(1);
  });

  it("scores texts sharing words higher than unrelated texts", async () => {
    const test = new TestEmbeddingProvider(64);
    const [doc, related, unrelated] = await test.embedDocuments([
      "reciprocal rank fusion merges keyword and vector rankings",
      "rank fusion of keyword rankings",
      "banana bread recipe with walnuts",
    ]);
    expect(cosine(doc ?? [], related ?? [])).toBeGreaterThan(cosine(doc ?? [], unrelated ?? []));
  });
});

describe("createEmbeddingProvider and env", () => {
  const base = { MONGODB_URI: "mongodb://localhost/x", REDIS_URL: "redis://localhost:6379" };

  it("defaults to Voyage voyage-4-lite at 1024 dimensions on the Atlas endpoint", () => {
    const env = loadWorkerEnv(base);
    expect(env).toMatchObject({
      EMBEDDING_PROVIDER: "voyage",
      EMBEDDING_MODEL: "voyage-4-lite",
      EMBEDDING_DIMENSIONS: 1024,
      VOYAGE_BASE_URL: "https://ai.mongodb.com/v1",
    });
  });

  it("fails clearly with EMBEDDINGS_NOT_CONFIGURED when no key is set", async () => {
    const embeddings = createEmbeddingProvider(loadWorkerEnv(base));
    await expectCode(embeddings.embedDocuments(["x"]), "EMBEDDINGS_NOT_CONFIGURED");
    await expectCode(embeddings.embedQuery("x"), "EMBEDDINGS_NOT_CONFIGURED");
  });

  it("builds the Voyage provider when a key is set", () => {
    const embeddings = createEmbeddingProvider(loadWorkerEnv({ ...base, VOYAGE_API_KEY: API_KEY }));
    expect(embeddings).toBeInstanceOf(VoyageEmbeddingProvider);
    expect(embeddings.model).toBe("voyage-4-lite");
  });

  it("refuses the test provider in production", () => {
    expect(() =>
      loadWorkerEnv({
        ...base,
        NODE_ENV: "production",
        STORAGE_DRIVER: "s3",
        S3_ENDPOINT: "https://r2.example.com",
        S3_BUCKET: "b",
        S3_ACCESS_KEY_ID: "k",
        S3_SECRET_ACCESS_KEY: "s",
        EMBEDDING_PROVIDER: "test",
      }),
    ).toThrow(EnvValidationError);
  });

  it("rejects unsupported dimensions and non-https base URLs, without echoing values", () => {
    try {
      loadWorkerEnv({
        ...base,
        EMBEDDING_DIMENSIONS: "1000",
        VOYAGE_BASE_URL: "http://evil.example",
      });
      expect.fail("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(EnvValidationError);
      const message = (err as Error).message;
      expect(message).toContain("EMBEDDING_DIMENSIONS");
      expect(message).toContain("VOYAGE_BASE_URL");
      expect(message).not.toContain("evil.example");
    }
  });
});
