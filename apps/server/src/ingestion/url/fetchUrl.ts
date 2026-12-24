import { lookup as dnsLookup } from "node:dns/promises";
import type { LookupAddress } from "node:dns";
import { isIP } from "node:net";
import { Agent, request } from "undici";
import { IngestionError } from "../errors";
import { bareHostname, isPublicAddress } from "./addressPolicy";

export type Resolver = (hostname: string) => Promise<LookupAddress[]>;

export interface FetchOptions {
  timeoutMs: number;
  maxBytes: number;
  maxRedirects: number;
  /** DNS resolution. Injected in tests; defaults to the system resolver. */
  resolve?: Resolver;
  /** Address policy. Injected in tests only; defaults to public unicast addresses. */
  isAllowedAddress?: (address: string) => boolean;
  /** Tests only: allow non-default ports so a local test server can be used. */
  allowAnyPort?: boolean;
}

export const DEFAULT_FETCH_OPTIONS = Object.freeze({
  timeoutMs: 10_000,
  maxBytes: 5 * 1024 * 1024,
  maxRedirects: 5,
});

export interface FetchedResource {
  /** The URL the content came from, after redirects. */
  finalUrl: string;
  kind: "html" | "pdf";
  /** Charset from the Content-Type header, if any. */
  charset?: string;
  body: Buffer;
}

const USER_AGENT = "RecallBot/0.1 (personal knowledge library; fetches links a user saved)";
const ACCEPT = "text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.1";
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const defaultResolve: Resolver = (hostname) =>
  dnsLookup(hostname, { all: true, order: "verbatim" });

class BlockedAddressError extends Error {
  constructor() {
    super("Address not allowed");
    this.name = "BlockedAddressError";
  }
}

/** Throws URL_BLOCKED unless the URL is http(s) on a default port with no credentials. */
function checkUrlShape(
  url: URL,
  isAllowed: (address: string) => boolean,
  allowAnyPort: boolean,
): void {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new IngestionError("URL_BLOCKED", { detail: `protocol ${url.protocol}` });
  }
  // Only the default ports: other ports are how internal admin services are usually reached.
  if (url.port !== "" && !allowAnyPort)
    throw new IngestionError("URL_BLOCKED", { detail: `port ${url.port}` });
  if (url.username || url.password)
    throw new IngestionError("URL_BLOCKED", { detail: "credentials" });
  // An IP literal never goes through DNS lookup, so it is checked here.
  const host = bareHostname(url.hostname);
  if (isIP(host) !== 0 && !isAllowed(host)) {
    throw new IngestionError("URL_BLOCKED", { detail: "address" });
  }
}

/**
 * An undici Agent whose sockets can only connect to checked addresses. The check runs inside
 * the connection's own DNS lookup, so the address that was checked is the address that is
 * dialled: a hostname that resolves to a public IP for a "check" and a private one for the
 * "connect" (DNS rebinding) can't slip through. If any resolved address is refused, the whole
 * hostname is refused.
 */
function createPinnedAgent(resolve: Resolver, isAllowed: (address: string) => boolean): Agent {
  return new Agent({
    connections: 1,
    pipelining: 0, // no keep-alive reuse across redirects: every hop gets a fresh lookup
    connect: {
      lookup: (hostname, options, callback) => {
        resolve(hostname).then(
          (addresses) => {
            const family =
              options.family === 4 || options.family === 6 ? options.family : undefined;
            const usable = addresses.filter((a) => family === undefined || a.family === family);
            if (usable.length === 0) {
              callback(
                Object.assign(new Error(`No addresses for ${hostname}`), { code: "ENOTFOUND" }),
                "",
              );
              return;
            }
            if (!usable.every((a) => isAllowed(a.address))) {
              callback(new BlockedAddressError(), "");
              return;
            }
            if (options.all) {
              (callback as (err: Error | null, addresses: LookupAddress[]) => void)(null, usable);
            } else {
              const [first] = usable as [LookupAddress];
              callback(null, first.address, first.family);
            }
          },
          (err: unknown) => {
            callback(err instanceof Error ? err : new Error(String(err)), "");
          },
        );
      },
    },
  });
}

