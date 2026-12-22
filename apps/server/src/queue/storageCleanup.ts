import { Queue, UnrecoverableError, type ConnectionOptions, type JobsOptions } from "bullmq";
import type { Logger } from "pino";
import { z } from "zod";
import { objectIdSchema } from "@recall/shared";
import { STORAGE_KEY_PATTERN, type StorageProvider } from "../storage";

export const STORAGE_CLEANUP_QUEUE = "storage-cleanup";
export const STORAGE_CLEANUP_JOB = "delete-object";

/** Deletes one stored file after its document was deleted. */
export const storageCleanupJobSchema = z.strictObject({
  userId: objectIdSchema,
  documentId: objectIdSchema,
  storageKey: z.string().regex(STORAGE_KEY_PATTERN),
});
export type StorageCleanupJobData = z.infer<typeof storageCleanupJobSchema>;

export const STORAGE_CLEANUP_JOB_OPTIONS: JobsOptions = {
  attempts: 8,
  backoff: { type: "exponential", delay: 10_000 },
  removeOnComplete: { age: 24 * 60 * 60, count: 1_000 },
  removeOnFail: { age: 30 * 24 * 60 * 60 },
};

export function createStorageCleanupQueue(connection: ConnectionOptions, prefix?: string) {
  return new Queue<StorageCleanupJobData>(STORAGE_CLEANUP_QUEUE, {
    connection,
    ...(prefix ? { prefix } : {}),
    defaultJobOptions: STORAGE_CLEANUP_JOB_OPTIONS,
  });
}
export type StorageCleanupQueue = ReturnType<typeof createStorageCleanupQueue>;

export type EnqueueStorageCleanup = (data: StorageCleanupJobData) => Promise<void>;

export const CLEANUP_ENQUEUE_TIMEOUT_MS = 5_000;

/** Adds the job with a deadline (see createIngestionEnqueuer for why). */
export function createStorageCleanupEnqueuer(
  queue: StorageCleanupQueue,
  timeoutMs = CLEANUP_ENQUEUE_TIMEOUT_MS,
): EnqueueStorageCleanup {
  return async (data) => {
    const parsed = storageCleanupJobSchema.parse(data);
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`Timed out after ${String(timeoutMs)} ms adding the cleanup job`));
      }, timeoutMs);
    });
    try {
      await Promise.race([
        queue.add(STORAGE_CLEANUP_JOB, parsed, { jobId: `cleanup-${parsed.documentId}` }),
        deadline,
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
}

/**
 * Worker side. The key must sit under the job's own user prefix, so a job
 * can only ever delete that user's files. Storage deletes are idempotent,
 * so retries are safe.
 */
export function createStorageCleanupProcessor(storage: StorageProvider, logger: Logger) {
  return async (job: { id?: string | undefined; data: unknown }): Promise<void> => {
    const parsed = storageCleanupJobSchema.safeParse(job.data);
    if (!parsed.success) throw new UnrecoverableError("Invalid storage cleanup job payload");
    const { userId, documentId, storageKey } = parsed.data;
    if (!storageKey.startsWith(`users/${userId}/`)) {
      throw new UnrecoverableError("Storage key does not belong to the job's user");
    }
    await storage.delete(storageKey);
    logger.info({ jobId: job.id, documentId }, "Deleted stored file for a deleted document");
  };
}
