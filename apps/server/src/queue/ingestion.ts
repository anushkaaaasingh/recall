import { Queue, type ConnectionOptions, type JobsOptions } from "bullmq";
import { z } from "zod";
import { objectIdSchema } from "@recall/shared";

export const INGESTION_QUEUE = "ingestion";
export const INGESTION_JOB = "ingest";

/**
 * Jobs carry identifiers only, never file bytes or text (ARCHITECTURE §4):
 * the worker reloads everything from MongoDB with an ownership-scoped query.
 */
export const ingestionJobSchema = z.strictObject({
  documentId: objectIdSchema,
  userId: objectIdSchema,
  version: z.number().int().min(0),
});
export type IngestionJobData = z.infer<typeof ingestionJobSchema>;

export const INGESTION_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: { type: "exponential", delay: 5_000 },
  removeOnComplete: { age: 24 * 60 * 60, count: 1_000 },
  removeOnFail: { age: 7 * 24 * 60 * 60 },
};

/** Same document + version → same id, so repeated enqueues collapse into one job. */
export function ingestionJobId({ documentId, version }: IngestionJobData): string {
  return `${documentId}-v${String(version)}`;
}

export function createIngestionQueue(connection: ConnectionOptions, prefix?: string) {
  return new Queue<IngestionJobData>(INGESTION_QUEUE, {
    connection,
    ...(prefix ? { prefix } : {}),
    defaultJobOptions: INGESTION_JOB_OPTIONS,
  });
}

export type IngestionQueue = ReturnType<typeof createIngestionQueue>;

export async function enqueueIngestion(queue: IngestionQueue, data: IngestionJobData) {
  const parsed = ingestionJobSchema.parse(data);
  return queue.add(INGESTION_JOB, parsed, { jobId: ingestionJobId(parsed) });
}
