# Recall — Phase 3 Plan (Week 3: Processing and indexing)

**Status:** Code complete. Approved 2026-12-24 (D16–D22), implemented in PRs #16–#22, verified in this environment 2026-12-24 (Task 3.8, below). Two checks need the user's machine: a real Voyage key and real public websites (see 3.8).
**Date:** 2026-12-24
**Builds on:** Week 2 (library, queue, worker, storage), `docs/ROADMAP.md` Week 3, `docs/AI_SEARCH.md` §2–5, and gaps 1–6 in `docs/PHASE1_PLAN.md` §2.

## Goal

The worker turns every saved PDF, web page and note into clean text, overlapping chunks with source metadata, and embeddings. A document then reaches `ready`, or `failed` with a safe, specific reason. The Week 2 "awaiting extraction" stand-in (D15) goes away.

### Week 3 exit criteria (ROADMAP, made testable)

- [ ] A text PDF, a public web page and a note each reach `ready`. Their chunks are stored with `userId`, `documentId`, `ingestVersion`, `chunkIndex`, character offsets and (PDFs) page numbers taken from the file, never guessed.
- [ ] A scanned or encrypted PDF, an unreachable or blocked URL, and a provider outage each end in `failed` (after retries for transient errors) with a stable code and a user-readable message. No raw errors reach the client.
- [ ] Reprocessing a document (edited note text, or the new Retry action) never leaves duplicate or mixed-version chunks, even if a run crashes halfway.
- [ ] URL fetching refuses private, loopback, link-local and metadata addresses, including through redirects and DNS rebinding.
- [ ] Lint, typecheck and tests pass in CI; docs and PROGRESS are updated.

## Pipeline

```text
worker job {documentId, userId, version}
  → load document for its owner (skip if stale version or deleted)
  → status "processing", stage "extracting"
  → extract   pdf: storage stream → unpdf (per-page text, page count)
              url: SSRF-safe fetch → HTML: Readability → text + title/canonical URL
                                   → PDF: same PDF extractor
              note: noteText
  → clean     normalise whitespace/Unicode, drop control chars, keep paragraph breaks
  → chunk     paragraph-aware, target/overlap/max, offsets + page per chunk
  → embed     EmbeddingProvider in batches, retry with backoff + jitter
  → index     write chunks for `version`, then one conditional update:
              document → ready (only if activeVersion is still `version`),
              then delete chunks of every other version
```

Each stage updates `processingStage`, so the UI shows real progress, never estimates.

## Data model changes

| Change                                                                                                                                                                                                                                                                     | Why                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| New `Chunk` model: `userId`, `documentId`, `ingestVersion`, `chunkIndex`, `text`, `startOffset`, `endOffset`, `pageStart?`, `pageEnd?`, `embedding: number[]`, `embeddingModel`, `terms: {t, f}[]`, `length`, plus copies of `type`, `tags`, `collectionIds` for filtering | DATABASE.md §3 + gap 3 (filters must work on chunks)    |
| Unique index `{ documentId, ingestVersion, chunkIndex }`; `{ userId, "terms.t" }` for keyword lookups                                                                                                                                                                      | Gap 4 (safe reprocessing), D21                          |
| Atlas Vector Search index on `embedding` with filter fields `userId`, `documentId`, `ingestVersion`, `type`, `tags`, `collectionIds`. Created by `pnpm db:indexes` (works on Atlas Local and Atlas)                                                                        | Semantic search in Week 4                               |
| New `CorpusStats` per user: chunk count and total length, updated at each version swap                                                                                                                                                                                     | BM25 `N` and `avgdl` without scanning every chunk (D21) |
| `Document` gains `canonicalUrl`, `extractedTitle`, `pageCount`, `chunkCount`, `embeddingModel`. Tag and collection edits are copied onto the active chunks                                                                                                                 | Display, and keeping chunk filters consistent           |

## Tasks

Each task is one PR with tests, the same rhythm as Weeks 1–2.

### 3.1 Text primitives (pure, no I/O)

`cleanText`, `chunkText({ targetChars, overlapChars, maxChars })` (prefers paragraph, then sentence, then word boundaries; keeps offsets and page ranges), and `tokenize` for BM25 (lower-case, Unicode-aware word split, light English stop-word list, no stemming yet; documented per AI_SEARCH §5).
**Tests:** exact boundaries, overlap, oversized paragraphs, page mapping, empty input, non-Latin text, determinism, and property-style checks that offsets always point back to the source text.

### 3.2 Extractors

