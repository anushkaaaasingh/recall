import { readdir } from "node:fs/promises";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { Redis } from "ioredis";
import { pino } from "pino";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connectMongo, disconnectMongo } from "../src/db/mongo";
import { SESSION_COOKIE } from "../src/modules/auth/cookies";
import { Session } from "../src/modules/auth/session.model";
import { User } from "../src/modules/auth/user.model";
import { CollectionModel } from "../src/modules/collections/collection.model";
import { DocumentModel } from "../src/modules/documents/document.model";
import { titleFromFilename } from "../src/modules/documents/document.service";
import { PdfSignatureCheck } from "../src/modules/documents/upload";
import {
  createIngestionEnqueuer,
  createIngestionQueue,
  EnqueueTimeoutError,
  type EnqueueIngestion,
  type IngestionQueue,
} from "../src/queue/ingestion";
import type { StorageProvider } from "../src/storage";
import { buildTestApp, tempStorage, TEST_ORIGIN } from "./helpers/app";
import { startTestMongo } from "./helpers/mongo";
import { connectTestRedis, deleteKeys, uniquePrefix } from "./helpers/redis";

const silent = pino({ level: "silent" });
let mongo: Awaited<ReturnType<typeof startTestMongo>>;
let redis: Redis;
let queue: IngestionQueue;
const prefix = uniquePrefix();

let uploadsDir: string;
let storage: StorageProvider;

beforeAll(async () => {
  mongo = await startTestMongo();
  await connectMongo(mongo.uri, silent);
  await Promise.all([User.init(), Session.init(), DocumentModel.init(), CollectionModel.init()]);
  redis = await connectTestRedis();
  queue = createIngestionQueue(redis, prefix);
});

afterAll(async () => {
  await queue.close();
  await deleteKeys(redis, prefix);
  await redis.quit();
  await disconnectMongo();
  await mongo.stop();
});

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Session.deleteMany({}),
    DocumentModel.deleteMany({}),
    CollectionModel.deleteMany({}),
    queue.obliterate({ force: true }),
  ]);
  ({ dir: uploadsDir, storage } = tempStorage());
});

type App = ReturnType<typeof buildTestApp>;

function appWith(overrides: { maxUploadMb?: number; enqueue?: EnqueueIngestion } = {}) {
  return buildTestApp({
    env: { MAX_UPLOAD_MB: overrides.maxUploadMb ?? 25 },
    documents: {
      storage,
      enqueue: overrides.enqueue ?? createIngestionEnqueuer(queue),
      enqueueStorageCleanup: () => Promise.resolve(),
    },
  });
}

async function signUp(app: App, email = "ada@example.com"): Promise<string> {
  const res = await request(app)
    .post("/api/auth/signup")
    .set("Origin", TEST_ORIGIN)
    .send({ name: "Ada", email, password: "correct horse battery" });
  expect(res.status).toBe(201);
  const cookies = res.headers["set-cookie"] as unknown as string[];
  const cookie = cookies.find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  if (!cookie) throw new Error("No session cookie");
  return cookie.split(";")[0] ?? "";
}

const post = (app: App, path: string, cookie: string) =>
  request(app).post(path).set("Origin", TEST_ORIGIN).set("Cookie", cookie);

async function storedFiles(): Promise<string[]> {
  const entries = await readdir(uploadsDir, { recursive: true, withFileTypes: true });
  return entries.filter((e) => e.isFile()).map((e) => e.name);
}

const PDF = Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n%%EOF\n");

function pdfOfSize(bytes: number): Buffer {
  const buf = Buffer.alloc(bytes, 0x20);
  PDF.copy(buf, 0, 0, Math.min(PDF.length, bytes));
  return buf;
}

async function ownCollection(cookie: string, app: App, name = "Papers"): Promise<string> {
  const me = await request(app).get("/api/auth/me").set("Cookie", cookie);
  const collection = await CollectionModel.create({ userId: me.body.data.user.id, name });
  return collection._id.toString();
}

