import { describe, expect, it } from "vitest";
import { EnvValidationError, loadEnv, loadWorkerEnv } from "../src/config/env";

/** Production requires S3 storage and a signup rule; these complete it so other rules can be tested alone. */
const prodStorage = {
  SIGNUP_OPEN: "true",
  STORAGE_DRIVER: "s3",
  S3_ENDPOINT: "https://account.r2.cloudflarestorage.com",
  S3_BUCKET: "recall",
  S3_ACCESS_KEY_ID: "id",
  S3_SECRET_ACCESS_KEY: "secret",
};

const base = {
  CLIENT_ORIGIN: "http://localhost:5173",
  MONGODB_URI: "mongodb://localhost:27017/recall",
  REDIS_URL: "redis://localhost:6379",
};

function problemsFor(source: NodeJS.ProcessEnv): string[] {
  try {
    loadEnv(source);
  } catch (err) {
    if (err instanceof EnvValidationError) return err.problems;
    throw err;
  }
  throw new Error("Expected loadEnv to throw");
}

describe("loadEnv", () => {
  it("applies defaults to a minimal valid environment", () => {
    expect(loadEnv(base)).toEqual({
      NODE_ENV: "development",
      PORT: 4000,
      CLIENT_ORIGIN: ["http://localhost:5173"],
      MONGODB_URI: base.MONGODB_URI,
      REDIS_URL: base.REDIS_URL,
      LOG_LEVEL: "info",
      TRUST_PROXY: false,
      SESSION_TTL_DAYS: 7,
      COOKIE_SECURE: true,
      AUTH_RATE_LIMIT_MAX: 10,
      AUTH_RATE_LIMIT_WINDOW_MINUTES: 15,
      MAX_UPLOAD_MB: 25,
      SIGNUP_OPEN: false,
      ASK_DAILY_LIMIT: 100,
      OLLAMA_URL: "http://127.0.0.1:11434",
      OLLAMA_NUM_CTX: 16384,
      CHAT_CONTEXT_TOKENS: 6000,
      STORAGE_DRIVER: "local",
      STORAGE_LOCAL_DIR: ".data/uploads",
      S3_REGION: "auto",
      S3_FORCE_PATH_STYLE: false,
      EMBEDDING_PROVIDER: "voyage",
      EMBEDDING_MODEL: "voyage-4-lite",
      EMBEDDING_DIMENSIONS: 1024,
      VOYAGE_BASE_URL: "https://ai.mongodb.com/v1",
      CHAT_PROVIDER: "anthropic",
      CHAT_MODEL: "claude-opus-5-6",
      CHAT_EFFORT: "medium",
      CHAT_MAX_OUTPUT_TOKENS: 8000,
      CHAT_TIMEOUT_MS: 60000,
    });
  });

  it("validates chat settings and refuses the test chat provider in production", () => {
    const problems = problemsFor({
      ...base,
      CHAT_PROVIDER: "openai",
      CHAT_EFFORT: "max",
      CHAT_MAX_OUTPUT_TOKENS: "50",
    });
    expect(problems.map((p) => p.split(":")[0]).sort()).toEqual([
      "CHAT_EFFORT",
      "CHAT_MAX_OUTPUT_TOKENS",
      "CHAT_PROVIDER",
    ]);
    const prod = problemsFor({
      ...base,
      ...prodStorage,
      NODE_ENV: "production",
      CLIENT_ORIGIN: "https://recall.example",
      CHAT_PROVIDER: "test",
    });
    expect(prod.some((p) => p.startsWith("CHAT_PROVIDER"))).toBe(true);
    expect(loadEnv({ ...base, ANTHROPIC_API_KEY: "  " }).ANTHROPIC_API_KEY).toBeUndefined();
    expect(loadEnv({ ...base, SEMANTIC_MIN_SCORE: "0.42" }).SEMANTIC_MIN_SCORE).toBe(0.42);
    expect(loadEnv({ ...base, SEMANTIC_MIN_SCORE: "" }).SEMANTIC_MIN_SCORE).toBeUndefined();
    for (const bad of ["1.5", "-0.1", "high"]) {
      expect(problemsFor({ ...base, SEMANTIC_MIN_SCORE: bad })[0]).toMatch(/^SEMANTIC_MIN_SCORE/);
    }
  });

  it("names every missing required variable", () => {
    const problems = problemsFor({});
    expect(problems.some((p) => p.startsWith("CLIENT_ORIGIN"))).toBe(true);
    expect(problems.some((p) => p.startsWith("MONGODB_URI"))).toBe(true);
    expect(problems.some((p) => p.startsWith("REDIS_URL"))).toBe(true);
  });

  it("rejects a non-Redis REDIS_URL without echoing it", () => {
    const problems = problemsFor({ ...base, REDIS_URL: "http://:hunter2@cache" });
    expect(problems).toEqual(["REDIS_URL: Must be a redis:// or rediss:// connection string."]);
  });

  it("never includes the offending value in error messages", () => {
    const secret = "postgres://admin:hunter2@db.internal/prod";
    const problems = problemsFor({ ...base, MONGODB_URI: secret });
    expect(problems.join("\n")).not.toContain("hunter2");
    expect(problems[0]).toMatch(/^MONGODB_URI:/);
  });

  it("parses a comma-separated origin list", () => {
    const env = loadEnv({ ...base, CLIENT_ORIGIN: "http://localhost:5173, https://recall.app" });
    expect(env.CLIENT_ORIGIN).toEqual(["http://localhost:5173", "https://recall.app"]);
  });

  it.each(["https://recall.app/", "https://recall.app/path", "ftp://recall.app", "recall.app"])(
    "rejects malformed origin %j",
    (origin) => {
      expect(problemsFor({ ...base, CLIENT_ORIGIN: origin })[0]).toMatch(/^CLIENT_ORIGIN/);
    },
  );

  it("parses the signup allowlist and the daily question limit (D40, D41)", () => {
    const env = loadEnv({
      ...base,
      SIGNUP_ALLOWLIST: " Ana@Example.com, @team.example ,",
      ASK_DAILY_LIMIT: "25",
    });
    expect(env.SIGNUP_ALLOWLIST).toEqual(["ana@example.com", "@team.example"]);
    expect(env.ASK_DAILY_LIMIT).toBe(25);
    const defaults = loadEnv(base);
    expect(defaults.SIGNUP_ALLOWLIST).toBeUndefined();
    expect(defaults.ASK_DAILY_LIMIT).toBe(100);
    expect(loadEnv({ ...base, SIGNUP_ALLOWLIST: " , " }).SIGNUP_ALLOWLIST).toBeUndefined();
  });

  it("rejects malformed allowlist entries without echoing them", () => {
    const problems = problemsFor({ ...base, SIGNUP_ALLOWLIST: "ana@example.com,not-an-email" });
    expect(problems).toEqual(["SIGNUP_ALLOWLIST: Entry 2 isn't an email or an @domain."]);
    expect(problemsFor({ ...base, ASK_DAILY_LIMIT: "0" })[0]).toMatch(/^ASK_DAILY_LIMIT/);
  });

  it("refuses open signup in production unless chosen on purpose", () => {
    const prod = {
      ...base,
      ...prodStorage,
      NODE_ENV: "production",
      CLIENT_ORIGIN: "https://recall.app",
    };
    expect(problemsFor({ ...prod, SIGNUP_OPEN: "false" })).toEqual([
      expect.stringMatching(/^SIGNUP_ALLOWLIST: Required in production/),
    ]);
    expect(
      loadEnv({ ...prod, SIGNUP_OPEN: "false", SIGNUP_ALLOWLIST: "@x.example" }).SIGNUP_OPEN,
    ).toBe(false);
    expect(loadEnv(prod).SIGNUP_OPEN).toBe(true);
  });

  it("accepts local Ollama models and refuses mismatched model names", () => {
    const env = loadEnv({
      ...base,
      EMBEDDING_PROVIDER: "ollama",
      EMBEDDING_MODEL: "embeddinggemma",
      EMBEDDING_DIMENSIONS: "768",
      CHAT_PROVIDER: "ollama",
      CHAT_MODEL: "qwen3.5:9b",
    });
    expect(env).toMatchObject({ OLLAMA_URL: "http://127.0.0.1:11434", OLLAMA_NUM_CTX: 16384 });
    expect(problemsFor({ ...base, EMBEDDING_PROVIDER: "ollama" })).toEqual([
      "EMBEDDING_MODEL: Set it to an Ollama embedding model, for example embeddinggemma.",
    ]);
    expect(problemsFor({ ...base, CHAT_PROVIDER: "ollama" })).toEqual([
      "CHAT_MODEL: Set it to an Ollama chat model, for example qwen3.5:9b.",
    ]);
  });

  it("requires secure cookies in production", () => {
    const problems = problemsFor({
      ...base,
      ...prodStorage,
      NODE_ENV: "production",
      CLIENT_ORIGIN: "https://recall.app",
      COOKIE_SECURE: "false",
    });
    expect(problems).toEqual(["COOKIE_SECURE: Must be true in production."]);
  });

  it("requires https origins in production", () => {
    expect(problemsFor({ ...base, ...prodStorage, NODE_ENV: "production" })[0]).toMatch(
      /https in production/,
    );
    const env = loadEnv({
      ...base,
      ...prodStorage,
      NODE_ENV: "production",
      CLIENT_ORIGIN: "https://recall.app",
    });
    expect(env.NODE_ENV).toBe("production");
  });

  it.each([
    ["false", false],
    ["true", true],
    ["1", 1],
  ] as const)("parses TRUST_PROXY=%s", (value, expected) => {
    expect(loadEnv({ ...base, TRUST_PROXY: value }).TRUST_PROXY).toBe(expected);
  });

  it("rejects invalid PORT, LOG_LEVEL and TRUST_PROXY", () => {
    const problems = problemsFor({ ...base, PORT: "99999", LOG_LEVEL: "loud", TRUST_PROXY: "yes" });
    expect(problems.map((p) => p.split(":")[0]).sort()).toEqual([
      "LOG_LEVEL",
      "PORT",
      "TRUST_PROXY",
    ]);
  });
});

