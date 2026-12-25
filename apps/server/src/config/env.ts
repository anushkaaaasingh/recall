import { DEFAULT_MAX_UPLOAD_MB } from "@recall/shared";
import { z } from "zod";
import { DEFAULT_OLLAMA_URL } from "../ai/ollama/client";
import { validateChunkOptions } from "../ingestion/text/chunk";

const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;

/** "false" | "true" | hop count, mirroring Express's `trust proxy` setting. */
const trustProxySchema = z
  .string()
  .regex(/^(true|false|\d+)$/, 'Must be "true", "false" or a number of proxy hops.')
  .transform((value) => {
    if (value === "true") return true;
    if (value === "false") return false;
    return Number(value);
  });

/** Comma-separated list of exact browser origins allowed to call the API. */
const originsSchema = z
  .string()
  .transform((value) =>
    value
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  )
  .pipe(
    z
      .array(
        z
          .url({ protocol: /^https?$/, error: "Each origin must be an http(s) URL." })
          .refine(
            (origin) => URL.canParse(origin) && new URL(origin).origin === origin,
            "Each origin must be scheme://host[:port] with no path or trailing slash.",
          ),
      )
      .min(1, "At least one origin is required."),
  );

const redisUrlSchema = z
  .string()
  .regex(/^rediss?:\/\/.+/, "Must be a redis:// or rediss:// connection string.");

const mongoUriSchema = z
  .string()
  .regex(/^mongodb(\+srv)?:\/\/.+/, "Must be a mongodb:// or mongodb+srv:// connection string.");

const optionalString = z
  .string()
  .trim()
  .transform((value) => (value === "" ? undefined : value))
  .optional();

/** Settings every process (API and worker) needs. */
const baseEnvShape = {
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  MONGODB_URI: mongoUriSchema,
  REDIS_URL: redisUrlSchema,
  LOG_LEVEL: z.enum(LOG_LEVELS).default("info"),
  // Private file storage (decision D10).
  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  STORAGE_LOCAL_DIR: z.string().trim().min(1).default(".data/uploads"),
  S3_ENDPOINT: optionalString.pipe(z.url({ protocol: /^https?$/ }).optional()),
  S3_REGION: z.string().trim().min(1).default("auto"),
  S3_BUCKET: optionalString,
  S3_ACCESS_KEY_ID: optionalString,
  S3_SECRET_ACCESS_KEY: optionalString,
  S3_FORCE_PATH_STYLE: z.stringbool().default(false),
  // Embeddings (D16, D19). Both processes need them: the worker for chunks, the API for queries.
  EMBEDDING_PROVIDER: z.enum(["voyage", "ollama", "test"]).default("voyage"),
  EMBEDDING_MODEL: z.string().trim().min(1).default("voyage-4-lite"),
  EMBEDDING_DIMENSIONS: z.coerce
    .number()
    .int()
    .refine((n) => [256, 512, 768, 1024, 2048].includes(n), "Must be 256, 512, 768, 1024 or 2048.")
    .default(1024),
  VOYAGE_API_KEY: optionalString,
  VOYAGE_BASE_URL: z
    .url({ protocol: /^https$/, error: "Must be an https URL." })
    .default("https://ai.mongodb.com/v1"),
  // Free local models (decided 2026-12-25). Plain http is expected: Ollama runs on this computer.
  OLLAMA_URL: z
    .url({ protocol: /^https?$/, error: "Must be an http(s) URL." })
    .default(DEFAULT_OLLAMA_URL),
};

type StorageEnv = {
  NODE_ENV: string;
  STORAGE_DRIVER: "local" | "s3";
  S3_ENDPOINT?: string | undefined;
  S3_BUCKET?: string | undefined;
  S3_ACCESS_KEY_ID?: string | undefined;
  S3_SECRET_ACCESS_KEY?: string | undefined;
};

