/**
 * A minimal client for a local Ollama server (https://docs.ollama.com/api). Recall talks to it
 * only over its HTTP API; no Ollama package is needed. Request bodies (document text, questions)
 * never appear in errors or logs.
 */
export const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";

export type OllamaFailure =
  /** Nothing is listening: Ollama isn't installed or running. */
  | "unreachable"
  /** The model isn't pulled (Ollama answers 404). */
  | "model-missing"
  | "timeout"
  /** Any other non-2xx answer, or a body that isn't JSON. */
  | "http";

export class OllamaRequestError extends Error {
  constructor(
    readonly failure: OllamaFailure,
    detail: string,
    options?: { cause?: unknown },
  ) {
    super(`Ollama ${failure}: ${detail}`, options);
    this.name = "OllamaRequestError";
  }
}

export async function ollamaPost(
  baseUrl: string,
  path: "/api/chat" | "/api/embed",
  body: Record<string, unknown>,
  { timeoutMs, signal }: { timeoutMs: number; signal?: AbortSignal | undefined },
): Promise<unknown> {
  const timeout = AbortSignal.timeout(timeoutMs);
  let res: Response;
  try {
    res = await fetch(new URL(path, baseUrl), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    if (timeout.aborted)
      throw new OllamaRequestError("timeout", `${path} after ${String(timeoutMs)} ms`);
    throw new OllamaRequestError("unreachable", `${path} at ${new URL(baseUrl).host}`, {
      cause: err,
    });
  }
  if (res.status === 404) {
    // Ollama's error body names the model, which is configuration, not user data.
    const text = (await res.text()).slice(0, 200);
    throw new OllamaRequestError("model-missing", text);
  }
  if (!res.ok) {
    throw new OllamaRequestError("http", `${path} returned ${String(res.status)}`);
  }
  try {
    return await res.json();
  } catch (err) {
    throw new OllamaRequestError("http", `${path} returned a body that isn't JSON`, { cause: err });
  }
}
