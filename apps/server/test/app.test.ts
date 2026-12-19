import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AppError } from "../src/lib/errors";
import { parseInput } from "../src/lib/http";
import { errorHandler } from "../src/middleware/errorHandler";
import { requestLogger } from "../src/middleware/requestLogger";
import { pino } from "pino";
import { buildTestApp, TEST_ORIGIN } from "./helpers/app";

describe("GET /api/health", () => {
  it("returns the success envelope and a request id", async () => {
    const res = await request(buildTestApp()).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: { status: "ok" } });
    expect(res.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("echoes a well-formed upstream request id and replaces a malformed one", async () => {
    const app = buildTestApp();
    const good = await request(app).get("/api/health").set("X-Request-Id", "abc-12345678");
    expect(good.headers["x-request-id"]).toBe("abc-12345678");
    const bad = await request(app).get("/api/health").set("X-Request-Id", "<script>");
    expect(bad.headers["x-request-id"]).not.toBe("<script>");
  });

  it("sets security headers and hides the framework", async () => {
    const res = await request(buildTestApp()).get("/api/health");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });
});

describe("GET /api/ready", () => {
  it("returns 200 when dependencies are ready", async () => {
    const res = await request(buildTestApp()).get("/api/ready");
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ status: "ready" });
  });

  it.each([
    ["not ready", () => Promise.resolve(false)],
    ["throwing", () => Promise.reject(new Error("mongodb://user:secret@host"))],
  ])("returns 503 without internal detail when the check is %s", async (_label, check) => {
    const res = await request(buildTestApp({ checkReadiness: check })).get("/api/ready");
    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
    expect(JSON.stringify(res.body)).not.toContain("secret");
  });
});

describe("CORS", () => {
  it("allows the configured origin with credentials", async () => {
    const res = await request(buildTestApp()).get("/api/health").set("Origin", TEST_ORIGIN);
    expect(res.headers["access-control-allow-origin"]).toBe(TEST_ORIGIN);
    expect(res.headers["access-control-allow-credentials"]).toBe("true");
  });

  it("does not grant other origins", async () => {
    const res = await request(buildTestApp()).get("/api/health").set("Origin", "https://evil.test");
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

describe("error envelope", () => {
  it("returns 404 NOT_FOUND for unknown routes", async () => {
    const res = await request(buildTestApp()).get("/api/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      success: false,
      error: { code: "NOT_FOUND", message: "No route matches this request." },
    });
  });

  it("returns 400 VALIDATION_ERROR for malformed JSON", async () => {
    const res = await request(buildTestApp())
      .post("/api/health")
      .set("Content-Type", "application/json")
      .send("{not json");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("returns 413 for bodies over the limit", async () => {
    const res = await request(buildTestApp())
      .post("/api/health")
      .send({ blob: "x".repeat(150 * 1024) });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });
});

/** A minimal app exercising the shared middleware with routes that fail on purpose. */
function appWithFailingRoutes() {
  const app = express();
  app.use(requestLogger(pino({ level: "silent" })));
  app.use(express.json());
  app.get("/boom", () => {
    throw new Error("connect ECONNREFUSED 10.0.0.5:27017 at secret-stack-frame");
  });
  app.get("/async-boom", async () => {
    await Promise.resolve();
    throw new Error("async failure detail");
  });
  app.get("/forbidden", () => {
    throw new AppError(403, "FORBIDDEN", "Not allowed.");
  });
  app.post("/validate", (req, res) => {
    const body = parseInput(z.object({ email: z.email("Bad email.") }), req.body);
    res.json(body);
  });
  app.use(errorHandler);
  return app;
}

describe("errorHandler", () => {
  it.each(["/boom", "/async-boom"])(
    "turns unexpected errors from %s into a generic 500",
    async (path) => {
      const res = await request(appWithFailingRoutes()).get(path);
      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        success: false,
        error: { code: "INTERNAL_ERROR", message: "Something went wrong. Please try again." },
      });
      expect(res.text).not.toMatch(/ECONNREFUSED|stack|detail/);
    },
  );

  it("passes AppError status, code and message through", async () => {
    const res = await request(appWithFailingRoutes()).get("/forbidden");
    expect(res.status).toBe(403);
    expect(res.body.error).toEqual({ code: "FORBIDDEN", message: "Not allowed." });
  });

  it("returns field errors from parseInput", async () => {
    const res = await request(appWithFailingRoutes()).post("/validate").send({ email: "nope" });
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual({
      code: "VALIDATION_ERROR",
      message: "The request is invalid.",
      fieldErrors: { email: ["Bad email."] },
    });
  });
});
