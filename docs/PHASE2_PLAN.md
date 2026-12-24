# Recall — Phase 2 Plan (Week 2: Library and ingestion entry points)

**Status:** Complete. Approved 2026-12-21, implemented in PRs #7–#14, verified 2026-12-24 (Task 2.8, below).
**Date:** 2026-12-19
**Builds on:** Phase 1 (auth, server and web foundations), `docs/ROADMAP.md` Week 2, gaps 2–5, 11–15 and 20 in `docs/PHASE1_PLAN.md` §2.

## Goal

A signed-in user can add a PDF, a URL or a note, see it appear immediately in their library with a truthful status, filter/sort/edit/delete it, and organise it into collections. Each item is queued for background processing. Extraction, chunking and embeddings are Week 3, so in Week 2 items stay **Queued** and the UI says so plainly.

### Week 2 exit criteria (ROADMAP, made testable)

- [x] User can add a PDF, URL or note, and it is listed at once with status `queued`. _Browser check on a fresh clone: all three show as Queued in the library right after saving._
- [x] Every document and collection read, write and delete is scoped to the owner. Another user's id returns `404`, identical to a missing id. _Server isolation tests on every route. Browser check: a second user's GET, PATCH and DELETE on the first user's note and collection returned 404 each, using their collection id on create returned 400, and the UI showed "Item not found"._
- [x] A BullMQ job (document id + user id only) is enqueued per item, and the worker process consumes it and verifies ownership. _Worker log: 3 × "Ingestion job recorded" for 3 items. All three documents have `processingStage: awaiting-extraction` in MongoDB. Ownership is covered by `ingestion.test.ts`._
- [x] Oversized, non-PDF or disguised files fail with `FILE_TOO_LARGE` / `UNSUPPORTED_FILE_TYPE`, and nothing is stored. _Browser check with `MAX_UPLOAD_MB=1`: a 2 MB PDF got 413, a random-bytes `.pdf` got 415, and a `.txt` was refused before upload. Exactly 1 file (the valid PDF) was on disk afterwards._
- [x] Lint, typecheck and tests pass in CI; docs and PROGRESS are updated. _CI was green on every PR. A fresh clone of `main` at `1dddb29` passed install, format, lint, typecheck, 316/316 tests, build and the dist check._

## Data model changes (vs `DATABASE.md`)

| Change                                                                                                                                               | Why                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `Document.activeVersion: number` (starts at 0) and `Chunk.ingestVersion`. The unique chunk index becomes `{ documentId, ingestVersion, chunkIndex }` | Safe reprocessing (gap 4); also the summary cache key                       |
| No `extractedText` on `Document`. Notes keep their body in `Document.noteText` (capped at 100 KB)                                                    | 16 MB BSON limit and fast lists (gap 5)                                     |
| `Document.collectionIds: ObjectId[]` (array, not a join collection)                                                                                  | Simplest consistent option. Every id is validated as owned by the same user |
| `Document.sourceUrl` stored normalised. `canonicalUrl` and `title` are filled by the worker in Week 3                                                |                                                                             |
| `processingStage` / `processingError` hold only codes and safe messages                                                                              | Never raw parser or provider errors                                         |

## Tasks

Each task is one PR with tests, following the Phase 1 rhythm.

### 2.1 Shared schemas and models

`packages/shared`: document/collection DTOs, list query schema (`page`, `limit` ≤ 50, `type`, `status`, `tag`, `collectionId`, `sortBy` ∈ createdAt|updatedAt|title, `sortOrder`, `q`), tag rules (trimmed, lower-cased, ≤ 20 per doc, ≤ 40 chars), URL schema (http/https only, ≤ 2048 chars), note schema.
`apps/server`: `Document` and `Collection` Mongoose models with the indexes from `DATABASE.md` (+ `{ userId, tags }`, `{ userId, collectionIds }`).
**Tests:** schema edge cases, and index existence.

### 2.2 Redis, queue and worker entrypoint

- `docker-compose.yml` adds Redis. Env: `REDIS_URL`.
- `src/queue/` creates the `ingestion` queue. Job payload `{ documentId, userId, version }` with `jobId = ${documentId}:${version}` (dedupes repeat enqueues), retries with exponential backoff, `removeOnComplete`.
- `src/worker.ts` is a separately runnable process: validates env, connects to Mongo and Redis, has bounded concurrency, shuts down gracefully, and loads the document with `{ _id, userId }`.
- **Honest Week 2 behaviour:** the processor records `processingStage: "awaiting-extraction"` and leaves `status: "queued"`. It does not mark anything ready or failed. Week 3 replaces it with real extraction.
- The auth rate limiter moves to a Redis store (`rate-limit-redis`), and `/api/ready` also pings Redis.
- **Tests:** enqueue dedupe, the processor ignores a document whose `userId` doesn't match, and the worker starts and stops cleanly (Redis in CI via a service container).

