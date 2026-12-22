import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { text } from "node:stream/consumers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEnv, loadWorkerEnv } from "../src/config/env";
import { createStorage } from "../src/storage";
import { LocalDiskStorage } from "../src/storage/localDisk";
import { S3Storage } from "../src/storage/s3";
import {
  InvalidStorageKeyError,
  newObjectKey,
  STORAGE_KEY_PATTERN,
  StorageLimitError,
  StorageNotFoundError,
  type StorageProvider,
} from "../src/storage/storage";

/**
 * S3 tests run against a real S3-compatible server (moto): `docker compose up -d s3`
 * locally, a service container in CI. Override with TEST_S3_ENDPOINT.
 */
const S3_ENDPOINT = process.env.TEST_S3_ENDPOINT ?? "http://127.0.0.1:9000";
const S3_BUCKET = `recall-test-${randomUUID()}`;
const s3Config = {
  endpoint: S3_ENDPOINT,
  region: "us-east-1",
  bucket: S3_BUCKET,
  accessKeyId: "test",
  secretAccessKey: "test",
  forcePathStyle: true,
};

const USER = "507f1f77bcf86cd799439011";
const OTHER_USER = "507f1f77bcf86cd799439012";
const PDF = { contentType: "application/pdf", maxBytes: 64 * 1024 };

let localRoot: string;
let local: LocalDiskStorage;
let s3: S3Storage;

beforeAll(async () => {
  localRoot = await mkdtemp(path.join(tmpdir(), "recall-storage-"));
  local = new LocalDiskStorage(localRoot);

  const admin = new S3Client({
    endpoint: S3_ENDPOINT,
    region: "us-east-1",
    forcePathStyle: true,
    credentials: { accessKeyId: "test", secretAccessKey: "test" },
  });
  try {
    await admin.send(new CreateBucketCommand({ Bucket: S3_BUCKET }));
  } catch {
    throw new Error(
      `S3-compatible server not reachable at ${S3_ENDPOINT}. Start it with "docker compose up -d s3" or set TEST_S3_ENDPOINT.`,
    );
  } finally {
    admin.destroy();
  }
  s3 = new S3Storage(s3Config);
});

afterAll(async () => {
  await rm(localRoot, { recursive: true, force: true });
  s3.destroy();
});

function failingStream(afterBytes: Buffer): Readable {
  let sent = false;
  return new Readable({
    read() {
      if (!sent) {
        sent = true;
        this.push(afterBytes);
        return;
      }
      this.destroy(new Error("client disconnected"));
    },
  });
}

describe.each([
  ["LocalDiskStorage", () => local as StorageProvider],
  ["S3Storage", () => s3 as StorageProvider],
])("%s (shared contract)", (_name, storage) => {
  it("round-trips bytes and reports the stored size", async () => {
    const key = newObjectKey(USER, "pdf");
    const body = randomBytes(10_000);
    await expect(storage().put(key, Readable.from([body]), PDF)).resolves.toEqual({
      sizeBytes: 10_000,
    });
    expect(await storage().exists(key)).toBe(true);
    const stored = Buffer.concat(await (await storage().getStream(key)).toArray());
    expect(stored.equals(body)).toBe(true);
  });

  it("rejects bodies over the limit and stores nothing", async () => {
    const key = newObjectKey(USER, "pdf");
    await expect(
      storage().put(key, Readable.from([randomBytes(PDF.maxBytes + 1)]), PDF),
    ).rejects.toBeInstanceOf(StorageLimitError);
    expect(await storage().exists(key)).toBe(false);
  });

  it("stores nothing when the source stream fails midway", async () => {
    const key = newObjectKey(USER, "pdf");
    await expect(storage().put(key, failingStream(randomBytes(1000)), PDF)).rejects.toThrow();
    expect(await storage().exists(key)).toBe(false);
  });

  it("reports missing objects as StorageNotFoundError", async () => {
    await expect(storage().getStream(newObjectKey(USER, "pdf"))).rejects.toBeInstanceOf(
      StorageNotFoundError,
    );
  });

  it("deletes idempotently", async () => {
    const key = newObjectKey(USER, "pdf");
    await storage().put(key, Readable.from([Buffer.from("%PDF-1.7")]), PDF);
    await storage().delete(key);
    await storage().delete(key);
    expect(await storage().exists(key)).toBe(false);
  });

  it.each([
    "../escape.pdf",
    "/etc/passwd",
    `users/${USER}/../../${OTHER_USER}/x.pdf`,
    `users/${USER}/not-a-uuid.pdf`,
    `users/${USER}/${randomUUID()}.pdf/../../x`,
    "",
  ])("refuses key %j for every operation", async (key) => {
    const p = storage();
    await expect(p.put(key, Readable.from(["x"]), PDF)).rejects.toBeInstanceOf(
      InvalidStorageKeyError,
    );
    await expect(p.getStream(key)).rejects.toBeInstanceOf(InvalidStorageKeyError);
    await expect(p.exists(key)).rejects.toBeInstanceOf(InvalidStorageKeyError);
    await expect(p.delete(key)).rejects.toBeInstanceOf(InvalidStorageKeyError);
  });
});