/** Fields that must never reach a client. */
function expectNoInternals(res: request.Response) {
  expect(res.text).not.toMatch(/storageKey|userId|activeVersion|users\//);
}

describe("POST /api/documents/notes", () => {
  it("creates a queued note, enqueues one job, and returns the note", async () => {
    const app = appWith();
    const cookie = await signUp(app);
    const res = await post(app, "/api/documents/notes", cookie).send({
      title: "  Reading list ",
      text: "Attention is all you need",
      tags: ["ML", "ml ", "Papers"],
    });

    expect(res.status).toBe(201);
    const doc = res.body.data.document;
    expect(doc).toMatchObject({
      type: "note",
      status: "queued",
      title: "Reading list",
      noteText: "Attention is all you need",
      tags: ["ml", "papers"],
      collectionIds: [],
    });
    expectNoInternals(res);

    const jobs = await queue.getJobs(["waiting"]);
    expect(jobs).toHaveLength(1);
    const stored = await DocumentModel.findById(doc.id).lean();
    expect(jobs[0]?.data).toEqual({
      documentId: doc.id,
      userId: stored?.userId.toString(),
      version: 0,
    });
  });

  it("rejects invalid input with field errors and creates nothing", async () => {
    const app = appWith();
    const cookie = await signUp(app);
    const res = await post(app, "/api/documents/notes", cookie).send({ title: "", extra: 1 });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(Object.keys(res.body.error.fieldErrors as object)).toEqual(
      expect.arrayContaining(["title", "text"]),
    );
    expect(await DocumentModel.countDocuments()).toBe(0);
  });

  it("requires a session and an allowed Origin", async () => {
    const app = appWith();
    const anon = await request(app)
      .post("/api/documents/notes")
      .set("Origin", TEST_ORIGIN)
      .send({ title: "t", text: "x" });
    expect(anon.status).toBe(401);

    const cookie = await signUp(app);
    const foreign = await request(app)
      .post("/api/documents/notes")
      .set("Origin", "https://evil.example")
      .set("Cookie", cookie)
      .send({ title: "t", text: "x" });
    expect(foreign.status).toBe(403);
    expect(await DocumentModel.countDocuments()).toBe(0);
  });

  it("accepts the user's own collections and rejects another user's like a missing one", async () => {
    const app = appWith();
    const ada = await signUp(app);
    const bob = await signUp(app, "bob@example.com");
    const adaCollection = await ownCollection(ada, app);
    const bobCollection = await ownCollection(bob, app);

    const ok = await post(app, "/api/documents/notes", ada).send({
      title: "t",
      text: "x",
      collectionIds: [adaCollection],
    });
    expect(ok.status).toBe(201);
    expect(ok.body.data.document.collectionIds).toEqual([adaCollection]);

    const foreign = await post(app, "/api/documents/notes", ada).send({
      title: "t",
      text: "x",
      collectionIds: [adaCollection, bobCollection],
    });
    const missing = await post(app, "/api/documents/notes", ada).send({
      title: "t",
      text: "x",
      collectionIds: ["0123456789abcdef01234567"],
    });
    for (const res of [foreign, missing]) {
      expect(res.status).toBe(400);
      expect(res.body.error.fieldErrors).toEqual({
        collectionIds: ["One or more collections don't exist."],
      });
    }
    expect(await DocumentModel.countDocuments()).toBe(1);
  });

  it("marks the document failed with QUEUE_UNAVAILABLE when the queue rejects", async () => {
    const app = appWith({ enqueue: () => Promise.reject(new Error("Redis down")) });
    const cookie = await signUp(app);
    const res = await post(app, "/api/documents/notes", cookie).send({ title: "t", text: "x" });

    expect(res.status).toBe(201);
    expect(res.body.data.document).toMatchObject({
      status: "failed",
      noteText: "x",
      processingError: { code: "QUEUE_UNAVAILABLE", message: expect.any(String) },
    });
    expect(res.text).not.toContain("Redis down");
    const stored = await DocumentModel.findById(res.body.data.document.id).lean();
    expect(stored?.status).toBe("failed");
  });

  it("gives up after the deadline when Redis is unreachable instead of hanging", async () => {
    // Nothing listens on port 1; ioredis keeps retrying and queues commands, as in an outage.
    const dead = new Redis("redis://127.0.0.1:1", { maxRetriesPerRequest: null });
    dead.on("error", () => undefined);
    const deadQueue = createIngestionQueue(dead, uniquePrefix());
    deadQueue.on("error", () => undefined);
    try {
      const enqueue = createIngestionEnqueuer(deadQueue, 300);
      await expect(
        enqueue({
          documentId: "0123456789abcdef01234567",
          userId: "0123456789abcdef01234567",
          version: 0,
        }),
      ).rejects.toBeInstanceOf(EnqueueTimeoutError);

      const app = appWith({ enqueue });
      const cookie = await signUp(app);
      const res = await post(app, "/api/documents/notes", cookie).send({ title: "t", text: "x" });
      expect(res.status).toBe(201);
      expect(res.body.data.document.status).toBe("failed");
    } finally {
      dead.disconnect();
      void deadQueue.close().catch(() => undefined);
    }
  });
});

describe("POST /api/documents/url", () => {
  it("saves (without fetching) a normalised URL, titled with the URL until extraction", async () => {
    const app = appWith();
    const cookie = await signUp(app);
    const res = await post(app, "/api/documents/url", cookie).send({
      url: " https://example.com/post?id=1#comments ",
    });

    expect(res.status).toBe(201);
    expect(res.body.data.document).toMatchObject({
      type: "url",
      status: "queued",
      sourceUrl: "https://example.com/post?id=1",
      title: "https://example.com/post?id=1",
    });
    expectNoInternals(res);
    const stored = await DocumentModel.findById(res.body.data.document.id).lean();
    expect(stored?.autoTitle).toBe(true);
    expect(await queue.getJobCountByTypes("waiting")).toBe(1);
  });

  it("keeps a title the user typed", async () => {
    const app = appWith();
    const cookie = await signUp(app);
    const res = await post(app, "/api/documents/url", cookie).send({
      url: "https://example.com/a",
      title: "My title",
    });
    expect(res.body.data.document.title).toBe("My title");
    const stored = await DocumentModel.findById(res.body.data.document.id).lean();
    expect(stored?.autoTitle).toBe(false);
  });

  it("returns 409 with the existing id for a duplicate, but other users can save it too", async () => {
    const app = appWith();
    const ada = await signUp(app);
    const first = await post(app, "/api/documents/url", ada).send({ url: "https://example.com/a" });
    const again = await post(app, "/api/documents/url", ada).send({
      url: "https://example.com/a#section",
    });

    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({
      code: "CONFLICT",
      details: { existingDocumentId: first.body.data.document.id },
    });

    const bob = await signUp(app, "bob@example.com");
    const bobs = await post(app, "/api/documents/url", bob).send({ url: "https://example.com/a" });
    expect(bobs.status).toBe(201);
    expect(await DocumentModel.countDocuments()).toBe(2);
    expect(await queue.getJobCountByTypes("waiting")).toBe(2);
  });

  it.each([
    ["ftp://example.com/file"],
    ["https://user:secret@example.com/"],
    ["not a url"],
    ["javascript:alert(1)"],
  ])("rejects %s", async (url) => {
    const app = appWith();
    const cookie = await signUp(app);
    const res = await post(app, "/api/documents/url", cookie).send({ url });
    expect(res.status).toBe(400);
    expect(res.body.error.fieldErrors.url).toBeDefined();
  });
});

describe("GET /api/documents/:id/file", () => {
  async function uploaded(app: App, cookie: string): Promise<string> {
    const res = await post(app, "/api/documents/upload", cookie).attach("file", PDF, {
      filename: "ctmc notes.pdf",
      contentType: "application/pdf",
    });
    expect(res.status).toBe(201);
    return res.body.data.document.id as string;
  }

  it("serves the owner's original PDF inline, as a PDF only", async () => {
    const app = appWith();
    const cookie = await signUp(app);
    const id = await uploaded(app, cookie);
    const res = await request(app)
      .get(`/api/documents/${id}/file`)
      .set("Cookie", cookie)
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on("data", (c: Buffer) => chunks.push(c));
        r.on("end", () => {
          done(null, Buffer.concat(chunks));
        });
      });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("application/pdf");
    expect(res.headers["content-disposition"]).toBe('inline; filename="ctmc notes.pdf"');
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect((res.body as Buffer).equals(PDF)).toBe(true);
  });

  it("is a 404 for another user's PDF and for notes, and 401 when signed out", async () => {
    const app = appWith();
    const ada = await signUp(app);
    const bob = await signUp(app, "bob@example.com");
    const id = await uploaded(app, ada);

    const other = await request(app).get(`/api/documents/${id}/file`).set("Cookie", bob);
    expect(other.status).toBe(404);
    expect(other.headers["content-type"]).not.toBe("application/pdf");

    const note = await post(app, "/api/documents/notes", ada).send({ title: "n", text: "hello" });
    const noteFile = await request(app)
      .get(`/api/documents/${String(note.body.data.document.id)}/file`)
      .set("Cookie", ada);
    expect(noteFile.status).toBe(404);

    expect((await request(app).get(`/api/documents/${id}/file`)).status).toBe(401);
  });
});

