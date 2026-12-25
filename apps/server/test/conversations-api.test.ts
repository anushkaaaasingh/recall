import { Types } from "mongoose";
import { pino } from "pino";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connectMongo, disconnectMongo } from "../src/db/mongo";
import { SESSION_COOKIE } from "../src/modules/auth/cookies";
import { Session } from "../src/modules/auth/session.model";
import { User } from "../src/modules/auth/user.model";
import { ConversationModel, MessageModel } from "../src/modules/conversations/conversation.model";
import { buildTestApp, TEST_ORIGIN } from "./helpers/app";
import { startTestMongo } from "./helpers/mongo";

const silent = pino({ level: "silent" });
let mongo: Awaited<ReturnType<typeof startTestMongo>>;

beforeAll(async () => {
  mongo = await startTestMongo();
  await connectMongo(mongo.uri, silent);
  await Promise.all([User.init(), Session.init(), ConversationModel.init(), MessageModel.init()]);
});
afterAll(async () => {
  await disconnectMongo();
  await mongo.stop();
});

type App = ReturnType<typeof buildTestApp>;
const titles = (res: request.Response) =>
  (res.body as { data: { items: { title: string }[] } }).data.items.map((c) => c.title);
type Account = { cookie: string; id: string };
let app: App;
let ada: Account;
let bob: Account;

async function signUp(email: string): Promise<Account> {
  const res = await request(app)
    .post("/api/auth/signup")
    .set("Origin", TEST_ORIGIN)
    .send({ name: "Test", email, password: "correct horse battery" });
  expect(res.status).toBe(201);
  const cookies = res.headers["set-cookie"] as unknown as string[];
  const cookie = cookies.find((c) => c.startsWith(`${SESSION_COOKIE}=`))?.split(";")[0];
  if (!cookie) throw new Error("No session cookie");
  return { cookie, id: (res.body as { data: { user: { id: string } } }).data.user.id };
}

const as = (user: Account) => ({
  get: (path: string) => request(app).get(`/api${path}`).set("Cookie", user.cookie),
  patch: (path: string, body: unknown) =>
    request(app)
      .patch(`/api${path}`)
      .set("Origin", TEST_ORIGIN)
      .set("Cookie", user.cookie)
      .send(body as object),
  delete: (path: string) =>
    request(app).delete(`/api${path}`).set("Origin", TEST_ORIGIN).set("Cookie", user.cookie),
});

/** Seeds a conversation directly; asking a question arrives in Task 5.4. */
async function seed(
  user: Account,
  title: string,
  opts: { documentId?: string; updatedAt?: Date } = {},
) {
  const conversation = await ConversationModel.create({
    userId: user.id,
    title,
    messageCount: 2,
    ...(opts.documentId ? { documentId: opts.documentId } : {}),
  });
  const chunkId = new Types.ObjectId();
  const documentId = new Types.ObjectId();
  await MessageModel.create({
    userId: user.id,
    conversationId: conversation._id,
    role: "user",
    content: `Question for ${title}`,
    createdAt: new Date("2026-12-25T10:00:00Z"),
  });
  await MessageModel.create({
    userId: user.id,
    conversationId: conversation._id,
    role: "assistant",
    content: "Answer [1].",
    insufficientEvidence: false,
    citations: [
      { index: 1, chunkId, documentId, title: "Source", pageStart: 3, excerpt: "Quoted text" },
    ],
    model: "test",
    usage: { inputTokens: 100, outputTokens: 20 },
    createdAt: new Date("2026-12-25T10:00:05Z"),
  });
  if (opts.updatedAt) {
    await ConversationModel.collection.updateOne(
      { _id: conversation._id },
      { $set: { updatedAt: opts.updatedAt } },
    );
  }
  return {
    id: conversation._id.toString(),
    chunkId: chunkId.toString(),
    documentId: documentId.toString(),
  };
}

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Session.deleteMany({}),
    ConversationModel.deleteMany({}),
    MessageModel.deleteMany({}),
  ]);
  app = buildTestApp();
  ada = await signUp("ada@example.com");
  bob = await signUp("bob@example.com");
});

describe("GET /api/ai/conversations", () => {
  it("requires sign-in", async () => {
    expect((await request(app).get("/api/ai/conversations")).status).toBe(401);
  });

  it("lists only the user's conversations, newest activity first, with paging", async () => {
    await seed(ada, "Oldest", { updatedAt: new Date("2026-12-20T00:00:00Z") });
    await seed(ada, "Newest", { updatedAt: new Date("2026-12-24T00:00:00Z") });
    await seed(ada, "Middle", { updatedAt: new Date("2026-12-22T00:00:00Z") });
    await seed(bob, "Bob's");

    const first = await as(ada).get("/ai/conversations?limit=2");
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ page: 1, limit: 2, total: 3 });
    expect(titles(first)).toEqual(["Newest", "Middle"]);
    expect(first.body.data.items[0]).toMatchObject({ messageCount: 2 });
    const second = await as(ada).get("/ai/conversations?limit=2&page=2");
    expect(titles(second)).toEqual(["Oldest"]);
  });

  it("filters by document and validates the query", async () => {
    const docId = new Types.ObjectId().toString();
    await seed(ada, "About the doc", { documentId: docId });
    await seed(ada, "Whole library");
    const res = await as(ada).get(`/ai/conversations?documentId=${docId}`);
    expect(titles(res)).toEqual(["About the doc"]);
    expect(res.body.data.items[0].documentId).toBe(docId);
    expect((await as(ada).get("/ai/conversations?documentId=nope")).status).toBe(400);
    expect((await as(ada).get("/ai/conversations?limit=51")).status).toBe(400);
    expect((await as(ada).get("/ai/conversations?userId=x")).status).toBe(400);
  });
});

