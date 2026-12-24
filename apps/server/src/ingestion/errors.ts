/**
 * Errors raised while processing a document. Each carries a stable code and a message that
 * is safe to show the user (stored as Document.processingError). Raw parser, network or
 * provider errors are never shown; they are only logged, as `cause`.
 *
 * `permanent` errors will fail the same way on every retry (a scanned PDF stays scanned),
 * so the queue must not retry them. Transient ones (a provider outage) are retried.
 */
export const INGESTION_ERRORS = {
  PDF_ENCRYPTED: {
    permanent: true,
    message: "This PDF is password-protected. Remove the password and upload it again.",
  },
  PDF_UNREADABLE: {
    permanent: true,
    message: "This PDF couldn't be read. It may be damaged or not a real PDF.",
  },
  PDF_TOO_MANY_PAGES: {
    permanent: true,
    message: "This PDF has more pages than Recall can process.",
  },
  NO_TEXT_FOUND: {
    permanent: true,
    message:
      "No selectable text was found. If this is a scanned document, Recall can't read it yet.",
  },
  TEXT_TOO_LONG: {
    permanent: true,
    message: "This item has more text than Recall can process.",
  },
} as const satisfies Record<string, { permanent: boolean; message: string }>;

export type IngestionErrorCode = keyof typeof INGESTION_ERRORS;

export class IngestionError extends Error {
  readonly code: IngestionErrorCode;
  readonly permanent: boolean;
  /** Safe for users; also used as Error.message so logs read naturally. */
  readonly userMessage: string;

  constructor(code: IngestionErrorCode, options?: { cause?: unknown; detail?: string }) {
    const { message, permanent } = INGESTION_ERRORS[code];
    super(options?.detail ? `${message} (${options.detail})` : message, { cause: options?.cause });
    this.name = "IngestionError";
    this.code = code;
    this.permanent = permanent;
    this.userMessage = message;
  }
}
