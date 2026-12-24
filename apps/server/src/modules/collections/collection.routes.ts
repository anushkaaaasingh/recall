import {
  COLLECTIONS_PER_USER_MAX,
  createCollectionSchema,
  updateCollectionSchema,
  type CollectionWithCount,
} from "@recall/shared";
import { Router } from "express";
import { Types } from "mongoose";
import { AppError, validationError } from "../../lib/errors";
import { parseInput, sendSuccess } from "../../lib/http";
import { getAuth, requireAuth } from "../../middleware/requireAuth";
import { ChunkModel } from "../chunks/chunk.model";
import { DocumentModel } from "../documents/document.model";
import { isDuplicateKeyError } from "../documents/document.service";
import {
  CollectionModel,
  NAME_COLLATION,
  toPublicCollection,
  type CollectionRecord,
} from "./collection.model";

const collectionNotFound = () => new AppError(404, "NOT_FOUND", "Collection not found.");
const duplicateName = () =>
  new AppError(409, "CONFLICT", "You already have a collection with this name.");

/** Malformed, missing and other users' ids all give the same 404. */
async function findOwnedCollection(userId: string, id: string): Promise<CollectionRecord> {
  if (!/^[a-f0-9]{24}$/i.test(id)) throw collectionNotFound();
  const collection = await CollectionModel.findOne({ _id: id, userId }).lean<CollectionRecord>();
  if (!collection) throw collectionNotFound();
  return collection;
}

/** Document counts per collection, for this user's documents only. */
async function countDocuments(
  userId: string,
  collectionIds: Types.ObjectId[],
): Promise<Map<string, number>> {
  if (collectionIds.length === 0) return new Map();
  const rows = await DocumentModel.aggregate<{ _id: Types.ObjectId; count: number }>([
    { $match: { userId: new Types.ObjectId(userId), collectionIds: { $in: collectionIds } } },
    { $unwind: "$collectionIds" },
    { $match: { collectionIds: { $in: collectionIds } } },
    { $group: { _id: "$collectionIds", count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((row) => [row._id.toString(), row.count]));
}

function withCount(collection: CollectionRecord, counts: Map<string, number>): CollectionWithCount {
  return {
    ...toPublicCollection(collection),
    documentCount: counts.get(collection._id.toString()) ?? 0,
  };
}

export function collectionsRouter(): Router {
  const router = Router();
  router.use(requireAuth);

  router.get("/", async (req, res) => {
    const { userId } = getAuth(req);
    const collections = await CollectionModel.find({ userId })
      .sort({ name: 1, _id: 1 })
      .collation(NAME_COLLATION)
      .limit(COLLECTIONS_PER_USER_MAX)
      .lean<CollectionRecord[]>();
    const counts = await countDocuments(
      userId,
      collections.map((c) => c._id),
    );
    sendSuccess(res, { items: collections.map((c) => withCount(c, counts)) });
  });

  router.post("/", async (req, res) => {
    const { userId } = getAuth(req);
    const input = parseInput(createCollectionSchema, req.body);
    if ((await CollectionModel.countDocuments({ userId })) >= COLLECTIONS_PER_USER_MAX) {
      throw validationError(
        undefined,
        `You can have at most ${String(COLLECTIONS_PER_USER_MAX)} collections.`,
      );
    }
    let collection;
    try {
      collection = await CollectionModel.create({
        userId,
        name: input.name,
        ...(input.description ? { description: input.description } : {}),
        ...(input.color ? { color: input.color } : {}),
      });
    } catch (err) {
      // The case-insensitive unique index decides, so concurrent creates can't both win.
      if (isDuplicateKeyError(err)) throw duplicateName();
      throw err;
    }
    sendSuccess(res, { collection: withCount(collection.toObject(), new Map()) }, 201);
  });

  router.get("/:id", async (req, res) => {
    const { userId } = getAuth(req);
    const collection = await findOwnedCollection(userId, req.params.id);
    const counts = await countDocuments(userId, [collection._id]);
    // Members are listed with GET /documents?collectionId=<id> (filters, sorting, pagination).
    sendSuccess(res, { collection: withCount(collection, counts) });
  });

  router.patch("/:id", async (req, res) => {
    const { userId } = getAuth(req);
    const existing = await findOwnedCollection(userId, req.params.id);
    const input = parseInput(updateCollectionSchema, req.body);

    const $set: Record<string, unknown> = {};
    const $unset: Record<string, ""> = {};
    if (input.name !== undefined) $set.name = input.name;
    for (const field of ["description", "color"] as const) {
      const value = input[field];
      if (value === null) $unset[field] = "";
      else if (value !== undefined) $set[field] = value;
    }

    let updated;
    try {
      updated = await CollectionModel.findOneAndUpdate(
        { _id: existing._id, userId },
        {
          ...(Object.keys($set).length > 0 ? { $set } : {}),
          ...(Object.keys($unset).length > 0 ? { $unset } : {}),
        },
        { returnDocument: "after", runValidators: true },
      ).lean<CollectionRecord>();
    } catch (err) {
      if (isDuplicateKeyError(err)) throw duplicateName();
      throw err;
    }
    if (!updated) throw collectionNotFound(); // deleted concurrently
    const counts = await countDocuments(userId, [updated._id]);
    sendSuccess(res, { collection: withCount(updated, counts) });
  });

  /** Removes the collection and its memberships. Documents are never deleted (API_SPEC §4). */
  router.delete("/:id", async (req, res) => {
    const { userId } = getAuth(req);
    const existing = await findOwnedCollection(userId, req.params.id);
    await CollectionModel.deleteOne({ _id: existing._id, userId });
    await DocumentModel.updateMany(
      { userId, collectionIds: existing._id },
      { $pull: { collectionIds: existing._id } },
    );
    await ChunkModel.updateMany(
      { userId, collectionIds: existing._id },
      { $pull: { collectionIds: existing._id } },
    );
    res.status(204).end();
  });

  return router;
}
