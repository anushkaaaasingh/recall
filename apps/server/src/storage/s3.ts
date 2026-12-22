import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  NoSuchKey,
  NotFound,
  S3Client,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { Readable } from "node:stream";
import {
  assertValidKey,
  ByteLimit,
  StorageNotFoundError,
  type PutOptions,
  type StorageProvider,
} from "./storage";

export type S3StorageConfig = {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Needed by some S3-compatible servers (e.g. local test servers); R2 and S3 don't need it. */
  forcePathStyle: boolean;
};

const isMissing = (err: unknown) =>
  err instanceof NoSuchKey ||
  err instanceof NotFound ||
  (typeof err === "object" &&
    err !== null &&
    "$metadata" in err &&
    (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404);

/** S3-compatible storage: Cloudflare R2 in production (decision D10). Objects are private. */
export class S3Storage implements StorageProvider {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(config: S3StorageConfig) {
    this.bucket = config.bucket;
    this.client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: config.forcePathStyle,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    });
  }

  async put(key: string, body: Readable, { contentType, maxBytes }: PutOptions) {
    assertValidKey(key);
    const limit = new ByteLimit(maxBytes);
    // Propagate source errors into the limiter so the upload aborts on either failure.
    body.on("error", (err) => limit.destroy(err));
    const upload = new Upload({
      client: this.client,
      params: { Bucket: this.bucket, Key: key, Body: body.pipe(limit), ContentType: contentType },
      // A failed multipart upload is aborted rather than left as orphaned parts.
      leavePartsOnError: false,
    });
    try {
      await upload.done();
    } catch (err) {
      // If the limit tripped after a single-part upload completed, make sure nothing remains.
      await this.delete(key).catch(() => undefined);
      throw limit.errored ?? err;
    }
    return { sizeBytes: limit.bytes };
  }

  async getStream(key: string): Promise<Readable> {
    assertValidKey(key);
    try {
      const result = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      if (!(result.Body instanceof Readable)) throw new Error("Unexpected S3 body type");
      return result.Body;
    } catch (err) {
      if (isMissing(err)) throw new StorageNotFoundError();
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    assertValidKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async exists(key: string): Promise<boolean> {
    assertValidKey(key);
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return true;
    } catch (err) {
      if (isMissing(err)) return false;
      throw err;
    }
  }

  /** For shutdown and tests. */
  destroy(): void {
    this.client.destroy();
  }
}
