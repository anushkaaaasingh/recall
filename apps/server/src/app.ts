import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import type { Redis } from "ioredis";
import type { Logger } from "pino";
import type { Env } from "./config/env";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { originCheck } from "./middleware/originCheck";
import { requestLogger } from "./middleware/requestLogger";
import { authRouter, type AuthEnv } from "./modules/auth/auth.routes";
import { collectionsRouter } from "./modules/collections/collection.routes";
import { askRouter, type AskDeps } from "./modules/conversations/ask.routes";
import { conversationsRouter } from "./modules/conversations/conversation.routes";
import {
  documentsRouter,
  type DocumentsDeps,
  type DocumentsEnv,
} from "./modules/documents/document.routes";
import { healthRouter, type ReadinessCheck } from "./modules/health/health.routes";
import { searchRouter, type SearchRouterDeps } from "./modules/search/search.routes";

export const JSON_BODY_LIMIT = "100kb";

export type AppDeps = {
  env: Pick<Env, "CLIENT_ORIGIN" | "TRUST_PROXY"> &
    Partial<Pick<Env, "ASK_DAILY_LIMIT" | "CHAT_CONTEXT_TOKENS">> &
    AuthEnv &
    DocumentsEnv;
  logger: Logger;
  checkReadiness: ReadinessCheck;
  /** Shared store for rate limits across API instances. Omitted in most unit tests. */
  redis?: Redis;
  /** File storage and the ingestion queue used by the document endpoints. */
  documents: DocumentsDeps;
  /** Semantic retrieval used by /search (keyword search needs only MongoDB). */
  search: SearchRouterDeps;
  /** The answer model for /ai/ask. Retrieval reuses `search.semantic`. */
  chat: AskDeps["chat"];
};

/** Builds the Express app without listening, so tests can drive it with Supertest. */
export function createApp({
  env,
  logger,
  checkReadiness,
  redis,
  documents,
  search,
  chat,
}: AppDeps): Express {
  const app = express();

  app.set("trust proxy", env.TRUST_PROXY);
  app.disable("x-powered-by");

  app.use(requestLogger(logger));
  app.use(helmet());
  app.use(
    cors({
      // Exact-match allow-list. Disallowed origins get no CORS headers, so browsers block them.
      origin: env.CLIENT_ORIGIN,
      credentials: true,
      exposedHeaders: ["X-Request-Id"],
    }),
  );
  app.use(express.json({ limit: JSON_BODY_LIMIT }));
  app.use(cookieParser());

  const api = express.Router();
  api.use(originCheck(env.CLIENT_ORIGIN));
  api.use(healthRouter(checkReadiness));
  api.use("/auth", authRouter(env, redis));
  api.use("/documents", documentsRouter(env, documents, redis));
  api.use("/collections", collectionsRouter());
  api.use("/search", searchRouter(search, redis));
  api.use(
    "/ai/ask",
    askRouter(
      {
        chat,
        semantic: search.semantic,
        ...(env.ASK_DAILY_LIMIT ? { dailyLimit: env.ASK_DAILY_LIMIT } : {}),
        ...(env.CHAT_CONTEXT_TOKENS ? { contextTokens: env.CHAT_CONTEXT_TOKENS } : {}),
      },
      redis,
    ),
  );
  api.use("/ai/conversations", conversationsRouter());
  app.use("/api", api);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