describe("POST /api/documents/upload", () => {
  it("streams the PDF into private storage and creates a queued document", async () => {
    const app = appWith();
    const cookie = await signUp(app);
    const res = await post(app, "/api/documents/upload", cookie)
      .field("tags", "Reports")
      .field("tags", "2026")
      .attach("file", PDF, { filename: "Quarterly  report.PDF", contentType: "text/plain" });

    expect(res.status).toBe(201);
    expect(res.body.data.document).toMatchObject({
      type: "pdf",
      status: "queued",
      title: "Quarterly report",
      mimeType: "application/pdf",
      sizeBytes: PDF.length,
      tags: ["reports", "2026"],
    });
    expectNoInternals(res);

    const stored = await DocumentModel.findById(res.body.data.document.id).lean();
    expect(stored?.autoTitle).toBe(true);
    expect(stored?.storageKey).toMatch(new RegExp(`^users/${String(stored?.userId)}/`));
    const bytes = await buffer(await storage.getStream(stored?.storageKey ?? ""));
    expect(bytes.equals(PDF)).toBe(true);
    expect(await queue.getJobCountByTypes("waiting")).toBe(1);
  });

  it("uses the title field when given, in any field order", async () => {
    const app = appWith();
    const cookie = await signUp(app);
    const res = await post(app, "/api/documents/upload", cookie)
      .attach("file", PDF, "x.pdf")
      .field("title", "Named");
    expect(res.status).toBe(201);
    expect(res.body.data.document.title).toBe("Named");
  });

  it("rejects a disguised file (.pdf name, not PDF bytes) and stores nothing", async () => {
    const app = appWith();
    const cookie = await signUp(app);
    const res = await post(app, "/api/documents/upload", cookie).attach(
      "file",
      Buffer.from("MZ\x90\x00 definitely not a pdf"),
      { filename: "invoice.pdf", contentType: "application/pdf" },
    );
    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe("UNSUPPORTED_FILE_TYPE");
    expect(await storedFiles()).toEqual([]);
    expect(await DocumentModel.countDocuments()).toBe(0);
  });

  it.each([
    ["a non-.pdf name", PDF, "notes.txt"],
    ["an empty file", Buffer.alloc(0), "empty.pdf"],
    ["a file shorter than the signature", Buffer.from("%PD"), "short.pdf"],
  ])("rejects %s with UNSUPPORTED_FILE_TYPE", async (_label, bytes, filename) => {
    const app = appWith();
    const cookie = await signUp(app);
    const res = await post(app, "/api/documents/upload", cookie).attach("file", bytes, filename);
    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe("UNSUPPORTED_FILE_TYPE");
    expect(await storedFiles()).toEqual([]);
  });

  it("accepts a file of exactly the limit and rejects one byte more, storing nothing", async () => {
    const app = appWith({ maxUploadMb: 1 });
    const cookie = await signUp(app);
    const limit = 1024 * 1024;

    const atLimit = await post(app, "/api/documents/upload", cookie).attach(
      "file",
      pdfOfSize(limit),
      "max.pdf",
    );
    expect(atLimit.status).toBe(201);
    expect(atLimit.body.data.document.sizeBytes).toBe(limit);

    const over = await post(app, "/api/documents/upload", cookie).attach(
      "file",
      pdfOfSize(limit + 1),
      "over.pdf",
    );
    expect(over.status).toBe(413);
    expect(over.body.error).toMatchObject({
      code: "FILE_TOO_LARGE",
      message: "PDFs can be at most 1 MB.",
    });
    expect(await storedFiles()).toHaveLength(1);
    expect(await DocumentModel.countDocuments()).toBe(1);
  });

  it("rejects a request whose declared size is far over the limit without reading it", async () => {
    const app = appWith({ maxUploadMb: 1 });
    const cookie = await signUp(app);
    const res = await post(app, "/api/documents/upload", cookie)
      .set("Content-Type", "multipart/form-data; boundary=x")
      .set("Content-Length", String(50 * 1024 * 1024))
      .send("--x\r\n");
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe("FILE_TOO_LARGE");
    expect(await storedFiles()).toEqual([]);
  });

  it.each([
    ["no file", (r: request.Test) => r.field("title", "t"), 400],
    [
      "two files",
      (r: request.Test) => r.attach("file", PDF, "a.pdf").attach("file", PDF, "b.pdf"),
      400,
    ],
    ["a file under another field name", (r: request.Test) => r.attach("doc", PDF, "a.pdf"), 400],
    [
      "an unknown text field",
      (r: request.Test) => r.attach("file", PDF, "a.pdf").field("storageKey", "users/x"),
      400,
    ],
    [
      "a repeated title",
      (r: request.Test) => r.attach("file", PDF, "a.pdf").field("title", "a").field("title", "b"),
      400,
    ],
    [
      "too many tags",
      (r: request.Test) => {
        let req = r.attach("file", PDF, "a.pdf");
        for (let i = 0; i < 21; i++) req = req.field("tags", `t${String(i)}`);
        return req;
      },
      400,
    ],
  ])("rejects %s and leaves no stored file", async (_label, build, status) => {
    const app = appWith();
    const cookie = await signUp(app);
    const res = await build(post(app, "/api/documents/upload", cookie));
    expect(res.status).toBe(status);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(await storedFiles()).toEqual([]);
    expect(await DocumentModel.countDocuments()).toBe(0);
  });

  it("deletes the stored file when the collection check fails", async () => {
    const app = appWith();
    const ada = await signUp(app);
    const bob = await signUp(app, "bob@example.com");
    const bobCollection = await ownCollection(bob, app);
    const res = await post(app, "/api/documents/upload", ada)
      .field("collectionIds", bobCollection)
      .attach("file", PDF, "a.pdf");
    expect(res.status).toBe(400);
    expect(await storedFiles()).toEqual([]);
  });

  it("deletes the stored file when saving the document fails", async () => {
    const app = appWith();
    const cookie = await signUp(app);
    const spy = vi.spyOn(DocumentModel, "create").mockRejectedValueOnce(new Error("db down"));
    try {
      const res = await post(app, "/api/documents/upload", cookie).attach("file", PDF, "a.pdf");
      expect(res.status).toBe(500);
      expect(res.body.error.code).toBe("INTERNAL_ERROR");
      expect(res.text).not.toContain("db down");
    } finally {
      spy.mockRestore();
    }
    expect(await storedFiles()).toEqual([]);
  });

  it("requires a session and an allowed Origin before storing anything", async () => {
    const app = appWith();
    const anon = await request(app)
      .post("/api/documents/upload")
      .set("Origin", TEST_ORIGIN)
      .attach("file", PDF, "a.pdf");
    expect(anon.status).toBe(401);

    const cookie = await signUp(app);
    const foreign = await request(app)
      .post("/api/documents/upload")
      .set("Origin", "https://evil.example")
      .set("Cookie", cookie)
      .attach("file", PDF, "a.pdf");
    expect(foreign.status).toBe(403);
    expect(await storedFiles()).toEqual([]);
  });

  it("rejects a non-multipart body", async () => {
    const app = appWith();
    const cookie = await signUp(app);
    const res = await post(app, "/api/documents/upload", cookie).send({ file: "%PDF-" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });
});

describe("upload helpers", () => {
  it("PdfSignatureCheck accepts a signature split across chunks and passes every byte on", async () => {
    const check = Readable.from([
      Buffer.from("%P"),
      Buffer.from("DF"),
      Buffer.from("-1.4 rest"),
    ]).pipe(new PdfSignatureCheck());
    expect((await buffer(check)).toString()).toBe("%PDF-1.4 rest");
  });

  it("titleFromFilename strips the extension and control characters", () => {
    expect(titleFromFilename("Report.final.PDF", 300)).toBe("Report.final");
    expect(titleFromFilename("a\u0000b\nc.pdf", 300)).toBe("a b c");
    expect(titleFromFilename(".pdf", 300)).toBe("Untitled PDF");
    expect(titleFromFilename(`${"x".repeat(400)}.pdf`, 300)).toHaveLength(300);
  });
});
