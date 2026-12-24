import type { Readable } from "node:stream";

export class StreamTooLargeError extends Error {
  constructor(readonly maxBytes: number) {
    super(`Stream exceeded ${String(maxBytes)} bytes`);
    this.name = "StreamTooLargeError";
  }
}

/** Reads a stream into memory, failing (and destroying the stream) past `maxBytes`. */
export async function readToBuffer(stream: Readable, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream as AsyncIterable<Buffer | string>) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    total += buf.length;
    if (total > maxBytes) {
      stream.destroy();
      throw new StreamTooLargeError(maxBytes);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks, total);
}