describe("GET /api/ai/conversations/:id", () => {
  it("returns the conversation with its messages in order and resolved citations", async () => {
    const seeded = await seed(ada, "Ranking");
    const res = await as(ada).get(`/ai/conversations/${seeded.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.conversation).toMatchObject({ id: seeded.id, title: "Ranking" });
    expect(res.body.data.messages).toEqual([
      expect.objectContaining({ role: "user", content: "Question for Ranking", citations: [] }),
      expect.objectContaining({
        role: "assistant",
        content: "Answer [1].",
        insufficientEvidence: false,
        citations: [
          {
            index: 1,
            chunkId: seeded.chunkId,
            documentId: seeded.documentId,
            title: "Source",
            pageStart: 3,
            excerpt: "Quoted text",
          },
        ],
      }),
    ]);
    // Internal fields never leave the server.
    expect(JSON.stringify(res.body)).not.toMatch(/userId|inputTokens|"model"/);
  });

  it("answers the same 404 for another user's, missing and malformed ids", async () => {
    const bobs = await seed(bob, "Private");
    for (const id of [bobs.id, new Types.ObjectId().toString(), "not-an-id"]) {
      const res = await as(ada).get(`/ai/conversations/${id}`);
      expect(res.status).toBe(404);
      expect(res.body.error.message).toBe("Conversation not found.");
    }
  });

  it("never returns messages stored under another user, even with the same conversation id", async () => {
    const mine = await seed(ada, "Mine");
    await MessageModel.create({
      userId: bob.id,
      conversationId: mine.id,
      role: "user",
      content: "Planted by another user",
    });
    const res = await as(ada).get(`/ai/conversations/${mine.id}`);
    expect(res.body.data.messages).toHaveLength(2);
    expect(JSON.stringify(res.body)).not.toContain("Planted");
  });
});

describe("PATCH /api/ai/conversations/:id", () => {
  it("renames the conversation", async () => {
    const seeded = await seed(ada, "Old title");
    const res = await as(ada).patch(`/ai/conversations/${seeded.id}`, { title: "  New title  " });
    expect(res.status).toBe(200);
    expect(res.body.data.conversation.title).toBe("New title");
  });

  it("validates the title and rejects unknown fields", async () => {
    const seeded = await seed(ada, "Title");
    expect((await as(ada).patch(`/ai/conversations/${seeded.id}`, { title: " " })).status).toBe(
      400,
    );
    expect(
      (await as(ada).patch(`/ai/conversations/${seeded.id}`, { title: "x".repeat(121) })).status,
    ).toBe(400);
    expect(
      (await as(ada).patch(`/ai/conversations/${seeded.id}`, { title: "Ok", userId: bob.id }))
        .status,
    ).toBe(400);
  });

  it("can't rename another user's conversation", async () => {
    const bobs = await seed(bob, "Bob's title");
    expect((await as(ada).patch(`/ai/conversations/${bobs.id}`, { title: "Taken" })).status).toBe(
      404,
    );
    expect((await ConversationModel.findById(bobs.id).lean())?.title).toBe("Bob's title");
  });

  it("requires the Origin check like every other write", async () => {
    const seeded = await seed(ada, "Title");
    const res = await request(app)
      .patch(`/api/ai/conversations/${seeded.id}`)
      .set("Origin", "https://evil.example")
      .set("Cookie", ada.cookie)
      .send({ title: "Changed" });
    expect(res.status).toBe(403);
  });
});

describe("DELETE /api/ai/conversations/:id", () => {
  it("deletes the conversation and its messages, and nothing else", async () => {
    const doomed = await seed(ada, "Doomed");
    const kept = await seed(ada, "Kept");
    const bobs = await seed(bob, "Bob's");
    const res = await as(ada).delete(`/ai/conversations/${doomed.id}`);
    expect(res.status).toBe(204);
    expect(await ConversationModel.countDocuments({ _id: doomed.id })).toBe(0);
    expect(await MessageModel.countDocuments({ conversationId: doomed.id })).toBe(0);
    expect(await MessageModel.countDocuments({ conversationId: kept.id })).toBe(2);
    expect(await MessageModel.countDocuments({ conversationId: bobs.id })).toBe(2);
    expect((await as(ada).get(`/ai/conversations/${doomed.id}`)).status).toBe(404);
  });

  it("can't delete another user's conversation", async () => {
    const bobs = await seed(bob, "Bob's");
    expect((await as(ada).delete(`/ai/conversations/${bobs.id}`)).status).toBe(404);
    expect(await MessageModel.countDocuments({ conversationId: bobs.id })).toBe(2);
  });
});
