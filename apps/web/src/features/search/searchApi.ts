import {
  chunkPassageSchema,
  DOCUMENT_TYPES,
  objectIdSchema,
  SEARCH_MODES,
  SEARCH_QUERY_MAX_LENGTH,
  searchResponseSchema,
  tagSchema,
  type DocumentType,
  type SearchMode,
  type SearchRequest,
} from "@recall/shared";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { ApiClientError, apiRequest } from "../../lib/api";

export const searchKeys = {
  all: ["search"] as const,
  results: (request: SearchRequest) => ["search", "results", request] as const,
  passage: (documentId: string, chunkId: string) =>
    ["search", "passage", documentId, chunkId] as const,
};

/** What the search page keeps in its URL, so a search survives refresh and the back button. */
export type SearchParams = {
  q?: string;
  mode: SearchMode;
  type?: DocumentType;
  tag?: string;
  collectionId?: string;
};

/** Reads the URL with the shared schemas. Invalid values are dropped, never sent. */
export function readSearchParams(params: URLSearchParams): SearchParams {
  const pick = <T>(key: string, schema: z.ZodType<T>): T | undefined => {
    const raw = params.get(key);
    if (raw === null || raw === "") return undefined;
    const parsed = schema.safeParse(raw);
    return parsed.success ? parsed.data : undefined;
  };
  const q = pick("q", z.string().trim().min(1).max(SEARCH_QUERY_MAX_LENGTH));
  const type = pick("type", z.enum(DOCUMENT_TYPES));
  const tag = pick("tag", tagSchema);
  const collectionId = pick("collectionId", objectIdSchema);
  return {
    mode: pick("mode", z.enum(SEARCH_MODES)) ?? "hybrid",
    ...(q ? { q } : {}),
    ...(type ? { type } : {}),
    ...(tag ? { tag } : {}),
    ...(collectionId ? { collectionId } : {}),
  };
}

export function toSearchRequest(params: SearchParams): SearchRequest | undefined {
  if (!params.q) return undefined;
  const filters = {
    ...(params.type ? { type: [params.type] } : {}),
    ...(params.tag ? { tags: [params.tag] } : {}),
    ...(params.collectionId ? { collectionId: params.collectionId } : {}),
  };
  return { query: params.q, mode: params.mode, filters, topK: 10 };
}

const NO_RETRY_STATUSES = new Set([400, 401, 403, 404, 429, 503]);

export function useSearch(request: SearchRequest | undefined) {
  return useQuery({
    queryKey: request ? searchKeys.results(request) : searchKeys.all,
    queryFn: ({ signal }) =>
      apiRequest("/search", {
        method: "POST",
        body: request,
        schema: searchResponseSchema,
        signal,
      }),
    enabled: request !== undefined,
    // Keep the last results visible while a changed filter loads.
    placeholderData: keepPreviousData,
    // Results only change when the library does; don't search again on every focus.
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    // A rate limit, bad input or unavailable mode won't fix itself on an immediate retry.
    retry: (count, error) =>
      !(error instanceof ApiClientError && NO_RETRY_STATUSES.has(error.status)) && count < 1,
  });
}

const passageEnvelope = z.object({ chunk: chunkPassageSchema });

export function usePassage(documentId: string, chunkId: string | undefined) {
  return useQuery({
    queryKey: searchKeys.passage(documentId, chunkId ?? ""),
    queryFn: ({ signal }) =>
      apiRequest(
        `/documents/${encodeURIComponent(documentId)}/chunks/${encodeURIComponent(chunkId ?? "")}`,
        { schema: passageEnvelope, signal },
      ),
    enabled: chunkId !== undefined,
    select: (data) => data.chunk,
    retry: (count, error) =>
      !(error instanceof ApiClientError && error.status === 404) && count < 1,
  });
}
