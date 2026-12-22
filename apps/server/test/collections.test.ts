import { COLLECTIONS_PER_USER_MAX } from "@recall/shared";
import { Types } from "mongoose";
import { pino } from "pino";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connectMongo, disconnectMongo } from "../src/db/mongo";
import { SESSION_COOKIE } from "../src/modules/auth/cookies";
import { Session } from "../src/modules/auth/session.model";
import { User } from "../src/modules/auth/user.model";
import { CollectionModel } from "../src/modules/collections/collection.model";
import { DocumentModel } from "../src/modules/documents/document.model";
import { buildTestApp, TEST_ORIGIN } from "./helpers/app";
import { startTestMongo } from "./helpers/mongo";

let mongo: Awaited<ReturnType<typeof startTestMongo>>;

beforeAll(async () => {
  mongo = await startTestMongo();
  await connectMongo(mongo.uri, pino({ level: "silent" }));
  await Promise.all([User.init(), Session.init(), DocumentModel.init(), CollectionModel.init()]);
});

afterAll(async () => {
  await disconnectMongo();
  await mongo.stop();
});

type App = ReturnType<typeof buildTestApp>;
type TestUser = { cookie: string; id: string };

async function signUp(app: App, email: string): Promise<TestUser> {
  const res = await request(app)
    .post("/api/auth/signup")
    .set("Origin", TEST_ORIGIN)
    .send({ name: "Test", email, password: "correct horse battery" });
  expect(res.status).toBe(201);
  const cookies = res.headers["set-cookie"] as unknown as string[];
  const cookie = cookies.find((c) => c.startsWith(`${SESSION_COOKIE}=`))?.split(";")[0];
  if (!cookie) throw new Error("No session cookie");
  return { cookie, id: res.body.data.user.id as string };
}

const as = (app: App, user: TestUser) => ({
  get: (path: string) => request(app).get(path).set("Cookie", user.cookie),
  post: (path: string) =>
    request(app).post(path).set("Origin", TEST_ORIGIN).set("Cookie", user.cookie),
  patch: (path: string) =>
    request(app).patch(path).set("Origin", TEST_ORIGIN).set("Cookie", user.cookie),
  delete: (path: string) =>
    request(app).delete(path).set("Origin", TEST_ORIGIN).set("Cookie", user.cookie),
});

type Item = { id: string; name: string; documentCount: number };
const itemsOf = (res: request.Response): Item[] =>
  (res.body as { data: { items: Item[] } }).data.items;

let app: App;
let ada: TestUser;
let bob: TestUser;

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Session.deleteMany({}),
    DocumentModel.deleteMany({}),
    CollectionModel.deleteMany({}),
  ]);
  app = buildTestApp();
  ada = await signUp(app, "ada@example.com");
  bob = await signUp(app, "bob@example.com");
});

async function create(user: TestUser, body: Record<string, unknown>): Promise<string> {
  const res = await as(app, user).post("/api/collections").send(body);
  expect(res.status).toBe(201);
  return res.body.data.collection.id as string;
}

async function noteIn(user: TestUser, collectionIds: string[]): Promise<string> {
  const res = await as(app, user)
    .post("/api/documents/notes")
    .send({ title: "n", text: "x", collectionIds });
  expect(res.status).toBe(201);
  return res.body.data.document.id as string;
}

