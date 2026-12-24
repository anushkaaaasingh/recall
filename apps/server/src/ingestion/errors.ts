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
  URL_BLOCKED: {
    permanent: true,
    message: "This link points to a private or local address, which Recall doesn't fetch.",
  },
  URL_UNREACHABLE: {
    permanent: false,
    message: "We couldn't reach this page. Check the link, or try again later.",
  },
  URL_HTTP_ERROR: {
    permanent: true,
    message: "The website refused the request (it may need a login or block automated access).",
  },
  URL_SERVER_ERROR: {
    permanent: false,
    message: "The website had a problem returning this page. Try again later.",
  },
  URL_TOO_MANY_REDIRECTS: {
    permanent: true,
    message: "This link redirects too many times.",
  },
  URL_TOO_LARGE: {
    permanent: true,
    message: "This page is larger than Recall can download.",
  },
  URL_UNSUPPORTED_TYPE: {
    permanent: true,
    message: "This link isn't a web page or PDF, so Recall can't read it.",
  },
  URL_NO_CONTENT: {
    permanent: true,
    message: "We couldn't find readable text on this page. It may need JavaScript or a login.",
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
