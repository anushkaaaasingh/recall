import busboy from "busboy";
import type { Request } from "express";
import { Transform, type Readable, type TransformCallback } from "node:stream";
import { UPLOAD_FORM_FIELDS } from "@recall/shared";
import { AppError, validationError } from "../../lib/errors";
import { newObjectKey, StorageLimitError, type StorageProvider } from "../../storage";

/** Room for the multipart boundaries and the small text fields around the file. */
export const MULTIPART_OVERHEAD_BYTES = 128 * 1024;
const FIELD_MAX_BYTES = 2 * 1024;
const FIELDS_MAX = 60; // title + up to 20 tags + up to ~40 collection ids before validation trims
const PDF_SIGNATURE = Buffer.from("%PDF-", "latin1");
export const PDF_CONTENT_TYPE = "application/pdf";

export const fileTooLarge = (maxBytes: number) =>
  new AppError(
    413,
    "FILE_TOO_LARGE",
    `PDFs can be at most ${String(Math.floor(maxBytes / (1024 * 1024)))} MB.`,
  );

export const unsupportedFileType = () =>
  new AppError(415, "UNSUPPORTED_FILE_TYPE", "Only PDF files can be uploaded.");

class NotPdfError extends Error {
  constructor() {
    super("File does not start with the PDF signature");
    this.name = "NotPdfError";
  }
}

/**
 * Checks the first bytes for "%PDF-" before anything is passed on. The file
 * name and the browser's MIME type are client-controlled, so they are not
 * trusted on their own.
 */
export class PdfSignatureCheck extends Transform {
  private head = Buffer.alloc(0);
  private verified = false;

  override _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
    if (this.verified) {
      done(null, chunk);
      return;
    }
    this.head = Buffer.concat([this.head, chunk]);
    if (this.head.length < PDF_SIGNATURE.length) {
      done();
      return;
    }
    if (!this.head.subarray(0, PDF_SIGNATURE.length).equals(PDF_SIGNATURE)) {
      done(new NotPdfError());
      return;
    }
    this.verified = true;
    const buffered = this.head;
    this.head = Buffer.alloc(0);
    done(null, buffered);
  }

  override _flush(done: TransformCallback): void {
    // Shorter than the signature (including empty files): not a PDF.
    done(this.verified ? null : new NotPdfError());
  }
}

export type ReceivedUpload = {
  key: string;
  sizeBytes: number;
  filename: string;
  /** Raw text fields; repeated names (tags, collectionIds) become arrays. */
  fields: Record<string, string | string[]>;
};

function toAppError(err: unknown, maxBytes: number): unknown {
  if (err instanceof StorageLimitError) return fileTooLarge(maxBytes);
  if (err instanceof NotPdfError) return unsupportedFileType();
  return err;
}

const REPEATABLE = new Set(["tags", "collectionIds"]);
const KNOWN_FIELDS = new Set<string>(UPLOAD_FORM_FIELDS);

/**
 * Streams one PDF from a multipart request straight into storage, enforcing
 * the size limit and PDF signature as bytes arrive, so nothing oversized or
 * disguised is ever fully buffered or kept. On any failure the stored object
 * is deleted before the error is thrown.
 */
export function receivePdfUpload(
  req: Request,
  { storage, userId, maxBytes }: { storage: StorageProvider; userId: string; maxBytes: number },
): Promise<ReceivedUpload> {
  return new Promise<ReceivedUpload>((resolve, reject) => {
    let parser: busboy.Busboy;
    try {
      parser = busboy({
        headers: req.headers,
        defParamCharset: "utf8", // UTF-8 file names
        limits: {
          files: 1,
          fields: FIELDS_MAX,
          fieldSize: FIELD_MAX_BYTES,
          parts: FIELDS_MAX + 1,
          headerPairs: 20,
          // One byte over the limit reaches storage, whose ByteLimit then rejects it.
          fileSize: maxBytes + 1,
        },
      });
    } catch {
      reject(validationError(undefined, "Send the PDF as multipart/form-data."));
      return;
    }

    const fields: Record<string, string | string[]> = {};
    let failure: Error | undefined;
    let upload: Promise<{ key: string; sizeBytes: number; filename: string }> | undefined;
    let settled = false;
    let activeFile: Readable | undefined;
    const fail = (err: unknown) => {
      failure ??= err instanceof Error ? err : new Error("Upload failed");
    };

    parser.on("file", (name, file, info) => {
      if (name !== "file") {
        fail(validationError({ file: ['Send the PDF in a field named "file".'] }));
        file.resume();
        return;
      }
      const filename = info.filename ?? "";
      if (!/\.pdf$/i.test(filename)) {
        fail(unsupportedFileType());
        file.resume();
        return;
      }
      activeFile = file;
      const key = newObjectKey(userId, "pdf");
      const check = new PdfSignatureCheck();
      // If storage stops reading (error or limit), keep draining so parsing can finish.
      check.on("error", () => {
        file.unpipe(check);
        file.resume();
      });
      const stored = storage
        .put(key, file.pipe(check), { contentType: PDF_CONTENT_TYPE, maxBytes })
        .then(({ sizeBytes }) => ({ key, sizeBytes, filename }))
        .catch((err: unknown) => {
          file.unpipe(check);
          file.resume();
          throw toAppError(err, maxBytes);
        });
      // Handled in finish(); avoid an unhandled rejection before then.
      stored.catch(() => undefined);
      upload = stored;
    });

    parser.on("field", (name, value, info) => {
      if (info.valueTruncated || info.nameTruncated) {
        fail(validationError({ [name]: ["This value is too long."] }));
        return;
      }
      if (!KNOWN_FIELDS.has(name)) {
        fail(validationError({ [name]: ["Unknown field."] }));
        return;
      }
      const existing = fields[name];
      if (REPEATABLE.has(name)) {
        fields[name] = Array.isArray(existing) ? [...existing, value] : [value];
      } else if (existing !== undefined) {
        fail(validationError({ [name]: ["Send this field only once."] }));
      } else {
        fields[name] = value;
      }
    });

    parser.on("filesLimit", () => {
      fail(validationError({ file: ["Upload one PDF at a time."] }));
    });
    const tooManyFields = () => {
      fail(validationError(undefined, "The form has too many fields."));
    };
    parser.on("fieldsLimit", tooManyFields);
    parser.on("partsLimit", tooManyFields);

    const finish = async () => {
      if (settled) return;
      settled = true;
      let stored: Awaited<NonNullable<typeof upload>> | undefined;
      if (upload) {
        try {
          stored = await upload;
        } catch (err) {
          fail(err);
        }
      }
      if (failure !== undefined || !stored) {
        if (stored) await storage.delete(stored.key);
        reject(
          failure ??
            validationError({ file: ["Choose a PDF file to upload."] }, "No file was uploaded."),
        );
        return;
      }
      resolve({ ...stored, fields });
    };

    parser.on("close", () => {
      void finish().catch(reject);
    });
    parser.on("error", () => {
      // Malformed or cut-off body. Abort the file stream so a half-received
      // file makes storage fail (and clean up) rather than look complete.
      fail(validationError(undefined, "The upload was incomplete or malformed."));
      activeFile?.destroy(new Error("Multipart parsing failed"));
      req.unpipe(parser);
      req.resume();
      void finish().catch(reject);
    });

    req.pipe(parser);
  });
}
