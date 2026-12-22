import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  assertValidKey,
  ByteLimit,
  InvalidStorageKeyError,
  StorageNotFoundError,
  type PutOptions,
  type StorageProvider,
} from "./storage";

const isNotFound = (err: unknown) =>
  typeof err === "object" && err !== null && "code" in err && err.code === "ENOENT";

/**
 * Development/test storage on local disk. Not for production (decision D10):
 * hosted containers have ephemeral disks and multiple instances.
 */
export class LocalDiskStorage implements StorageProvider {
  private readonly root: string;

  constructor(rootDir: string) {
    this.root = path.resolve(rootDir);
  }

  /** Validates the key and proves the resolved path stays inside the root. */
  private pathFor(key: string): string {
    assertValidKey(key);
    const full = path.resolve(this.root, key);
    if (!full.startsWith(this.root + path.sep)) throw new InvalidStorageKeyError();
    return full;
  }

  async put(key: string, body: Readable, { maxBytes }: PutOptions) {
    const target = this.pathFor(key);
    await mkdir(path.dirname(target), { recursive: true });
    // Write to a temp file and rename, so readers never see a partial upload.
    const temp = `${target}.${randomUUID()}.partial`;
    const limit = new ByteLimit(maxBytes);
    try {
      await pipeline(body, limit, createWriteStream(temp, { flags: "wx", mode: 0o600 }));
      await rename(temp, target);
    } catch (err) {
      await rm(temp, { force: true });
      throw err;
    }
    return { sizeBytes: limit.bytes };
  }

  async getStream(key: string): Promise<Readable> {
    const file = this.pathFor(key);
    try {
      await stat(file);
    } catch (err) {
      if (isNotFound(err)) throw new StorageNotFoundError();
      throw err;
    }
    return createReadStream(file);
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true });
  }

  async exists(key: string): Promise<boolean> {
    try {
      await stat(this.pathFor(key));
      return true;
    } catch (err) {
      if (isNotFound(err)) return false;
      throw err;
    }
  }
}
