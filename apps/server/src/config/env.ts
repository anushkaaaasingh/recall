import { z } from "zod";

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

/** Settings every process (API and worker) needs. */
const baseEnvShape = {
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  MONGODB_URI: mongoUriSchema,
  REDIS_URL: redisUrlSchema,
  LOG_LEVEL: z.enum(LOG_LEVELS).default("info"),
};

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
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === "production" && env.CLIENT_ORIGIN.some((o) => !o.startsWith("https://"))) {
      ctx.addIssue({
        code: "custom",
        path: ["CLIENT_ORIGIN"],
        message: "Origins must use https in production.",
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

export const workerEnvSchema = z.object({
  ...baseEnvShape,
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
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
