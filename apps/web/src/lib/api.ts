import { apiFailureSchema, type ErrorCode, type FieldErrors } from "@recall/shared";
import type { z } from "zod";

export type ClientErrorCode = ErrorCode | "NETWORK_ERROR";

export class ApiClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: ClientErrorCode,
    message: string,
    readonly fieldErrors?: FieldErrors,
    readonly details?: Record<string, string>,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

const GENERIC_MESSAGE = "Something went wrong. Please try again.";
const NETWORK_MESSAGE = "Can't reach Recall right now. Check your connection and try again.";

type RequestOptions<S extends z.ZodType> = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  /** Validates `data` from the success envelope so the UI never trusts an unexpected shape. */
  schema: S;
  signal?: AbortSignal;
};

/**
 * Calls the API on the same origin (`/api/...`) with the session cookie.
 * Resolves with validated `data`, or rejects with an ApiClientError that is
 * safe to show to users.
 */
export async function apiRequest<S extends z.ZodType>(
  path: string,
  { method = "GET", body, schema, signal }: RequestOptions<S>,
): Promise<z.output<S>> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: "same-origin",
      headers:
        body === undefined
          ? { Accept: "application/json" }
          : {
              Accept: "application/json",
              "Content-Type": "application/json",
            },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(signal ? { signal } : {}),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiClientError(0, "NETWORK_ERROR", NETWORK_MESSAGE);
  }

  const payload: unknown = await response.json().catch(() => undefined);
  return parseResponse(response.status, response.ok, payload, schema);
}

/** Shared by fetch and XHR requests: validates success data or throws a safe error. */
function parseResponse<S extends z.ZodType>(
  status: number,
  ok: boolean,
  payload: unknown,
  schema: S,
): z.output<S> {
  if (!ok) {
    const failure = apiFailureSchema.safeParse(payload);
    if (failure.success) {
      const { code, message, fieldErrors, details } = failure.data.error;
      throw new ApiClientError(status, code, message, fieldErrors, details);
    }
    // Not our envelope (e.g. a proxy error page): never surface its contents.
    throw new ApiClientError(status, "INTERNAL_ERROR", GENERIC_MESSAGE);
  }

  const data =
    typeof payload === "object" && payload !== null && "data" in payload ? payload.data : undefined;
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new ApiClientError(status, "INTERNAL_ERROR", GENERIC_MESSAGE);
  return parsed.data;
}

type UploadOptions<S extends z.ZodType> = {
  schema: S;
  /** Called with 0–1 as the request body is sent. */
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
};

/**
 * POSTs multipart form data with upload progress. fetch() can't report upload
 * progress, so this uses XMLHttpRequest with the same error handling as apiRequest.
 */
export function uploadRequest<S extends z.ZodType>(
  path: string,
  form: FormData,
  { schema, onProgress, signal }: UploadOptions<S>,
): Promise<z.output<S>> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api${path}`);
    xhr.withCredentials = false; // same origin: cookies are sent anyway
    xhr.setRequestHeader("Accept", "application/json");
    xhr.responseType = "text";

    if (onProgress) {
      xhr.upload.addEventListener("progress", (event) => {
        if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
      });
    }
    xhr.addEventListener("load", () => {
      let payload: unknown;
      try {
        payload = JSON.parse(xhr.responseText);
      } catch {
        payload = undefined;
      }
      try {
        resolve(parseResponse(xhr.status, xhr.status >= 200 && xhr.status < 300, payload, schema));
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
    xhr.addEventListener("error", () => {
      reject(new ApiClientError(0, "NETWORK_ERROR", NETWORK_MESSAGE));
    });
    xhr.addEventListener("abort", () => {
      reject(new DOMException("Upload cancelled", "AbortError"));
    });
    signal?.addEventListener("abort", () => {
      xhr.abort();
    });
    xhr.send(form);
  });
}
