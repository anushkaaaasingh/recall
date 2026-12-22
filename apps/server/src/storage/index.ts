import path from "node:path";
import type { WorkerEnv } from "../config/env";
import { LocalDiskStorage } from "./localDisk";
import { S3Storage } from "./s3";
import type { StorageProvider } from "./storage";

export type StorageEnv = Pick<
  WorkerEnv,
  | "STORAGE_DRIVER"
  | "STORAGE_LOCAL_DIR"
  | "S3_ENDPOINT"
  | "S3_REGION"
  | "S3_BUCKET"
  | "S3_ACCESS_KEY_ID"
  | "S3_SECRET_ACCESS_KEY"
  | "S3_FORCE_PATH_STYLE"
>;

/**
 * Builds the configured provider. Env validation has already guaranteed the
 * S3 settings exist when the driver is "s3".
 */
export function createStorage(env: StorageEnv, cwd = process.cwd()): StorageProvider {
  if (env.STORAGE_DRIVER === "local") {
    return new LocalDiskStorage(path.resolve(cwd, env.STORAGE_LOCAL_DIR));
  }
  const { S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = env;
  if (!S3_ENDPOINT || !S3_BUCKET || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY) {
    throw new Error("S3 storage is not fully configured");
  }
  return new S3Storage({
    endpoint: S3_ENDPOINT,
    region: env.S3_REGION,
    bucket: S3_BUCKET,
    accessKeyId: S3_ACCESS_KEY_ID,
    secretAccessKey: S3_SECRET_ACCESS_KEY,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
  });
}

export * from "./storage";