describe("POST /api/collections", () => {
  it("creates a collection with normalised fields and a zero count", async () => {
    const res = await as(app, ada)
      .post("/api/collections")
      .send({ name: "  Papers ", description: "To read", color: "#3366FF" });
    expect(res.status).toBe(201);
    expect(res.body.data.collection).toEqual({
      id: expect.stringMatching(/^[a-f0-9]{24}$/),
      name: "Papers",
      description: "To read",
      color: "#3366ff",
      documentCount: 0,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
    expect(res.text).not.toContain("userId");
  });

  it("rejects a duplicate name ignoring case, but other users may reuse it", async () => {
    await create(ada, { name: "Papers" });
    const dup = await as(app, ada).post("/api/collections").send({ name: "PAPERS" });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("CONFLICT");
    await create(bob, { name: "papers" });
  });

  it.each([
    {},
    { name: "" },
    { name: "x".repeat(81) },
    { name: "a", color: "red" },
    { name: "a", userId: "x" },
  ])("rejects %j", async (body) => {
    const res = await as(app, ada).post("/api/collections").send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("caps the number of collections per user", async () => {
    await CollectionModel.insertMany(
      Array.from({ length: COLLECTIONS_PER_USER_MAX }, (_, i) => ({
        userId: ada.id,
        name: `c${String(i)}`,
      })),
    );
    const res = await as(app, ada).post("/api/collections").send({ name: "one more" });
    expect(res.status).toBe(400);
    await create(bob, { name: "fine" });
  });

  it("requires a session and an allowed Origin", async () => {
    const anon = await request(app)
      .post("/api/collections")
      .set("Origin", TEST_ORIGIN)
      .send({ name: "x" });
    expect(anon.status).toBe(401);
    const foreign = await request(app)
      .post("/api/collections")
      .set("Origin", "https://evil.example")
      .set("Cookie", ada.cookie)
      .send({ name: "x" });
    expect(foreign.status).toBe(403);
    expect(await CollectionModel.countDocuments()).toBe(0);
  });
});

describe("GET /api/collections", () => {
  it("lists only the caller's collections by name, with their own document counts", async () => {
    const papers = await create(ada, { name: "papers" });
    const books = await create(ada, { name: "Books" });
    await create(ada, { name: "empty" });
    const bobs = await create(bob, { name: "Bob's" });
    await noteIn(ada, [papers]);
    await noteIn(ada, [papers, books]);
    await noteIn(bob, [bobs]);

    const res = await as(app, ada).get("/api/collections");
    expect(res.status).toBe(200);
    expect(itemsOf(res).map((c) => [c.name, c.documentCount])).toEqual([
      ["Books", 1],
      ["empty", 0],
      ["papers", 2],
    ]);
    expect(res.text).not.toContain("Bob's");
  });

  it("returns an empty list for a new user", async () => {
    const res = await as(app, ada).get("/api/collections");
    expect(res.body.data).toEqual({ items: [] });
  });
});

describe("GET /api/collections/:id", () => {
  it("returns the collection with its count", async () => {
    const id = await create(ada, { name: "Papers" });
    await noteIn(ada, [id]);
    const res = await as(app, ada).get(`/api/collections/${id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.collection).toMatchObject({ id, name: "Papers", documentCount: 1 });
  });

  it("gives the same 404 for another user's, a missing and a malformed id", async () => {
    const adas = await create(ada, { name: "Papers" });
    const bodies = [];
    for (const id of [adas, new Types.ObjectId().toString(), "nope"]) {
      const res = await as(app, bob).get(`/api/collections/${id}`);
      expect(res.status).toBe(404);
      bodies.push(res.body);
    }
    expect(bodies[0]).toEqual(bodies[1]);
    expect(bodies[1]).toEqual(bodies[2]);
  });
});

describe("PATCH /api/collections/:id", () => {
  it("renames, and sets or clears description and colour", async () => {
    const id = await create(ada, { name: "Papers", description: "d", color: "#000000" });
    const res = await as(app, ada)
      .patch(`/api/collections/${id}`)
      .send({ name: "Reading", description: null, color: "#ABCDEF" });
    expect(res.status).toBe(200);
    expect(res.body.data.collection).toMatchObject({ name: "Reading", color: "#abcdef" });
    expect(res.body.data.collection.description).toBeUndefined();
  });

  it("allows changing only the case of its own name, but not taking another's name", async () => {
    const id = await create(ada, { name: "papers" });
    await create(ada, { name: "Books" });
    const recase = await as(app, ada).patch(`/api/collections/${id}`).send({ name: "Papers" });
    expect(recase.status).toBe(200);
    const clash = await as(app, ada).patch(`/api/collections/${id}`).send({ name: "books" });
    expect(clash.status).toBe(409);
  });

  it("rejects empty and unknown updates", async () => {
    const id = await create(ada, { name: "Papers" });
    for (const body of [{}, { userId: bob.id }]) {
      const res = await as(app, ada).patch(`/api/collections/${id}`).send(body);
      expect(res.status).toBe(400);
    }
  });

  it("gives 404 for another user's collection and changes nothing", async () => {
    const id = await create(ada, { name: "Papers" });
    const res = await as(app, bob).patch(`/api/collections/${id}`).send({ name: "Mine now" });
    expect(res.status).toBe(404);
    expect((await CollectionModel.findById(id).lean())?.name).toBe("Papers");
  });
});

describe("DELETE /api/collections/:id", () => {
  it("removes the collection and its memberships but keeps every document", async () => {
    const papers = await create(ada, { name: "Papers" });
    const books = await create(ada, { name: "Books" });
    const both = await noteIn(ada, [papers, books]);
    const onlyPapers = await noteIn(ada, [papers]);

    const res = await as(app, ada).delete(`/api/collections/${papers}`);
    expect(res.status).toBe(204);
    expect((await as(app, ada).get(`/api/collections/${papers}`)).status).toBe(404);

    expect(await DocumentModel.countDocuments()).toBe(2);
    const docs = await as(app, ada).get(`/api/documents/${both}`);
    expect(docs.body.data.document.collectionIds).toEqual([books]);
    const lone = await as(app, ada).get(`/api/documents/${onlyPapers}`);
    expect(lone.body.data.document.collectionIds).toEqual([]);
  });

  it("gives 404 for another user's collection and deletes nothing", async () => {
    const id = await create(ada, { name: "Papers" });
    const doc = await noteIn(ada, [id]);
    const res = await as(app, bob).delete(`/api/collections/${id}`);
    expect(res.status).toBe(404);
    expect(await CollectionModel.exists({ _id: id })).not.toBeNull();
    expect((await DocumentModel.findById(doc).lean())?.collectionIds.map(String)).toEqual([id]);
  });

  it("requires an allowed Origin", async () => {
    const id = await create(ada, { name: "Papers" });
    const res = await request(app)
      .delete(`/api/collections/${id}`)
      .set("Origin", "https://evil.example")
      .set("Cookie", ada.cookie);
    expect(res.status).toBe(403);
    expect(await CollectionModel.exists({ _id: id })).not.toBeNull();
  });
});
