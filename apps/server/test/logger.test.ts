import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { createLogger } from "../src/lib/logger";

describe("createLogger", () => {
  it("redacts credentials wherever they appear", () => {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _enc, done) {
        lines.push(chunk.toString());
        done();
      },
    });
    const logger = createLogger({ LOG_LEVEL: "info", NODE_ENV: "test" }, sink);

    logger.info({
      password: "hunter2",
      user: { passwordHash: "$argon2id$abc", token: "tok_123" },
      req: { headers: { cookie: "recall_session=abc", authorization: "Bearer xyz" } },
    });

    const output = lines.join("");
    for (const secret of [
      "hunter2",
      "$argon2id$abc",
      "tok_123",
      "recall_session=abc",
      "Bearer xyz",
    ]) {
      expect(output).not.toContain(secret);
    }
    expect(output).toContain("[redacted]");
  });
});
