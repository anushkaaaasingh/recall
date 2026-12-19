import { apiFailureSchema, type ErrorCode, type FieldErrors } from "@recall/shared";
import type { z } from "zod";

export type ClientErrorCode = ErrorCode | "NETWORK_ERROR";

export class ApiClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: ClientErrorCode,
    message: string,
    readonly fieldErrors?: FieldErrors,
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

  if (!response.ok) {
    const failure = apiFailureSchema.safeParse(payload);
    if (failure.success) {
      const { code, message, fieldErrors } = failure.data.error;
      throw new ApiClientError(response.status, code, message, fieldErrors);
    }
    // Not our envelope (e.g. a proxy error page): never surface its contents.
    throw new ApiClientError(response.status, "INTERNAL_ERROR", GENERIC_MESSAGE);
  }

  const data =
    typeof payload === "object" && payload !== null && "data" in payload ? payload.data : undefined;
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new ApiClientError(response.status, "INTERNAL_ERROR", GENERIC_MESSAGE);
  return parsed.data;
}
