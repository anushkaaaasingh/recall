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

/** What the API needs from the queue. Injected so tests can simulate an outage. */
export type EnqueueIngestion = (data: IngestionJobData) => Promise<void>;

export const ENQUEUE_TIMEOUT_MS = 5_000;

export class EnqueueTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Timed out after ${String(timeoutMs)} ms adding the ingestion job`);
    this.name = "EnqueueTimeoutError";
  }
}

/**
 * Wraps `enqueueIngestion` with a deadline. The shared Redis client retries
 * forever while Redis is down (BullMQ needs that for workers), so without a
 * deadline an API request would hang instead of reporting the outage.
 */
export function createIngestionEnqueuer(
  queue: IngestionQueue,
  timeoutMs = ENQUEUE_TIMEOUT_MS,
): EnqueueIngestion {
  return async (data) => {
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new EnqueueTimeoutError(timeoutMs));
      }, timeoutMs);
    });
    try {
      await Promise.race([enqueueIngestion(queue, data), deadline]);
    } finally {
      clearTimeout(timer);
    }
  };
}
