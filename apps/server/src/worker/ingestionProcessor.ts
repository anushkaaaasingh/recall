import { UnrecoverableError, type Job } from "bullmq";
import type { Logger } from "pino";
import { DocumentModel } from "../modules/documents/document.model";
import { ingestionJobSchema, type IngestionJobData } from "../queue/ingestion";

/** Recorded until Week 3 adds extraction (decision D15): honest, not "processing". */
export const AWAITING_EXTRACTION = "awaiting-extraction";

export type IngestionResult =
  | { outcome: "recorded"; stage: typeof AWAITING_EXTRACTION }
  | { outcome: "skipped"; reason: "not-found" | "stale-version" | "not-queued" };

export function createIngestionProcessor(logger: Logger) {
  return async (job: Pick<Job<IngestionJobData>, "id" | "data">): Promise<IngestionResult> => {
    const parsed = ingestionJobSchema.safeParse(job.data);
    if (!parsed.success) {
      // A malformed payload will never succeed: fail without retries.
      throw new UnrecoverableError("Invalid ingestion job payload");
    }
    const { documentId, userId, version } = parsed.data;
    const log = logger.child({ jobId: job.id, documentId });

    // Ownership is part of the query: a job can't touch another user's document.
    const doc = await DocumentModel.findOne({ _id: documentId, userId })
      .select("activeVersion status")
      .lean();
    if (!doc) {
      log.warn("Document not found for its owner (deleted or mismatched); skipping");
      return { outcome: "skipped", reason: "not-found" };
    }
    if (doc.activeVersion !== version) {
      log.info({ version, activeVersion: doc.activeVersion }, "Stale job version; skipping");
      return { outcome: "skipped", reason: "stale-version" };
    }
    if (doc.status !== "queued") {
      return { outcome: "skipped", reason: "not-queued" };
    }

    // Conditional update so a concurrent edit (new version) or delete wins.
    const result = await DocumentModel.updateOne(
      { _id: documentId, userId, activeVersion: version, status: "queued" },
      { $set: { processingStage: AWAITING_EXTRACTION } },
    );
    if (result.matchedCount === 0) return { outcome: "skipped", reason: "stale-version" };

    log.info({ stage: AWAITING_EXTRACTION }, "Ingestion job recorded");
    return { outcome: "recorded", stage: AWAITING_EXTRACTION };
  };
}