describe("loadWorkerEnv", () => {
  it("needs only database, Redis and worker settings", () => {
    expect(
      loadWorkerEnv({ MONGODB_URI: base.MONGODB_URI, REDIS_URL: "rediss://cache:6380" }),
    ).toEqual({
      NODE_ENV: "development",
      MONGODB_URI: base.MONGODB_URI,
      REDIS_URL: "rediss://cache:6380",
      LOG_LEVEL: "info",
      WORKER_CONCURRENCY: 2,
      CHUNK_TARGET_CHARS: 1600,
      CHUNK_OVERLAP_CHARS: 200,
      CHUNK_MAX_CHARS: 2400,
      PDF_MAX_PAGES: 500,
      STORAGE_DRIVER: "local",
      STORAGE_LOCAL_DIR: ".data/uploads",
      S3_REGION: "auto",
      S3_FORCE_PATH_STYLE: false,
      EMBEDDING_PROVIDER: "voyage",
      EMBEDDING_MODEL: "voyage-4-lite",
      EMBEDDING_DIMENSIONS: 1024,
      VOYAGE_BASE_URL: "https://ai.mongodb.com/v1",
      OLLAMA_URL: "http://127.0.0.1:11434",
    });
  });

  it("bounds WORKER_CONCURRENCY", () => {
    const env = { MONGODB_URI: base.MONGODB_URI, REDIS_URL: base.REDIS_URL };
    expect(() => loadWorkerEnv({ ...env, WORKER_CONCURRENCY: "0" })).toThrow(EnvValidationError);
    expect(() => loadWorkerEnv({ ...env, WORKER_CONCURRENCY: "17" })).toThrow(EnvValidationError);
  });
});
