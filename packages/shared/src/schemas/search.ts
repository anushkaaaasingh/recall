import { z } from "zod";
import { objectIdSchema } from "./common";
import { DOCUMENT_TYPES, tagSchema } from "./documents";

/** Week 4 search (docs/PHASE4_PLAN.md). Hybrid is the default (D25). */
export const SEARCH_MODES = ["hybrid", "keyword", "semantic"] as const;
export type SearchMode = (typeof SEARCH_MODES)[number];

export const SEARCH_QUERY_MAX_LENGTH = 500;
export const SEARCH_TOP_K_MAX = 50;

export const searchFiltersSchema = z.strictObject({
  /** Any of these types. */
  type: z.array(z.enum(DOCUMENT_TYPES)).min(1).max(DOCUMENT_TYPES.length).optional(),
  /** All of these tags. */
  tags: z.array(tagSchema).min(1).max(10).optional(),
  collectionId: objectIdSchema.optional(),
});
export type SearchFiltersInput = z.infer<typeof searchFiltersSchema>;

export const searchRequestSchema = z.strictObject({
  query: z.string().trim().min(1, "Enter something to search for.").max(SEARCH_QUERY_MAX_LENGTH),
  mode: z.enum(SEARCH_MODES).default("hybrid"),
  filters: searchFiltersSchema.default({}),
  topK: z.number().int().min(1).max(SEARCH_TOP_K_MAX).default(10),
});
export type SearchRequest = z.input<typeof searchRequestSchema>;

export const snippetSchema = z.strictObject({
  text: z.string(),
  /** [start, end) offsets into `text` to highlight. Rendered as <mark> by the client. */
  highlights: z.array(z.tuple([z.number().int(), z.number().int()])),
  truncatedStart: z.boolean(),
  truncatedEnd: z.boolean(),
});
export type Snippet = z.infer<typeof snippetSchema>;

export const searchResultSchema = z.strictObject({
  chunkId: z.string(),
  documentId: z.string(),
  title: z.string(),
  type: z.enum(DOCUMENT_TYPES),
  chunkIndex: z.number().int().nonnegative(),
  pageStart: z.number().int().positive().optional(),
  pageEnd: z.number().int().positive().optional(),
  snippet: snippetSchema,
  /**
   * Meaning depends on the mode: BM25 score (keyword), cosine similarity 0–1 (semantic) or
   * RRF score (hybrid). Comparable only within one response.
   */
  score: z.number(),
  /** 1-based rank in each list that found it. */
  ranks: z.strictObject({
    keyword: z.number().int().positive().optional(),
    semantic: z.number().int().positive().optional(),
  }),
});
export type SearchResult = z.infer<typeof searchResultSchema>;

export const searchResponseSchema = z.strictObject({
  results: z.array(searchResultSchema),
  meta: z.strictObject({
    mode: z.enum(SEARCH_MODES),
    /** Parts of the mode that couldn't run, so results come from the rest (D27). */
    degraded: z.array(z.literal("semantic")),
    /** User-safe reason when `degraded` is not empty. */
    degradedReason: z.string().optional(),
    /** True when there were more keyword candidates than were scored. */
    candidatesCapped: z.boolean(),
    timingsMs: z.strictObject({
      keyword: z.number().nonnegative().optional(),
      semantic: z.number().nonnegative().optional(),
      total: z.number().nonnegative(),
    }),
  }),
});
export type SearchResponse = z.infer<typeof searchResponseSchema>;

/** GET /documents/:id/chunks/:chunkId: the passage a result points to. */
export const chunkPassageSchema = z.strictObject({
  id: z.string(),
  documentId: z.string(),
  chunkIndex: z.number().int().nonnegative(),
  text: z.string(),
  pageStart: z.number().int().positive().optional(),
  pageEnd: z.number().int().positive().optional(),
});
export type ChunkPassage = z.infer<typeof chunkPassageSchema>;