### 2.3 Storage provider

- `StorageProvider` interface (`put`, `getStream`, `delete`, `exists`) with a `LocalDiskStorage` adapter (dev/test, outside any web root, random keys `users/<userId>/<uuid>.pdf`) and an `S3Storage` adapter (S3-compatible, covering R2 or S3) selected by env. **[Decision D10]**
- **Tests:** the local adapter round-trip, and path traversal is impossible because keys are generated, never user-supplied.

### 2.4 Create endpoints: note, URL, PDF upload

- `POST /documents/notes`, `POST /documents/url` and `POST /documents/upload` each create a `queued` document, then enqueue. If enqueue fails, the document is marked `failed` with code `QUEUE_UNAVAILABLE` instead of being left silently stuck.
- **Upload:** streamed with `busboy` (or `multer` memory-limited, **[Decision D13]**). One file, max `MAX_UPLOAD_MB` (default 25), `.pdf` extension **and** `%PDF-` magic bytes checked (client MIME is not trusted), and the stream is aborted on limit. Stored before the document is saved; the stored object is cleaned up if the DB write fails.
- **URL:** saved, not fetched. SSRF-safe fetching happens in the Week 3 worker. Duplicate URL per user returns `409 CONFLICT` with the existing id. **[Decision D14]**
- **Tests:** happy paths, each rejection code, a disguised `.pdf` (wrong magic bytes), the size limit, unauthenticated `401`, a foreign `Origin` `403`, and no orphaned files after a failure.

### 2.5 Library read, update, delete

- `GET /documents` (filters, sort, pagination with `total`), `GET /documents/:id`, `PATCH /documents/:id` (title, description, tags, collectionIds; and `noteText` for notes, which bumps `activeVersion` and re-enqueues), `DELETE /documents/:id`.
- **Delete:** removes the document, its chunks (none yet, but the code path exists and is tested) and collection membership, then enqueues a retryable `storage-cleanup` job for the file.
- **Isolation tests:** user B gets `404` (not `403`) on every route for user A's ids, B's list never includes A's items, and B can't attach A's collection to their document.

### 2.6 Collections

- `POST/GET/GET:id/PATCH/DELETE /collections`. Names are unique per user (case-insensitive). Deleting a collection removes membership only, never documents (API_SPEC default).
- **Tests:** CRUD, duplicate name `409`, isolation, and delete leaving documents intact.

### 2.7 Library UI

- Dashboard: real counts by status, recent documents, and "Add" actions (they exist now, so they're real controls).
- Library page: list with filters (type, status, tag, collection), sort, pagination, and loading/empty/error states. Status badges: Queued, "Processing is not available yet" explained once, never faked.
- Add dialogs: upload PDF (client-side size/type pre-check, the server remains the authority), save URL, write note.
- Document detail: metadata, tag and collection editing, delete with confirmation. No extracted text or "Ask AI" yet.
- Collections: list, create, rename, delete.
- **Tests:** component tests for each form's validation and error mapping, list filters building the right query, and optimistic updates rolling back on error.

### 2.8 Verification and checkpoint

Same as Task 1.6: all checks on `main`, a headless browser journey (sign up → add note, URL and PDF → see them queued → filter → edit tags → delete → collections), and PROGRESS/DECISIONS updated.

## New environment variables

`REDIS_URL`, `STORAGE_DRIVER` (`local` | `s3`), `STORAGE_LOCAL_DIR`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `MAX_UPLOAD_MB`, `WORKER_CONCURRENCY`.

## Decisions needing approval

| #   | Decision                | Recommendation                                                                                                                                       |
| --- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| D10 | Object storage          | Local disk in dev/test. Cloudflare R2 in production (S3-compatible, no egress fees), behind the `StorageProvider` interface so S3 is a config change |
| D11 | Scope cuts              | Drop "saved findings"; defer password reset and email verification; add account deletion in Week 5–6; search history stays optional                  |
| D13 | Upload parsing          | `busboy` streaming with hard limits (no whole-file buffering), plus magic-byte check                                                                 |
| D14 | Duplicate URLs          | One copy per user: `409` with a link to the existing item                                                                                            |
| D15 | Week 2 worker behaviour | Real queue and worker plumbing, but no fake progress: items stay `queued` with an explanation until Week 3 extraction lands                          |

## Risks

- Redis in CI needs a GitHub Actions service container, which adds a few seconds to each run.
- PDF magic-byte checks reject some malformed-but-openable PDFs. That's acceptable for the MVP and the error is clear.
- Docker in the Claude dev container is occasionally restarted. Local infra may need `docker compose up -d` again (no effect on your machine).
