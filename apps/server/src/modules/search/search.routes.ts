import { searchRequestSchema } from "@recall/shared";
import { Router } from "express";
import type { Redis } from "ioredis";
import { Types } from "mongoose";
import { AppError } from "../../lib/errors";
import { parseInput, sendSuccess } from "../../lib/http";
import { createRateLimiter } from "../../middleware/rateLimit";
import { getAuth, requireAuth } from "../../middleware/requireAuth";
import type { SemanticSearch } from "../../search/semantic";
import { runSearch, SearchUnavailableError } from "../../search/service";

export type SearchRouterDeps = { semantic: SemanticSearch };

export function searchRouter(deps: SearchRouterDeps, redis?: Redis): Router {
  const router = Router();
  router.use(requireAuth);
  // Each search can make a paid embedding call, so limit per user (PHASE4_PLAN Task 4.5).
  const limiter = createRateLimiter({
    name: "search",
    limit: 60,
    windowMinutes: 1,
    redis,
    perUser: true,
    message: "Too many searches. Please wait a moment and try again.",
  });

  router.post("/", limiter, async (req, res) => {
    const { userId } = getAuth(req);
    const input = parseInput(searchRequestSchema, req.body);
    try {
      const response = await runSearch(
        new Types.ObjectId(userId),
        {
          query: input.query,
          mode: input.mode,
          topK: input.topK,
          filters: {
            ...(input.filters.type ? { types: input.filters.type } : {}),
            ...(input.filters.tags ? { tags: input.filters.tags } : {}),
            ...(input.filters.collectionId ? { collectionId: input.filters.collectionId } : {}),
          },
        },
        { semantic: deps.semantic, logger: req.log },
      );
      sendSuccess(res, response);
    } catch (err) {
      if (err instanceof SearchUnavailableError) {
        throw new AppError(503, "SERVICE_UNAVAILABLE", err.userMessage);
      }
      throw err;
    }
  });

  return router;
}
