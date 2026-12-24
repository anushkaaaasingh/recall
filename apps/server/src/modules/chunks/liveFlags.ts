import { trusted, type Types } from "mongoose";
import { DocumentModel } from "../documents/document.model";
import { ChunkModel } from "./chunk.model";

/**
 * Sets each chunk's `live` flag (D24) from its document's `indexedVersion`: chunks of the
 * indexed version become live, every other chunk does not. The worker keeps the flag current;
 * this backfills chunks written before the flag existed (run by `pnpm db:indexes`) and repairs
 * any drift. Idempotent. Works document by document, so memory stays flat.
 */
export async function repairLiveFlags(): Promise<{ documents: number; changed: number }> {
  let documents = 0;
  let changed = 0;
  const cursor = DocumentModel.find({ indexedVersion: trusted({ $ne: null }) })
    .select("_id userId indexedVersion")
    .lean()
    .cursor();
  for await (const doc of cursor) {
    const version = doc.indexedVersion;
    if (version == null) continue;
    documents += 1;
    const on = await ChunkModel.updateMany(
      {
        documentId: doc._id,
        userId: doc.userId,
        ingestVersion: version,
        // `$ne` also matches chunks written before the field existed.
        live: trusted({ $ne: true }),
      },
      { $set: { live: true } },
    );
    const off = await ChunkModel.updateMany(
      {
        documentId: doc._id,
        userId: doc.userId,
        ingestVersion: trusted({ $ne: version }),
        live: true,
      },
      { $set: { live: false } },
    );
    changed += on.modifiedCount + off.modifiedCount;
  }
  // Chunks of documents that never became ready are never live.
  const ready = (await DocumentModel.distinct("_id", {
    indexedVersion: trusted({ $ne: null }),
  })) as Types.ObjectId[];
  const orphans = await ChunkModel.updateMany(
    { live: true, documentId: trusted({ $nin: ready }) },
    { $set: { live: false } },
  );
  changed += orphans.modifiedCount;
  return { documents, changed };
}