PDF via `unpdf` (pdf.js for Node), with page count, per-page text, a 500-page limit and a 2 M character limit. Encrypted, broken and text-less (scanned) PDFs give `PDF_ENCRYPTED` / `PDF_UNREADABLE` / `NO_TEXT_FOUND`. Note extractor. All behind an `Extractor` interface.
**Tests:** real fixture PDFs (multi-page, encrypted, image-only, corrupt), generated in the repo so their contents are known.

### 3.3 SSRF-safe URL fetching and HTML extraction

- **Fetcher:** `http`/`https` only, ports 80/443. Each DNS answer is resolved and checked against private, loopback, link-local, CGNAT, multicast and metadata ranges (IPv4 and IPv6, including IPv4-mapped). The connection is pinned to the checked IP, which defeats DNS rebinding. Redirects are followed manually, at most 5, each re-checked. 10 s timeout, 5 MB cap, and only HTML or PDF content types.
- **HTML:** Readability on `linkedom` produces the main text, title and canonical URL. A server-chosen title (`autoTitle`) is replaced by the page title.
- **Tests:** against a local test server, covering every blocked range, a redirect into a private address, rebinding (the DNS answer changes between check and connect), oversize, slow responses and a wrong content type.

### 3.4 Embedding provider

`EmbeddingProvider { model, dimensions, embed(texts, purpose) }` with:

- a **Voyage** adapter (plain HTTPS, no SDK needed);
- a deterministic **test** provider (never allowed in production, rejected by env validation);
- batching by count and token budget, retry on 429/5xx with exponential backoff, jitter and `Retry-After`, a request timeout, and no logging of text or keys.

The model id and dimensions are stored on every chunk. A model change can't mix vectors, because a document's chunks are re-embedded or the run fails.
**Tests:** batching edges, retry and give-up, `Retry-After`, dimension mismatch rejected, key never logged (log capture).

### 3.5 Real ingestion processor and reprocessing

- Replaces the Week 2 stand-in with the pipeline above.
- **Transient vs permanent errors:** transient errors (network, 5xx, 429) use BullMQ retries. Permanent errors are `UnrecoverableError` plus a `failed` status with a safe code.
- **Idempotent:** a re-run first deletes partial chunks of its own version.
- **Version swap:** one conditional update, so a newer edit or a delete always wins.
- **`POST /documents/:id/reprocess`:** for `failed` documents (including `QUEUE_UNAVAILABLE`) and manual retries. Bumps the version and is rate-limited per user.
- **Tests:** end-to-end through the real queue and worker with the test embedding provider, a crash mid-run then a re-run (no duplicates), concurrent edit during processing, ownership, and the delete-while-processing race.

### 3.6 Index setup and keyword statistics

`pnpm db:indexes` script for the vector index (idempotent, waits until the index is queryable). `CorpusStats` maintenance at swap and delete. Tag and collection edits propagate to chunks.
**Tests:** stats stay correct through create, reprocess and delete; filter fields follow edits.

### 3.7 UI for real processing

- **Statuses:** real stage text ("Extracting text…", "Creating embeddings…"), and polling only while something is queued or processing.
- **Failures:** the reason is shown, with a **Retry** button for failed items.
- **Details:** page count and chunk count on the detail page.
- **Cleanup:** the "not available yet" notice is removed.
- **Tests:** polling starts and stops, the Retry flow, and the failure copy.

### 3.8 Verification and checkpoint

A small sample library (2 PDFs, 2 public pages, 2 notes), each reaching `ready` in a browser run on a fresh clone. The failure cases from the exit criteria, a secret scan, and the Week 4 (BM25, vector, RRF search) plan for approval.

**Result (2026-12-24), on a fresh clone of `main` at `40e775d`:**

- **Checks:** `pnpm install --frozen-lockfile`, format, lint (0 problems), typecheck, build and the dist check all pass. Tests: 501/501 (shared 61, web 67, server 373).
- **`pnpm db:indexes` on an empty database:** indexes for 6 models, and the vector index `created`.
- **Browser run (API, worker, web, Atlas Local, Redis; test embedding provider), two users:**
  - each user added a 12-page PDF and a long note, and both reached Ready without a page reload;
  - a link to `127.0.0.1` failed with "This link points to a private or local address…".
- **Stored data, checked directly in MongoDB:**
  - every chunk has a 1024-dimension vector and term frequencies, and belongs to the live version;
  - each user's `CorpusStats` equals the sum over their live chunks;
  - `$vectorSearch` filtered to one user returned only that user's chunks, and adding `type: "pdf"` returned only PDF chunks;
  - no document stores `extractedText`.
- **Earlier tasks covered the failure cases:** password-protected, damaged, scanned and over-long PDFs (3.2 tests), and private addresses, redirects and DNS rebinding (3.3 tests). Task 3.7's browser run covered retry after an unreachable link.
- **Secret scan:** only `.env.example` is tracked. The only key-shaped string in history is the fake `pa-test-secret-key…` constant in the Voyage provider test, which asserts the key never reaches logs.

