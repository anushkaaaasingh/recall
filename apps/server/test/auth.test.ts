import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connectMongo, disconnectMongo } from "../src/db/mongo";
import { isSignupAllowed } from "../src/modules/auth/auth.routes";
import { SESSION_COOKIE } from "../src/modules/auth/cookies";
import { Session } from "../src/modules/auth/session.model";
import { hashToken } from "../src/modules/auth/session.service";
import { User } from "../src/modules/auth/user.model";
import { pino } from "pino";
import { buildTestApp, TEST_ORIGIN } from "./helpers/app";
import { startTestMongo } from "./helpers/mongo";
import { connectTestRedis, deleteKeys } from "./helpers/redis";

let mongo: Awaited<ReturnType<typeof startTestMongo>>;

beforeAll(async () => {
  mongo = await startTestMongo();
  await connectMongo(mongo.uri, pino({ level: "silent" }));
  await Promise.all([User.init(), Session.init()]);
});

afterAll(async () => {
  await disconnectMongo();
  await mongo.stop();
});

beforeEach(async () => {
  await Promise.all([User.deleteMany({}), Session.deleteMany({})]);
});

const ada = { name: "Ada Lovelace", email: "ada@example.com", password: "correct horse battery" };

type App = ReturnType<typeof buildTestApp>;

/** A browser-like POST from the allowed origin. */
const post = (app: App, path: string) => request(app).post(path).set("Origin", TEST_ORIGIN);

function sessionCookie(res: request.Response): string {
  const header = res.headers["set-cookie"] as unknown as string[] | undefined;
  const cookie = header?.find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  if (!cookie) throw new Error("No session cookie was set");
  return cookie;
}

const cookiePair = (setCookie: string) => setCookie.split(";")[0] ?? "";

async function signUp(app: App, body = ada) {
  const res = await post(app, "/api/auth/signup").send(body);
  expect(res.status).toBe(201);
  return cookiePair(sessionCookie(res));
}

describe("signup allowlist (D40)", () => {
  it("matches listed emails and @domains, case-insensitively", () => {
    const list = ["ana@example.com", "@team.example"];
    expect(isSignupAllowed("Ana@Example.com", list)).toBe(true);
    expect(isSignupAllowed("bo@team.example", list)).toBe(true);
    expect(isSignupAllowed("bo@example.com", list)).toBe(false);
    expect(isSignupAllowed("eve@evilteam.example", list)).toBe(false);
    expect(isSignupAllowed("anyone@anywhere.example", undefined)).toBe(true);
  });

  it("refuses unlisted emails before creating anything, and admits listed ones", async () => {
    const app = buildTestApp({ env: { SIGNUP_ALLOWLIST: ["@invited.example"] } });
    const refused = await post(app, "/api/auth/signup").send({
      name: "Eve",
      email: "eve@elsewhere.example",
      password: "correct horse battery",
    });
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ error: { code: "FORBIDDEN" } });
    expect(refused.body.error.message).toMatch(/invite-only/);
    expect(refused.headers["set-cookie"]).toBeUndefined();
    expect(await User.countDocuments({ email: "eve@elsewhere.example" })).toBe(0);

    const admitted = await post(app, "/api/auth/signup").send({
      name: "Ivy",
      email: "Ivy@Invited.example",
      password: "correct horse battery",
    });
    expect(admitted.status).toBe(201);
  });
});