describe("S3Storage multipart uploads", () => {
  it("aborts a large over-limit upload without leaving an object", async () => {
    // 12 MB forces multipart (5 MB parts); the limit trips during part 2.
    const key = newObjectKey(USER, "pdf");
    await expect(
      s3.put(key, Readable.from([randomBytes(12 * 1024 * 1024)]), {
        contentType: "application/pdf",
        maxBytes: 8 * 1024 * 1024,
      }),
    ).rejects.toBeInstanceOf(StorageLimitError);
    expect(await s3.exists(key)).toBe(false);
  });

  it("stores large files within the limit", async () => {
    const key = newObjectKey(USER, "pdf");
    const body = randomBytes(11 * 1024 * 1024);
    await expect(
      s3.put(key, Readable.from([body]), {
        contentType: "application/pdf",
        maxBytes: 25 * 1024 * 1024,
      }),
    ).resolves.toEqual({ sizeBytes: body.length });
    const stored = Buffer.concat(await (await s3.getStream(key)).toArray());
    expect(stored.equals(body)).toBe(true);
  });
});

describe("LocalDiskStorage specifics", () => {
  it("writes owner-only files and leaves no partial files after failures", async () => {
    const key = newObjectKey(USER, "pdf");
    await local.put(key, Readable.from(["%PDF-1.7"]), PDF);
    expect((await stat(path.join(localRoot, key))).mode & 0o777).toBe(0o600);

    await local
      .put(newObjectKey(USER, "pdf"), Readable.from([randomBytes(PDF.maxBytes + 10)]), PDF)
      .catch(() => undefined);
    const files = await readdir(path.join(localRoot, "users", USER));
    expect(files.some((f) => f.endsWith(".partial"))).toBe(false);
  });

  it("reads back text content", async () => {
    const key = newObjectKey(USER, "pdf");
    await local.put(key, Readable.from(["%PDF-1.7 hello"]), PDF);
    expect(await text(await local.getStream(key))).toBe("%PDF-1.7 hello");
  });
});

describe("newObjectKey", () => {
  it("generates unique, user-scoped keys", () => {
    const a = newObjectKey(USER, "pdf");
    const b = newObjectKey(USER, "pdf");
    expect(a).toMatch(STORAGE_KEY_PATTERN);
    expect(a.startsWith(`users/${USER}/`)).toBe(true);
    expect(a).not.toBe(b);
  });

  it("rejects bad user ids and extensions", () => {
    expect(() => newObjectKey("../../x", "pdf")).toThrow(InvalidStorageKeyError);
    expect(() => newObjectKey(USER, "exe")).toThrow(InvalidStorageKeyError);
    expect(() => newObjectKey(USER, "pdf/../x")).toThrow(InvalidStorageKeyError);
  });
});

describe("storage configuration", () => {
  const base = {
    MONGODB_URI: "mongodb://localhost/recall",
    REDIS_URL: "redis://localhost:6379",
    CLIENT_ORIGIN: "https://recall.app",
  };

  it("defaults to local disk in development", () => {
    const env = loadWorkerEnv(base);
    expect(env.STORAGE_DRIVER).toBe("local");
    expect(createStorage(env, "/srv/app")).toBeInstanceOf(LocalDiskStorage);
  });

  it("requires every S3 setting when the driver is s3, naming each missing one", () => {
    expect(() => loadWorkerEnv({ ...base, STORAGE_DRIVER: "s3", S3_BUCKET: "b" })).toThrow(
      /S3_ENDPOINT[\s\S]*S3_ACCESS_KEY_ID[\s\S]*S3_SECRET_ACCESS_KEY/,
    );
  });

  it("refuses local disk in production", () => {
    expect(() => loadEnv({ ...base, NODE_ENV: "production", COOKIE_SECURE: "true" })).toThrow(
      /STORAGE_DRIVER/,
    );
  });

  it("builds an S3 provider from complete settings", () => {
    const env = loadWorkerEnv({
      ...base,
      STORAGE_DRIVER: "s3",
      S3_ENDPOINT: "https://account.r2.cloudflarestorage.com",
      S3_BUCKET: "recall",
      S3_ACCESS_KEY_ID: "id",
      S3_SECRET_ACCESS_KEY: "secret",
    });
    const storage = createStorage(env);
    expect(storage).toBeInstanceOf(S3Storage);
    (storage as S3Storage).destroy();
  });
});
