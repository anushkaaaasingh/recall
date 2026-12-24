import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { IngestionError, type IngestionErrorCode } from "../../src/ingestion/errors";
import { extractNote, extractPdf } from "../../src/ingestion/extractors";
import { pageAt } from "../../src/ingestion/text";
import { readToBuffer, StreamTooLargeError } from "../../src/lib/streams";

const fixture = async (name: string) =>
  new Uint8Array(await readFile(new URL(`../fixtures/pdf/${name}.pdf`, import.meta.url)));

async function expectIngestionError(promise: Promise<unknown>, code: IngestionErrorCode) {
  const err: unknown = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(IngestionError);
  const ingestionErr = err as IngestionError;
  expect(ingestionErr.code).toBe(code);
  expect(ingestionErr.permanent).toBe(true);
  return ingestionErr;
}

describe("extractPdf", () => {
  it("extracts per-page text, page count and the metadata title", async () => {
    const result = await extractPdf(await fixture("three-pages"));
    expect(result.pageCount).toBe(3);
    expect(result.title).toBe("Recall Fixture Document");
    expect(result.pageStarts).toHaveLength(3);
    expect(result.text).toContain("Hybrid search combines BM25 and vectors.");
    const starts = result.pageStarts ?? [];
    expect(pageAt(starts, result.text.indexOf("Recall keeps"))).toBe(1);
    expect(pageAt(starts, result.text.indexOf("Hybrid search"))).toBe(2);
    expect(pageAt(starts, result.text.indexOf("Answers cite"))).toBe(3);
  });

  it("keeps page numbers right when a page has no text, and ignores generic titles", async () => {
    const result = await extractPdf(await fixture("blank-middle-page"));
    expect(result.pageCount).toBe(3);
    expect(result.title).toBeUndefined(); // reportlab writes "untitled"
    expect(pageAt(result.pageStarts ?? [], result.text.indexOf("Third"))).toBe(3);
  });

  it("does not detach or modify the caller's buffer", async () => {
    const bytes = await fixture("three-pages");
    const copy = bytes.slice();
    await extractPdf(bytes);
    expect(bytes).toEqual(copy);
  });

  it("reports NO_TEXT_FOUND for a PDF with no text layer (like a scan)", async () => {
    await expectIngestionError(extractPdf(await fixture("no-text")), "NO_TEXT_FOUND");
  });

  it("reports PDF_ENCRYPTED for a password-protected PDF", async () => {
    await expectIngestionError(extractPdf(await fixture("encrypted")), "PDF_ENCRYPTED");
  });

  it("reports PDF_UNREADABLE for a damaged PDF and keeps the parser error only as the cause", async () => {
    const err = await expectIngestionError(extractPdf(await fixture("corrupt")), "PDF_UNREADABLE");
    expect(err.userMessage).not.toMatch(/structure|exception/i);
    expect(err.cause).toBeInstanceOf(Error);
  });

  it("reports PDF_UNREADABLE for bytes that are not a PDF at all", async () => {
    await expectIngestionError(extractPdf(new TextEncoder().encode("hello")), "PDF_UNREADABLE");
  });

  it("enforces the page limit before extracting text", async () => {
    const err = await expectIngestionError(
      extractPdf(await fixture("twelve-pages"), { maxPages: 10, maxChars: 1_000_000 }),
      "PDF_TOO_MANY_PAGES",
    );
    expect(err.message).toContain("12 pages, limit 10");
    const ok = await extractPdf(await fixture("twelve-pages"), {
      maxPages: 12,
      maxChars: 1_000_000,
    });
    expect(ok.pageCount).toBe(12);
  });

  it("enforces the character limit", async () => {
    await expectIngestionError(
      extractPdf(await fixture("three-pages"), { maxPages: 10, maxChars: 50 }),
      "TEXT_TOO_LONG",
    );
  });
});

describe("extractNote", () => {
  it("returns cleaned note text with no pages or title", () => {
    expect(extractNote("  First line\r\n\r\n\r\nSecond\tline  ")).toEqual({
      text: "First line\n\nSecond line",
    });
  });

  it("rejects notes that are empty after cleaning", () => {
    expect(() => extractNote(" \u200B\n ")).toThrow(IngestionError);
  });

  it("enforces the character limit", () => {
    expect(() => extractNote("x".repeat(20), { maxChars: 10 })).toThrow(
      expect.objectContaining({ code: "TEXT_TOO_LONG" }),
    );
  });
});

describe("readToBuffer", () => {
  it("collects a stream into one buffer", async () => {
    const buf = await readToBuffer(Readable.from([Buffer.from("ab"), Buffer.from("cd")]), 10);
    expect(buf.toString()).toBe("abcd");
  });

  it("fails and destroys the stream past the limit", async () => {
    const stream = Readable.from([Buffer.alloc(6), Buffer.alloc(6)]);
    await expect(readToBuffer(stream, 10)).rejects.toBeInstanceOf(StreamTooLargeError);
    expect(stream.destroyed).toBe(true);
  });
});