function refineEmbeddings(
  env: { NODE_ENV: string; EMBEDDING_PROVIDER: string; EMBEDDING_MODEL: string },
  ctx: z.RefinementCtx,
): void {
  if (env.EMBEDDING_PROVIDER === "ollama" && env.EMBEDDING_MODEL.startsWith("voyage-")) {
    ctx.addIssue({
      code: "custom",
      path: ["EMBEDDING_MODEL"],
      message: "Set it to an Ollama embedding model, for example embeddinggemma.",
    });
  }
  if (env.NODE_ENV === "production" && env.EMBEDDING_PROVIDER === "test") {
    ctx.addIssue({
      code: "custom",
      path: ["EMBEDDING_PROVIDER"],
      message: 'The "test" provider has no semantic understanding and is refused in production.',
    });
  }
}

function refineStorage(env: StorageEnv, ctx: z.RefinementCtx): void {
  if (env.NODE_ENV === "production" && env.STORAGE_DRIVER !== "s3") {
    ctx.addIssue({
      code: "custom",
      path: ["STORAGE_DRIVER"],
      message: 'Must be "s3" in production (local disk is ephemeral on hosted services).',
    });
  }
  if (env.STORAGE_DRIVER === "s3") {
    for (const key of [
      "S3_ENDPOINT",
      "S3_BUCKET",
      "S3_ACCESS_KEY_ID",
      "S3_SECRET_ACCESS_KEY",
    ] as const) {
      if (!env[key]) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: 'Required when STORAGE_DRIVER is "s3".',
        });
      }
    }
  }
}

/**
 * Comma-separated emails (`ana@example.com`) or domains (`@example.com`), matched
 * case-insensitively. Empty or unset means no allowlist.
 */
const signupAllowlistSchema = optionalString.transform((value, ctx) => {
  if (value === undefined) return undefined;
  const entries = value
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  for (const entry of entries) {
    if (!/^([^@\s,]+)?@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(entry)) {
      // Name the position, never the value: the list holds people's emails.
      ctx.addIssue({
        code: "custom",
        message: `Entry ${String(entries.indexOf(entry) + 1)} isn't an email or an @domain.`,
      });
      return z.NEVER;
    }
  }
  return entries.length > 0 ? entries : undefined;
});

