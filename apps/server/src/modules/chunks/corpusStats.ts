import { model, Schema, trusted, Types } from "mongoose";
import { DocumentModel } from "../documents/document.model";
import { ChunkModel } from "./chunk.model";

/**
 * Per-user BM25 corpus statistics (D21): number of live chunks (N) and their total token
 * length (for avgdl). Kept up to date incrementally when a document becomes ready or is
 * deleted, so search never scans every chunk to compute them.
 */
const corpusStatsSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    chunkCount: { type: Number, required: true, default: 0 },
    totalLength: { type: Number, required: true, default: 0 },
  },
  { timestamps: { createdAt: false, updatedAt: true } },
);

export const CorpusStatsModel = model("CorpusStats", corpusStatsSchema, "corpus_stats");

export async function applyCorpusDelta(
  userId: Types.ObjectId | string,
  delta: { chunkCount: number; totalLength: number },
): Promise<void> {
  if (delta.chunkCount === 0 && delta.totalLength === 0) return;
  await CorpusStatsModel.updateOne(
    { userId },
    { $inc: { chunkCount: delta.chunkCount, totalLength: delta.totalLength } },
    { upsert: true },
  );
}

export async function getCorpusStats(userId: Types.ObjectId | string) {
  const stats = await CorpusStatsModel.findOne({ userId }).lean();
  return { chunkCount: stats?.chunkCount ?? 0, totalLength: stats?.totalLength ?? 0 };
}

/**
 * Recomputes a user's statistics from their live chunks (each ready document's
 * indexedVersion). Repairs drift if a worker crashed between a swap and its stats update.
 */
export async function recomputeCorpusStats(userId: Types.ObjectId | string) {
  const owner = new Types.ObjectId(userId.toString());
  const live = await DocumentModel.find({ userId: owner, indexedVersion: trusted({ $ne: null }) })
    .select("_id indexedVersion")
    .lean();
  let chunkCount = 0;
  let totalLength = 0;
  if (live.length > 0) {
    const [row] = await ChunkModel.aggregate<{ count: number; length: number }>([
      {
        $match: {
          userId: owner,
          $or: live.map((d) => ({ documentId: d._id, ingestVersion: d.indexedVersion })),
        },
      },
      { $group: { _id: null, count: { $sum: 1 }, length: { $sum: "$length" } } },
    ]);
    chunkCount = row?.count ?? 0;
    totalLength = row?.length ?? 0;
  }
  await CorpusStatsModel.updateOne(
    { userId: owner },
    { $set: { chunkCount, totalLength } },
    { upsert: true },
  );
  return { chunkCount, totalLength };
}
