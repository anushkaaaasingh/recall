import { Router } from "express";
import { sendError, sendSuccess } from "../../lib/http";
import { AppError } from "../../lib/errors";

export type ReadinessCheck = () => Promise<boolean>;

export function healthRouter(checkReadiness: ReadinessCheck): Router {
  const router = Router();

  /** Liveness: the process is up and serving requests. No dependencies checked. */
  router.get("/health", (_req, res) => {
    sendSuccess(res, { status: "ok" });
  });

  /** Readiness: required dependencies respond. Never exposes connection details. */
  router.get("/ready", async (_req, res) => {
    const ready = await checkReadiness().catch(() => false);
    if (ready) sendSuccess(res, { status: "ready" });
    else
      sendError(res, new AppError(503, "INTERNAL_ERROR", "A required dependency is unavailable."));
  });

  return router;
}