export const envSchema = z
  .object({
    ...baseEnvShape,
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    CLIENT_ORIGIN: originsSchema,
    TRUST_PROXY: trustProxySchema.default(false),
    SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
    COOKIE_SECURE: z.stringbool().default(true),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(1000).default(10),
    AUTH_RATE_LIMIT_WINDOW_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
    MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(100).default(DEFAULT_MAX_UPLOAD_MB),
    // D40: who may sign up. Unset means open (local development only; see the production rule).
    SIGNUP_ALLOWLIST: signupAllowlistSchema,
    SIGNUP_OPEN: z.stringbool().default(false),
    // D41: questions per user per 24 hours, on top of the per-minute limit.
    ASK_DAILY_LIMIT: z.coerce.number().int().min(1).max(10_000).default(100),
    // Grounded answers (D30–D32). API only: the worker never calls the chat model.
    CHAT_PROVIDER: z.enum(["anthropic", "ollama", "test"]).default("anthropic"),
    CHAT_MODEL: z.string().trim().min(1).default("claude-opus-5-6"),
    CHAT_EFFORT: z.enum(["low", "medium", "high"]).default("medium"),
    CHAT_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(1000).max(32000).default(8000),
    // Local models on a laptop can take minutes per answer, hence the higher ceiling.
    CHAT_TIMEOUT_MS: z.coerce.number().int().min(5000).max(900000).default(60000),
    // D32: passage tokens sent with each question. Lower it for local models on a processor.
    CHAT_CONTEXT_TOKENS: z.coerce.number().int().min(1000).max(24000).default(6000),
    // Ollama's context window for answers; its 4,096 default can't hold Recall's passages.
    OLLAMA_NUM_CTX: z.coerce.number().int().min(4096).max(262144).default(16384),
    ANTHROPIC_API_KEY: optionalString,
    // D33: semantic hits below this score are dropped. Unset until calibrated on real embeddings.
    SEMANTIC_MIN_SCORE: optionalString
      .transform((value) => (value === undefined ? undefined : Number(value)))
      .pipe(z.number().min(0).max(1).optional()),
  })
  .superRefine((env, ctx) => {
    refineStorage(env, ctx);
    refineEmbeddings(env, ctx);
    if (env.CHAT_PROVIDER === "ollama" && env.CHAT_MODEL.startsWith("claude-")) {
      ctx.addIssue({
        code: "custom",
        path: ["CHAT_MODEL"],
        message: "Set it to an Ollama chat model, for example qwen3.5:9b.",
      });
    }
    if (env.NODE_ENV === "production" && env.CHAT_PROVIDER === "test") {
      ctx.addIssue({
        code: "custom",
        path: ["CHAT_PROVIDER"],
        message: 'The "test" chat provider does not read the sources and is refused in production.',
      });
    }
    if (env.NODE_ENV === "production" && env.CLIENT_ORIGIN.some((o) => !o.startsWith("https://"))) {
      ctx.addIssue({
        code: "custom",
        path: ["CLIENT_ORIGIN"],
        message: "Origins must use https in production.",
      });
    }
    if (env.NODE_ENV === "production" && !env.SIGNUP_ALLOWLIST && !env.SIGNUP_OPEN) {
      ctx.addIssue({
        code: "custom",
        path: ["SIGNUP_ALLOWLIST"],
        message:
          "Required in production: list the emails or @domains that may sign up, or set SIGNUP_OPEN=true to allow anyone.",
      });
    }
    if (env.NODE_ENV === "production" && !env.COOKIE_SECURE) {
      ctx.addIssue({
        code: "custom",
        path: ["COOKIE_SECURE"],
        message: "Must be true in production.",
      });
    }
  });

export const workerEnvSchema = z
  .object({
    ...baseEnvShape,
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
    // Chunking (D20) and extraction limits (Task 3.2). Defaults match the code's constants.
    CHUNK_TARGET_CHARS: z.coerce.number().int().default(1600),
    CHUNK_OVERLAP_CHARS: z.coerce.number().int().default(200),
    CHUNK_MAX_CHARS: z.coerce.number().int().default(2400),
    PDF_MAX_PAGES: z.coerce.number().int().min(1).max(5000).default(500),
  })
  .superRefine((env, ctx) => {
    refineStorage(env, ctx);
    refineEmbeddings(env, ctx);
    try {
      validateChunkOptions({
        targetChars: env.CHUNK_TARGET_CHARS,
        overlapChars: env.CHUNK_OVERLAP_CHARS,
        maxChars: env.CHUNK_MAX_CHARS,
      });
    } catch (err) {
      ctx.addIssue({
        code: "custom",
        path: ["CHUNK_TARGET_CHARS"],
        message: err instanceof Error ? err.message : "Invalid chunk settings.",
      });
    }
  });

export type WorkerEnv = z.infer<typeof workerEnvSchema>;

export type Env = z.infer<typeof envSchema>;

export class EnvValidationError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid environment configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "EnvValidationError";
  }
}

/**
 * Validates configuration once at startup. Error messages name the variable
 * and the rule that failed, never the value, so secrets can't leak into logs.
 */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  return parseEnv(envSchema, source);
}

export function loadWorkerEnv(source: NodeJS.ProcessEnv = process.env): WorkerEnv {
  return parseEnv(workerEnvSchema, source);
}

function parseEnv<S extends z.ZodType>(schema: S, source: NodeJS.ProcessEnv): z.output<S> {
  const result = schema.safeParse(source);
  if (!result.success) {
    throw new EnvValidationError(
      result.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`),
    );
  }
  return result.data;
}