**Not verified here, so not claimed (needs the user's machine):**

1. **Real Voyage embeddings.** The workspace has no key. `pnpm smoke:embeddings` (added in this task) makes one call with three fixed sentences and checks the dimensions, and that a related sentence scores higher than an unrelated one.
2. **Real public web pages.** This environment's network blocks arbitrary sites, so saving 2 public articles needs a normal network. The sample here also used fixture PDFs rather than 2 real ones.

## New environment variables

`EMBEDDING_PROVIDER` (`voyage` | `test`; `test` refused in production), `VOYAGE_API_KEY`, `VOYAGE_BASE_URL` (default `https://ai.mongodb.com/v1`, added in 3.4), `EMBEDDING_MODEL` (default `voyage-4-lite`), `EMBEDDING_DIMENSIONS` (default 1024), `CHUNK_TARGET_CHARS` / `CHUNK_OVERLAP_CHARS` / `CHUNK_MAX_CHARS`, `PDF_MAX_PAGES`, `URL_FETCH_TIMEOUT_MS`, `URL_FETCH_MAX_BYTES`.

## Decisions needing approval

| #   | Decision                       | Options                                                                                                      | Recommendation                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --- | ------------------------------ | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D16 | Embedding provider             | Voyage `voyage-4-lite`; OpenAI `text-embedding-3-small`; a self-hosted open model                            | **Voyage `voyage-4-lite`, 1024 dimensions.** It costs $0.02 per million tokens and includes 200 M free tokens, which covers the whole MVP (MongoDB Voyage docs, checked 2026-12-24). It's built for retrieval and supports a query vs document input type. OpenAI's `text-embedding-3-small` is the same price and can be added behind the same interface later. Self-hosting adds a model server to deploy. **You'd need a Voyage account and API key.** |
| D17 | PDF text extraction            | `unpdf` (pdf.js for Node); `pdf-parse`; raw `pdfjs-dist`                                                     | **`unpdf`.** It's maintained (3.1.0, Dec 2026), returns per-page text, and avoids pdf.js browser-worker setup                                                                                                                                                                                                                                                                                                                                             |
| D18 | Web page extraction            | Readability + `linkedom`; Readability + `jsdom`; a third-party extraction API                                | **Readability + `linkedom`.** It's the Firefox Reader View algorithm on a light DOM, with no extra service and no data leaving our servers                                                                                                                                                                                                                                                                                                                |
| D19 | Development without an API key | Require a key everywhere; a deterministic test provider in dev and test                                      | **Use the test provider only in tests and CI.** Local development uses a real key (the free allowance covers it), so search quality during development is real. Without a key, documents fail with `EMBEDDINGS_NOT_CONFIGURED` instead of silently getting meaningless vectors                                                                                                                                                                            |
| D20 | Chunk defaults                 | ~400-token chunks with ~50-token overlap; smaller or larger                                                  | **Target 1,600 characters (~400 tokens), overlap 200, maximum 2,400.** These are configurable. Week 6 evaluation compares at least one other setting (AI_SEARCH §3), so this isn't treated as final                                                                                                                                                                                                                                                       |
| D21 | BM25 storage                   | Term frequencies on each chunk + per-user corpus stats; a separate postings collection; MongoDB Atlas Search | **Term frequencies on chunks** (`{ userId, "terms.t" }` index) plus `CorpusStats`. We still compute BM25 ourselves (a project requirement) without a second collection to keep in sync. Revisit with postings if Week 4 latency measurements need it                                                                                                                                                                                                      |
| D22 | Scanned PDFs                   | Fail clearly; add OCR                                                                                        | **Fail with `NO_TEXT_FOUND`:** "This PDF has no selectable text (it may be a scan)". OCR is out of MVP scope (CLAUDE.md)                                                                                                                                                                                                                                                                                                                                  |

## Risks

- **Provider outages and rate limits:** handled by retries and then a clear `failed`. The Retry button covers the rest.
- **Large PDFs:** big but valid PDFs could exhaust worker memory. Page and character limits, plus worker concurrency 2, bound this, and I'll measure memory on the largest fixture.
- **Messy pages:** some sites block bots or render content only with JavaScript. Those fail with `URL_NO_CONTENT` rather than saving junk. Headless rendering is out of scope.
- **Container networking:** the Claude dev container blocks most outbound hosts, so the Voyage adapter is tested against a local fake HTTP server here. A real-key smoke test runs on your machine or in CI with a repository secret, which I'll ask about when we get there.