function findCause<T extends Error>(
  err: unknown,
  type: new (...args: never[]) => T,
): T | undefined {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current instanceof Error; depth++) {
    if (current instanceof type) return current;
    if (current instanceof AggregateError) {
      const inner = current.errors.find((e) => e instanceof type) as T | undefined;
      if (inner) return inner;
    }
    current = current.cause;
  }
  return undefined;
}

function classify(
  contentType: string | undefined,
): { kind: "html" | "pdf"; charset?: string } | undefined {
  if (!contentType) return undefined;
  const [mime = "", ...params] = contentType
    .toLowerCase()
    .split(";")
    .map((p) => p.trim());
  const charset = params
    .find((p) => p.startsWith("charset="))
    ?.slice("charset=".length)
    .replace(/"/g, "");
  if (mime === "text/html" || mime === "application/xhtml+xml") {
    return charset ? { kind: "html", charset } : { kind: "html" };
  }
  if (mime === "application/pdf") return { kind: "pdf" };
  return undefined;
}

function header(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Fetches a user-supplied URL for extraction, with SSRF protection:
 * - http(s) on default ports only, no credentials in the URL;
 * - every hop's address is checked inside the connection's own DNS lookup (no rebinding);
 * - redirects are followed by hand, at most `maxRedirects`, each re-checked from scratch;
 * - one overall timeout covers every hop, and the body is capped at `maxBytes`;
 * - only HTML and PDF responses are accepted.
 */
export async function fetchUrl(
  rawUrl: string,
  options: Partial<FetchOptions> = {},
): Promise<FetchedResource> {
  const { timeoutMs, maxBytes, maxRedirects } = { ...DEFAULT_FETCH_OPTIONS, ...options };
  const resolve = options.resolve ?? defaultResolve;
  const isAllowed = options.isAllowedAddress ?? isPublicAddress;
  const signal = AbortSignal.timeout(timeoutMs);
  const agent = createPinnedAgent(resolve, isAllowed);

  try {
    let url = new URL(rawUrl);
    for (let hop = 0; ; hop++) {
      checkUrlShape(url, isAllowed, options.allowAnyPort ?? false);

      let response: Awaited<ReturnType<typeof request>>;
      try {
        response = await request(url, {
          method: "GET",
          dispatcher: agent,
          signal,
          headers: { "user-agent": USER_AGENT, accept: ACCEPT, "accept-encoding": "identity" },
        });
      } catch (err) {
        if (findCause(err, BlockedAddressError))
          throw new IngestionError("URL_BLOCKED", { cause: err });
        throw new IngestionError("URL_UNREACHABLE", { cause: err });
      }

      const { statusCode, headers, body } = response;

      if (REDIRECT_STATUSES.has(statusCode)) {
        await body.dump();
        const location = header(headers, "location");
        if (!location)
          throw new IngestionError("URL_HTTP_ERROR", {
            detail: `${String(statusCode)} without Location`,
          });
        if (hop >= maxRedirects) throw new IngestionError("URL_TOO_MANY_REDIRECTS");
        url = new URL(location, url);
        continue;
      }

      if (statusCode < 200 || statusCode >= 300) {
        await body.dump();
        const transient = statusCode === 429 || statusCode >= 500;
        throw new IngestionError(transient ? "URL_SERVER_ERROR" : "URL_HTTP_ERROR", {
          detail: `HTTP ${String(statusCode)}`,
        });
      }

      const type = classify(header(headers, "content-type"));
      if (!type) {
        await body.dump();
        throw new IngestionError("URL_UNSUPPORTED_TYPE", {
          detail: header(headers, "content-type") ?? "none",
        });
      }

      const declared = Number(header(headers, "content-length"));
      if (Number.isFinite(declared) && declared > maxBytes) {
        body.destroy();
        throw new IngestionError("URL_TOO_LARGE");
      }

      const chunks: Buffer[] = [];
      let total = 0;
      try {
        for await (const chunk of body as AsyncIterable<Buffer>) {
          total += chunk.length;
          if (total > maxBytes) {
            body.destroy();
            throw new IngestionError("URL_TOO_LARGE");
          }
          chunks.push(chunk);
        }
      } catch (err) {
        if (err instanceof IngestionError) throw err;
        throw new IngestionError("URL_UNREACHABLE", { cause: err });
      }

      return { finalUrl: url.href, ...type, body: Buffer.concat(chunks, total) };
    }
  } finally {
    await agent.destroy();
  }
}
