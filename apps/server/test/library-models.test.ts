import { collectionSchema, documentDetailSchema, documentSummarySchema } from "@recall/shared";
import { Types } from "mongoose";
import { pino } from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connectMongo, disconnectMongo } from "../src/db/mongo";
import {
  CollectionModel,
  NAME_COLLATION,
  toPublicCollection,
} from "../src/modules/collections/collection.model";
import {
  DocumentModel,
  toDocumentDetail,
  toDocumentSummary,
} from "../src/modules/documents/document.model";
import { startTestMongo } from "./helpers/mongo";

let mongo: Awaited<ReturnType<typeof startTestMongo>>;
const alice = new Types.ObjectId();
const bob = new Types.ObjectId();

beforeAll(async () => {
  mongo = await startTestMongo();
  await connectMongo(mongo.uri, pino({ level: "silent" }));
  await Promise.all([DocumentModel.init(), CollectionModel.init()]);
});

afterAll(async () => {
  await disconnectMongo();
  await mongo.stop();
});

beforeEach(async () => {
  await Promise.all([DocumentModel.deleteMany({}), CollectionModel.deleteMany({})]);
});

const saveUrl = (userId: Types.ObjectId, sourceUrl: string) =>
  DocumentModel.create({ userId, type: "url", title: sourceUrl, sourceUrl });

describe("Document model", () => {
  it("defaults new documents to queued, version 0, no tags or collections", async () => {
    const doc = await DocumentModel.create({
      userId: alice,
      type: "note",
      title: "n",
      noteText: "x",
    });
    expect(doc.status).toBe("queued");
    expect(doc.activeVersion).toBe(0);
    expect([...doc.tags]).toEqual([]);
    expect([...doc.collectionIds]).toEqual([]);
  });

  it("rejects unknown types and statuses", async () => {
    // `as never`: these values are deliberately outside the typed enums.
    await expect(
      DocumentModel.create({ userId: alice, type: "docx", title: "x" } as never),
    ).rejects.toThrow(/type/);
    await expect(
      DocumentModel.create({ userId: alice, type: "note", title: "x", status: "done" } as never),
    ).rejects.toThrow(/status/);
  });

  it("stores one copy of a URL per user, enforced by the database", async () => {
    await saveUrl(alice, "https://example.com/a");
    await expect(saveUrl(alice, "https://example.com/a")).rejects.toMatchObject({ code: 11000 });
    await expect(saveUrl(bob, "https://example.com/a")).resolves.toBeDefined();
  });

  it("does not apply the URL uniqueness rule to notes or PDFs", async () => {
    await DocumentModel.create({ userId: alice, type: "note", title: "a", noteText: "x" });
    await DocumentModel.create({ userId: alice, type: "note", title: "b", noteText: "y" });
    await DocumentModel.create({ userId: alice, type: "pdf", title: "c", storageKey: "k1" });
    await DocumentModel.create({ userId: alice, type: "pdf", title: "d", storageKey: "k2" });
    expect(await DocumentModel.countDocuments({ userId: alice })).toBe(4);
  });

  it("excludes note text from queries unless asked for", async () => {
    await DocumentModel.create({
      userId: alice,
      type: "note",
      title: "n",
      noteText: "secret body",
    });
    const listed = await DocumentModel.findOne({ userId: alice }).lean();
    expect(listed).not.toHaveProperty("noteText");
    const detailed = await DocumentModel.findOne({ userId: alice }).select("+noteText").lean();
    expect(detailed?.noteText).toBe("secret body");
  });

  it("sorts titles case-insensitively with the indexed collation", async () => {
    for (const title of ["banana", "Apple", "cherry"]) {
      await DocumentModel.create({ userId: alice, type: "note", title, noteText: "x" });
    }
    const docs = await DocumentModel.find({ userId: alice })
      .sort({ title: 1 })
      .collation(NAME_COLLATION)
      .lean();
    expect(docs.map((d) => d.title)).toEqual(["Apple", "banana", "cherry"]);
  });

  it("has userId-first indexes for every list filter and sort", async () => {
    const keys = (await DocumentModel.collection.indexes()).map((i) => JSON.stringify(i.key));
    for (const expected of [
      { userId: 1, createdAt: -1 },
      { userId: 1, updatedAt: -1 },
      { userId: 1, type: 1, status: 1 },
      { userId: 1, tags: 1 },
      { userId: 1, collectionIds: 1 },
      { userId: 1, title: 1 },
      { userId: 1, sourceUrl: 1 },
    ]) {
      expect(keys).toContain(JSON.stringify(expected));
    }
  });
});

describe("document mappers", () => {
  it("produce the strict public shape and never leak internal fields", async () => {
    const doc = await DocumentModel.create({
      userId: alice,
      type: "pdf",
      title: "Paper",
      storageKey: "users/a/b.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1234,
      tags: ["ml"],
      collectionIds: [new Types.ObjectId()],
      processingError: { code: "QUEUE_UNAVAILABLE", message: "Try again later." },
    });
    const summary = toDocumentSummary(doc.toObject());
    expect(documentSummarySchema.parse(summary)).toEqual(summary);
    const json = JSON.stringify(summary);
    for (const internal of [
      "storageKey",
      "users/a/b.pdf",
      "userId",
      "activeVersion",
      alice.toString(),
    ]) {
      expect(json).not.toContain(internal);
    }
  });

  it("include note text in the detail view of notes only", async () => {
    const note = await DocumentModel.create({
      userId: alice,
      type: "note",
      title: "n",
      noteText: "body",
    });
    const detail = toDocumentDetail(note.toObject());
    expect(documentDetailSchema.parse(detail).noteText).toBe("body");

    const url = await saveUrl(alice, "https://example.com/");
    expect(toDocumentDetail(url.toObject())).not.toHaveProperty("noteText");
  });
});

describe("Collection model", () => {
  it("makes names unique per user, ignoring case", async () => {
    await CollectionModel.create({ userId: alice, name: "Papers" });
    await expect(CollectionModel.create({ userId: alice, name: "papers" })).rejects.toMatchObject({
      code: 11000,
    });
    await expect(CollectionModel.create({ userId: bob, name: "Papers" })).resolves.toBeDefined();
  });

  it("maps to the strict public shape", async () => {
    const collection = await CollectionModel.create({
      userId: alice,
      name: "Papers",
      color: "#aabbcc",
    });
    const pub = toPublicCollection(collection.toObject());
    expect(collectionSchema.parse(pub)).toEqual(pub);
    expect(JSON.stringify(pub)).not.toContain(alice.toString());
  });
});
