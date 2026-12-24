# Phase 4 (Week 4) — Search and ranking

**Status:** Approved 2026-12-24 (all recommendations, D23–D29). In progress: 4.1–4.4 merged (PRs #24–#27), 4.5 and 4.6 in review.

## Goal

A user can search their own library in three modes (keyword, semantic and hybrid), filter by type, tag and collection, and open any result to see the exact passage that matched.

**Exit criteria (ROADMAP Week 4):**

- Keyword, semantic and hybrid modes work.
- Results are restricted to the authenticated user's library.
- Ranking logic has unit tests.
- Search results navigate to the correct source.

## How a search runs

```text
POST /search { query, mode, filters, topK }
  │  validate (Zod), rate-limit per user, start timers
  ├─ keyword (BM25)   tokenize(query) ─► candidate chunks: { userId, live, "terms.t" ∈ q, filters }
  │                   df per term (same filter) + CorpusStats(N, avgdl) ─► score ─► top-K heap
  ├─ semantic         embedQuery (LRU cache) ─► $vectorSearch pre-filtered { userId, live, filters }
  └─ hybrid           both lists (50 each) ─► RRF (k = 60), dedupe by chunkId ─► top-K
  ─► join document titles (same userId) ─► snippet + highlight offsets ─► { results, meta.timingsMs }
```

Every query in this flow filters on `userId` from the session. Nothing takes a user id from the request.

## Tasks

| #   | Task                  | Delivers                                                                                                                                                                                                                                                     | Main tests                                                                                                                                 |
| --- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 4.1 | BM25 core             | `search/bm25.ts`: a pure scoring function (IDF, length normalisation, `k1`, `b`) and `topK` with a bounded min-heap, plus a short note in AI_SEARCH on complexity                                                                                            | The AI_SEARCH §5 list: term frequency, length normalisation, rare beats common terms, empty query, empty corpus. Also heap order and ties  |
| 4.2 | RRF and snippets      | `search/rrf.ts` (the formula, configurable `k`, dedupe) and `search/snippet.ts` (a window around the best match, with highlight ranges returned as offsets, not HTML)                                                                                        | A result in one list, both lists, different ranks, empty lists. Snippets at the start, middle and end of a chunk, and Unicode-safe offsets |
| 4.3 | Keyword retrieval     | A `live` flag on chunks, set at the version swap (D24). Candidate and document-frequency queries on `{ userId, live, "terms.t" }` with type, tag and collection filters, using `CorpusStats`                                                                 | Mongo integration: ranking on a known corpus, filters, abandoned versions never returned, another user's chunks never returned             |
| 4.4 | Semantic retrieval    | `embedQuery`, then `$vectorSearch` with pre-filters (the index gains `live`, so re-run `pnpm db:indexes`), plus an in-process LRU for query vectors (D26)                                                                                                    | Against Atlas Local: filters, isolation, cache hits. Clear outcomes when vector search or the embedding key is missing (D27)               |
| 4.5 | Search API            | Shared Zod schemas. `POST /search` (modes, filters, `topK` ≤ 50, 60 per user per minute), `meta.timingsMs` and a log line per search (no query text). `GET /documents/:id/chunks/:chunkId` for the passage view                                              | Supertest: validation, each mode, filters, `topK` cap, rate limit, 404 for another user's chunk, timings present                           |
| 4.6 | Search UI             | A `/search` page: query box, mode switch (hybrid by default), filters and result cards (title, type, pages, highlighted snippet). Clicking a result opens `/library/:id?chunk=…`, which shows the matched passage. Loading, empty, error and degraded states | Component tests for each state and the navigation. Browser run on real data                                                                |
| 4.7 | Verification and plan | A fresh-clone run of every exit criterion, a search latency sample (measured, not estimated), and the Week 5 (RAG and citations) plan for approval                                                                                                           |                                                                                                                                            |

## Decisions needing approval

| #   | Decision                               | Options                                                                                | Recommendation                                                                                                                                                                                                                       |
| --- | -------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D23 | BM25 parameters and IDF                | Classic Robertson IDF (can go negative); Lucene's non-negative IDF; tune per corpus    | **`k1 = 1.2`, `b = 0.75`, IDF = `ln(1 + (N − n + 0.5) / (n + 0.5))`** (Lucene's form, never negative, so very common terms can't lower a score). Configurable. Week 6 evaluation can tune them                                       |
| D24 | Excluding unfinished versions          | Join chunks to documents on every query; a `live` flag on chunks; delete before insert | **A `live` boolean on chunks**, set at the swap. It's one indexed equality filter in both BM25 and `$vectorSearch`, which can't join. The swap already runs in one place, and the existing tests extend to it                        |
| D25 | Hybrid fusion                          | RRF; weighted score blend                                                              | **RRF with `k = 60`**, 50 candidates from each list, deduplicated by chunk id. Scores don't need calibrating (AI_SEARCH §7). Results are passages, capped at 3 per document so one long PDF can't fill the page                      |
| D26 | Query embedding cache                  | None; in-process LRU; Redis                                                            | **An in-process LRU** (500 entries, keyed by model and normalised query, 1-hour TTL). It saves a paid call on repeated queries. The cache holds vectors, not results, so it never needs invalidating when the library changes        |
| D27 | When semantic search isn't available   | Fail the request; silently fall back; fall back and say so                             | **Say so.** `semantic` mode returns `503` with a clear message. `hybrid` returns keyword results with `meta.degraded: ["semantic"]`, and the UI shows "Showing keyword matches only". Nothing is presented as semantic when it isn't |
| D28 | Snippet safety                         | Server sends HTML with `<mark>`; server sends offsets                                  | **Offsets.** The server returns plain text plus `[start, end]` highlight ranges, and React renders `<mark>` itself. No HTML from document content ever reaches the page                                                              |
| D29 | Search history (`GET /search/history`) | Build now; defer                                                                       | **Defer.** It's optional in the API spec, stores the user's queries (more personal data to protect), and isn't needed for the exit criteria                                                                                          |

## Risks

- **BM25 cost grows with the library.** A query loads every candidate chunk containing a query term. That's fine for a personal library (thousands of chunks). Task 4.3 caps candidates at 5,000 and logs when the cap is hit. D21 already notes a postings collection as the fallback.
- **Hybrid quality depends on real embeddings.** The test provider has no notion of meaning, so semantic quality can only be judged with the Voyage key (see Task 3.8 follow-up). Week 6 measures Recall@k and MRR properly.
- **The vector index changes (adding `live`).** Existing environments must re-run `pnpm db:indexes`. The script drops and recreates the index and waits until it's queryable.