describe("POST /api/auth/signup", () => {
  it("creates the user, signs them in and returns only public fields", async () => {
    const app = buildTestApp();
    const res = await post(app, "/api/auth/signup").send(ada);

    expect(res.status).toBe(201);
    expect(res.body.data.user).toEqual({
      id: expect.stringMatching(/^[a-f0-9]{24}$/),
      name: "Ada Lovelace",
      email: "ada@example.com",
      createdAt: expect.any(String),
    });
    expect(res.text).not.toMatch(/passwordHash|\$argon2/);
    expect(await Session.countDocuments()).toBe(1);
  });

  it("stores an argon2id hash, never the password", async () => {
    await signUp(buildTestApp());
    const stored = await User.findOne({ email: ada.email }).select("+passwordHash").lean();
    expect(stored?.passwordHash).toMatch(/^\$argon2id\$/);
    expect(JSON.stringify(stored)).not.toContain(ada.password);
  });

  it("sets an HttpOnly, SameSite=Lax session cookie with the configured lifetime", async () => {
    const res = await post(buildTestApp(), "/api/auth/signup").send(ada);
    const cookie = sessionCookie(res);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).toMatch(/Max-Age=604800/);
    expect(cookie).not.toMatch(/Secure/);
  });

  it("marks the cookie Secure when COOKIE_SECURE is true", async () => {
    const res = await post(buildTestApp({ env: { COOKIE_SECURE: true } }), "/api/auth/signup").send(
      ada,
    );
    expect(sessionCookie(res)).toMatch(/Secure/);
  });

  it("stores only a hash of the session token", async () => {
    const res = await post(buildTestApp(), "/api/auth/signup").send(ada);
    const token = cookiePair(sessionCookie(res)).split("=")[1] ?? "";
    const session = await Session.findOne().lean();
    expect(session?.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(session)).not.toContain(token);
  });

  it("rejects a duplicate email regardless of case with 409", async () => {
    const app = buildTestApp();
    await signUp(app);
    const res = await post(app, "/api/auth/signup").send({ ...ada, email: " ADA@Example.com " });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("CONFLICT");
    expect(await User.countDocuments()).toBe(1);
  });

  it("returns field errors for invalid input and creates nothing", async () => {
    const res = await post(buildTestApp(), "/api/auth/signup").send({
      name: "",
      email: "nope",
      password: "short",
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(Object.keys(res.body.error.fieldErrors as Record<string, unknown>).sort()).toEqual([
      "email",
      "name",
      "password",
    ]);
    expect(await User.countDocuments()).toBe(0);
  });

  it("rejects attempts to set server-controlled fields", async () => {
    const res = await post(buildTestApp(), "/api/auth/signup").send({ ...ada, passwordHash: "x" });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/auth/login", () => {
  it("signs in with correct credentials and normalised email", async () => {
    const app = buildTestApp();
    await signUp(app);
    const res = await post(app, "/api/auth/login").send({
      email: "  ADA@example.com",
      password: ada.password,
    });
    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe(ada.email);
    expect(sessionCookie(res)).toMatch(/HttpOnly/);
  });

  it("gives identical responses for a wrong password and an unknown email", async () => {
    const app = buildTestApp();
    await signUp(app);
    const wrong = await post(app, "/api/auth/login").send({ email: ada.email, password: "nope" });
    const unknown = await post(app, "/api/auth/login").send({
      email: "nobody@example.com",
      password: "nope",
    });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
    expect(wrong.body.error).toEqual({
      code: "UNAUTHENTICATED",
      message: "Incorrect email or password.",
    });
    expect(wrong.headers["set-cookie"]).toBeUndefined();
  });

  it("replaces any existing session instead of reusing it", async () => {
    const app = buildTestApp();
    const first = await signUp(app);
    const res = await post(app, "/api/auth/login")
      .set("Cookie", first)
      .send({ email: ada.email, password: ada.password });
    const second = cookiePair(sessionCookie(res));

    expect(second).not.toBe(first);
    expect(await Session.countDocuments()).toBe(1);
    expect((await request(app).get("/api/auth/me").set("Cookie", first)).status).toBe(401);
    expect((await request(app).get("/api/auth/me").set("Cookie", second)).status).toBe(200);
  });
});

describe("GET /api/auth/me", () => {
  it("returns the current user for a valid session", async () => {
    const app = buildTestApp();
    const cookie = await signUp(app);
    const res = await request(app).get("/api/auth/me").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe(ada.email);
    expect(res.text).not.toMatch(/passwordHash|\$argon2/);
  });

  it.each([
    ["no cookie", undefined],
    ["a malformed cookie", `${SESSION_COOKIE}=abc`],
    ["a well-formed but unknown token", `${SESSION_COOKIE}=${"A".repeat(43)}`],
    ["an operator injection attempt", `${SESSION_COOKIE}=j%3A%7B%22%24ne%22%3A%22x%22%7D`],
  ])("returns 401 with %s", async (_label, cookie) => {
    const req = request(buildTestApp()).get("/api/auth/me");
    const res = await (cookie ? req.set("Cookie", cookie) : req);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHENTICATED");
  });

  it("returns 401 for an expired session even before MongoDB's TTL cleanup runs", async () => {
    const app = buildTestApp();
    const cookie = await signUp(app);
    await Session.updateMany({}, { expiresAt: new Date(Date.now() - 1000) });
    expect((await request(app).get("/api/auth/me").set("Cookie", cookie)).status).toBe(401);
  });

  it("ends the session if its user no longer exists", async () => {
    const app = buildTestApp();
    const cookie = await signUp(app);
    await User.deleteMany({});
    const res = await request(app).get("/api/auth/me").set("Cookie", cookie);
    expect(res.status).toBe(401);
    expect(await Session.countDocuments()).toBe(0);
  });
});

describe("POST /api/auth/logout", () => {
  it("deletes the server session and clears the cookie", async () => {
    const app = buildTestApp();
    const cookie = await signUp(app);
    const res = await post(app, "/api/auth/logout").set("Cookie", cookie);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: null });
    expect(sessionCookie(res)).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect(await Session.countDocuments()).toBe(0);
    // The old cookie is useless even if the browser kept it.
    expect((await request(app).get("/api/auth/me").set("Cookie", cookie)).status).toBe(401);
  });

  it("succeeds without a session (idempotent)", async () => {
    const res = await post(buildTestApp(), "/api/auth/logout");
    expect(res.status).toBe(200);
  });
});

describe("CSRF origin check", () => {
  it.each([
    ["a foreign Origin", { Origin: "https://evil.test" }],
    ["a foreign Referer", { Referer: "https://evil.test/page" }],
    ["no Origin or Referer", {}],
  ])("rejects state-changing requests with %s", async (_label, headers) => {
    const res = await request(buildTestApp())
      .post("/api/auth/signup")
      .set(headers as Record<string, string>)
      .send(ada);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
    expect(await User.countDocuments()).toBe(0);
  });

  it("accepts a same-origin Referer when Origin is absent", async () => {
    const res = await request(buildTestApp())
      .post("/api/auth/signup")
      .set("Referer", `${TEST_ORIGIN}/signup`)
      .send(ada);
    expect(res.status).toBe(201);
  });

  it("does not apply to safe methods", async () => {
    expect((await request(buildTestApp()).get("/api/health")).status).toBe(200);
  });
});

describe("rate limiting", () => {
  it("returns 429 RATE_LIMITED after the configured number of auth attempts", async () => {
    const app = buildTestApp({ env: { AUTH_RATE_LIMIT_MAX: 3 } });
    const attempt = () =>
      post(app, "/api/auth/login").send({ email: ada.email, password: "wrong-password" });

    for (let i = 0; i < 3; i++) expect((await attempt()).status).toBe(401);
    const limited = await attempt();
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe("RATE_LIMITED");
    expect(limited.headers["retry-after"]).toBeDefined();
  });
});

describe("rate limiting across API instances", () => {
  it("shares counters through Redis so limits hold with several processes", async () => {
    const redis = await connectTestRedis();
    const prefixKeys = "recall:rl:auth:";
    await deleteKeys(redis, prefixKeys);
    try {
      const env = { AUTH_RATE_LIMIT_MAX: 2 };
      const first = buildTestApp({ env, redis });
      const second = buildTestApp({ env, redis });
      const attempt = (app: App) =>
        post(app, "/api/auth/login").send({ email: ada.email, password: "wrong-password" });

      expect((await attempt(first)).status).toBe(401);
      expect((await attempt(second)).status).toBe(401);
      expect((await attempt(first)).status).toBe(429);
      expect((await attempt(second)).status).toBe(429);
    } finally {
      await deleteKeys(redis, prefixKeys);
      await redis.quit();
    }
  });
});

describe("indexes", () => {
  it("has a unique email index and a TTL index on session expiry", async () => {
    const userIndexes = await User.collection.indexes();
    expect(userIndexes.find((i) => i.key.email === 1)?.unique).toBe(true);
    const sessionIndexes = await Session.collection.indexes();
    expect(sessionIndexes.find((i) => i.key.expiresAt === 1)?.expireAfterSeconds).toBe(0);
    expect(sessionIndexes.find((i) => i.key.tokenHash === 1)?.unique).toBe(true);
    expect(mongoose.connection.readyState).toBe(1);
  });
});
