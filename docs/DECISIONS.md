# Recall — Decision Log

Approved decisions with their rationale. Proposals and alternatives are in `docs/PHASE1_PLAN.md` §5.

## 2026-12-19 — Phase 1 foundation (D1–D7, approved)

| #   | Decision                                                                                                                              | Rationale                                                                                                                                                                                                |
| --- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Code lives in a private GitHub repository; work lands as one reviewable PR per task.                                                  | Reviewable history, CI on every change.                                                                                                                                                                  |
| D2  | `apps/web` + `apps/server` (API and worker as two entrypoints of one package) + `packages/shared`; pnpm workspaces.                   | API and worker share models, config and services; one package avoids duplication while staying separately runnable. Deviation from the `apps/api` + `apps/worker` layout suggested in `ARCHITECTURE.md`. |
| D3  | Opaque server-side sessions stored (hashed) in MongoDB, HTTP-only cookie, argon2id password hashing.                                  | Revocable on logout, no extra infrastructure in Week 1.                                                                                                                                                  |
| D4  | Production browser traffic reaches the API same-origin through a Vercel `/api` rewrite; `SameSite=Lax` plus an Origin check for CSRF. | Cross-site cookies are blocked by Safari and increasingly by other browsers.                                                                                                                             |
| D5  | Neutral, accessible UI shell until UI references are supplied.                                                                        | `CLAUDE.md`: do not invent a visual direction.                                                                                                                                                           |
| D6  | Vitest everywhere, Supertest for API, Testing Library for web, `mongodb-memory-server` for integration tests.                         | One runner and one config style across packages.                                                                                                                                                         |
| D7  | Docker Compose for local infrastructure, MongoDB via `mongodb/mongodb-atlas-local:8`.                                                 | Same query path as Atlas in dev.                                                                                                                                                                         |

## Implementation notes

- **TypeScript pinned to 6.0.x (2026-12-19).** TypeScript 7.1 is the latest release, but `typescript-eslint` 8.76 supports `typescript <6.1`. Type-aware linting is worth more than the newer compiler for now. Revisit when `typescript-eslint` supports 7.x.
- **Node.** CI and `.nvmrc` use Node 24 LTS; `engines` allows `>=22.12` (Vitest 5 minimum).
- **Local vector search verified (2026-12-19).** On `mongodb-atlas-local:8`, a `vectorSearch` index was created with `createSearchIndex` and a `$vectorSearch` query returned scored results. The dev "fallback" from `ARCHITECTURE.md` §5 should therefore not be needed locally; re-verify against Atlas before Week 3.
- **Shared package is consumed as TypeScript source** (`exports` points to `src/index.ts`). Fine for Vite, Vitest and `tsx`; the server production build (Task 1.3) must bundle it.

## 2026-12-19 — Task 1.3 server foundation

- **Express 5.3** for native async error propagation (rejected promises reach the error handler without wrappers).
- **pino + pino-http** for structured JSON logs. Request bodies and query strings are never logged; credentials and cookies are redacted by path. `pino-pretty` is used only in `pnpm dev:server`.
- **Request IDs:** a well-formed upstream `X-Request-Id` (8–64 of `[A-Za-z0-9-]`) is reused, otherwise a UUID is generated. Always returned in the `X-Request-Id` response header.
- **Validation in handlers via `parseInput(schema, input)`** rather than a middleware that mutates `req`. Express 5 makes `req.query` read-only, and calling the parser inside the handler keeps the parsed type visible to TypeScript.
- **Mongoose `sanitizeFilter: true` globally.** Query operators arriving inside user input are wrapped in `$eq`, so the query fails closed. Code that builds operators deliberately must use `mongoose.trusted()`.
- **Error mapping not covered by API_SPEC:** oversized bodies return `413` with `VALIDATION_ERROR`, malformed JSON `400 VALIDATION_ERROR`, and `/api/ready` failures `503 INTERNAL_ERROR`. The spec has no dedicated codes for these; adding them would change the shared contract for little benefit.
- **Production build:** `tsup` bundles `src/api.ts` and the shared package (which ships TypeScript source) into `dist/api.js`. Other dependencies stay external.
- **Lint:** in test files, `no-unsafe-member-access` and `no-unsafe-assignment` are off, because Supertest bodies are `any` and asserting on them is the point of the test. They stay on everywhere else.

## 2026-12-19 — Task 1.4 authentication

- **Sessions:** 32 random bytes, base64url, in the `recall_session` cookie. Only the SHA-256 of the token is stored. Lifetime is fixed (`SESSION_TTL_DAYS`, default 7) with no sliding renewal. A MongoDB TTL index deletes expired rows, and lookups also check `expiresAt` because the TTL monitor runs only about once a minute.
- **Cookie:** `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` from `COOKIE_SECURE`, which env validation requires to be true in production.
- **Passwords:** argon2id at the OWASP baseline (m=19 MiB, t=2, p=1). Hashes are upgraded on login when the parameters change. Unknown emails are verified against a dummy hash so timing doesn't reveal which accounts exist.
- **Login responses:** unknown email and wrong password return the identical `401 UNAUTHENTICATED` "Incorrect email or password." Signup with a taken email returns `409 CONFLICT` (trade-off D12), enforced by the unique index so concurrent signups can't both succeed.
- **Session rotation:** signup and login delete any session the browser already had before issuing a new one (no fixation). Logout is idempotent and always clears the cookie.
- **CSRF:** all non-GET/HEAD/OPTIONS requests under `/api` must carry an `Origin` (or, failing that, a `Referer`) from `CLIENT_ORIGIN`. Requests with neither are rejected. This means non-browser clients must send `Origin` too.
- **Rate limits:** `express-rate-limit`, per IP, shared across `/auth/signup` and `/auth/login` (`AUTH_RATE_LIMIT_MAX` per `AUTH_RATE_LIMIT_WINDOW_MINUTES`, default 10 per 15 min). The in-memory store is correct only for a single process and moves to Redis in Week 2. There is no per-account lockout yet (noted as a follow-up).
- **`sanitizeFilter`:** our own operators use `mongoose.trusted()`, e.g. the session expiry check.
- **Lint:** `@typescript-eslint/no-unsafe-class-instance-assignment` is off, because it reports Mongoose's object-literal schema API and plain `Date`s as false positives.
- **Response shapes:** signup → `201 { user }`, login → `200 { user }`, me → `200 { user }`, logout → `200 null`. `user` is always `PublicUser` from `@recall/shared`.

## 2026-12-19 — Task 1.5 web foundation

- **React Router 8.5** (latest at time of writing), used in data-router mode (`createBrowserRouter` / `createMemoryRouter` in tests). Routes live in one `routes` array shared by the app and the tests.
- **Server state:** TanStack Query. The current user is the `["auth","me"]` query, where a 401 resolves to `null` (signed out) instead of an error. Logout clears the whole query cache so no private data outlives the session. No Zustand: nothing yet needs shared client state.
- **API client:** same-origin `fetch('/api/…')`. Every success payload is validated with a Zod schema, and only the documented error envelope is surfaced to users; anything else becomes a generic message.
- **Forms:** validated with the same shared Zod schemas as the API. Errors are tied to inputs with `aria-invalid`/`aria-describedby`, and focus moves to the first invalid field after a failed submit.
- **Open redirects:** `?next=` passes through `safeRedirectPath`, which accepts only same-site paths and never `/login` or `/signup`.
- **Visual direction:** neutral tokens in `apps/web/src/styles/index.css` (`@theme`) until UI references arrive (D5). Components use only token colours.
- **`vercel.json` deferred to deployment (Week 6).** The `/api` rewrite needs the real API hostname, and committing a placeholder host would be a fake config. Dev parity comes from the Vite proxy, which keeps the browser's `Origin` header (`changeOrigin: false`) so the CSRF check behaves as in production.
- **Browser end-to-end tests are not in the repo yet.** The journey was verified manually with a headless browser script (see PROGRESS). Adding Playwright to CI is a Week 6 candidate.

## 2026-12-21 — Week 2 plan approved (D10, D11, D13–D15)

| #   | Decision                                                                                                                         |
| --- | -------------------------------------------------------------------------------------------------------------------------------- |
| D10 | Object storage: local disk in dev/test, Cloudflare R2 (S3-compatible) in production, behind a `StorageProvider` interface        |
| D11 | Scope: drop "saved findings"; defer password reset and email verification; account deletion in Week 5–6; search history optional |
| D13 | Uploads parsed with streaming `busboy` and hard limits, plus a `%PDF-` magic-byte check                                          |
| D14 | One saved copy of a URL per user: `409` pointing to the existing item, enforced by a unique partial index                        |
| D15 | Week 2 worker does real queue plumbing but no fake progress: items stay `queued` with an explanation until Week 3 extraction     |

## 2026-12-21 — Task 2.1 schemas and models

- **Tags** are case-insensitive labels: trimmed, inner whitespace collapsed, lower-cased, de-duplicated, at most 20 per document and 40 characters each.
- **Saved URLs:** http(s) only, at most 2,048 characters, no embedded credentials, fragment removed. Removing the fragment makes duplicate detection reliable and never changes what the server returns.
- **List queries** are strict: unknown parameters are rejected (`400`) instead of ignored, so typos don't silently return unfiltered results. `limit` is at most 50.
- **Title sort** is case-insensitive via the `{ locale: "en", strength: 2 }` collation, which is also on the index.
- **Public mappers** are allow-lists, so `userId`, `storageKey` and `activeVersion` never reach clients. The strict shared response schemas catch any new field that isn't mapped deliberately.
- **`packages/shared` adds the DOM lib** for the `URL` global, which exists in both browsers and Node.

## 2026-12-21 — Task 2.2 queue and worker

- **BullMQ 6.9 + ioredis 6.2.** One `ingestion` queue. Jobs carry only `{ documentId, userId, version }`, validated by Zod both when enqueued and when processed.
- **Job id `<documentId>-v<version>`:** repeat enqueues of the same content version collapse into one job. BullMQ forbids `:` in custom ids, hence the `-v` separator. 5 attempts with exponential backoff from 5 s. Completed jobs are kept 24 h (max 1,000) and failed ones 7 days.
- **Worker safety:** the document is loaded with `{ _id, userId }`, so a job naming the wrong owner does nothing. Stale versions and non-queued documents are skipped. The write is conditional on `{ activeVersion, status: "queued" }`, so a concurrent edit or delete wins. Malformed payloads throw `UnrecoverableError` and are not retried.
- **Honest Week 2 stage (D15):** the processor sets `processingStage: "awaiting-extraction"` and leaves `status: "queued"`.
- **Separate env schemas:** the worker validates only `NODE_ENV`, `MONGODB_URI`, `REDIS_URL`, `LOG_LEVEL` and `WORKER_CONCURRENCY` (1–16, default 2). The API's schema adds its HTTP and auth settings, and both now require `REDIS_URL`.
- **Rate limits on Redis** (`rate-limit-redis`, key prefix `recall:rl:<name>:`), so limits hold across API instances. Tests without Redis still use the in-memory store.
- **`/api/ready`** now requires both MongoDB and Redis. The API still starts when Redis is down (ioredis reconnects), but it reports `503` until Redis is back.
- **Redis connection errors are logged by message only**, never with the URL, which can contain a password.
- **Tests use a real Redis** (local Docker or the CI service container) rather than a mock, because BullMQ's behaviour is what's under test.

## 2026-12-22 — Task 2.3 storage

- **`StorageProvider` interface** (`put`, `getStream`, `delete`, `exists`) with two adapters: `LocalDiskStorage` for development and tests, and `S3Storage` for any S3-compatible service (Cloudflare R2 in production, D10). `STORAGE_DRIVER` selects one, and env validation requires `s3` in production (hosted disks are ephemeral) plus all four S3 settings whenever it is used.
- **Keys are generated, never user-supplied:** `users/<userId>/<uuid v4>.pdf`. Every operation re-validates the key against a strict pattern, and the local adapter also proves the resolved path stays inside its root. Path traversal is rejected in both layers.
- **Size limits are enforced while streaming** (a counting transform), so oversized uploads are never fully buffered or stored. Failures leave nothing behind: the local adapter writes to a `.partial` file and renames it on success; the S3 adapter aborts multipart uploads (`leavePartsOnError: false`) and deletes any single-part object.
- **Local files are created `0600`**, readable only by the app's user.
- **S3 tests run against `motoserver/moto`**, a real S3-compatible HTTP server (MinIO no longer publishes community images). It's a Docker Compose service locally and a service container in CI. Behaviour specific to R2 still needs a check against a real bucket at deployment.

## 2026-12-22 — Task 2.4 create endpoints

- **Upload streaming (D13 implemented):** `busboy` streams the single `file` part through a `%PDF-` signature check straight into storage, which enforces `MAX_UPLOAD_MB`. Field order doesn't matter: text fields are validated after the file is stored, and the file is deleted if they (or the collection check, or the database write) fail. A `Content-Length` far over the limit is refused before reading, with `Connection: close`.
- **Authentication runs before the body is read**, so anonymous requests never reach storage.
- **Enqueue deadline (5 s):** the API shares a Redis client configured to retry forever (BullMQ requires it for workers), so a plain `queue.add` would hang during an outage. After the deadline the document is marked `failed` / `QUEUE_UNAVAILABLE`. If Redis later delivers the job anyway, the worker skips it because the document is no longer `queued`.
- **Duplicate URL (D14):** the unique index decides, so concurrent saves can't both succeed. The 409 carries `error.details.existingDocumentId`; `details` is a new optional string map on error bodies.
- **Server-chosen titles are flagged** (`autoTitle`) so Week 3 extraction can replace them, but never a title the user typed.
- **Foreign collection ids** are rejected exactly like missing ones (400 on `collectionIds`), so responses never reveal other users' data.
- **Not added (yet):** a per-user rate limit on create/upload. Recorded as a known issue; to revisit with the Week 5 hardening pass.

## 2026-12-22 — Task 2.5 library read, update, delete

- **One 404 for malformed, missing and foreign ids**, so responses never confirm that someone else's document exists.
- **Chunk deletion before the Chunk model exists:** delete removes rows from the `chunks` collection by `{ documentId, userId }` through the raw driver. Week 3 swaps in the model; the behaviour is already tested.
- **File cleanup is a separate BullMQ queue (`storage-cleanup`)** handled by the worker: 8 attempts with exponential backoff, job id `cleanup-<documentId>`. The processor only deletes keys under `users/<job userId>/`. Storage deletes are idempotent, so retries are safe. If the queue is unreachable, the API deletes the file inline and logs an error if that also fails.
- **Editing note text bumps `activeVersion`** and re-queues processing (PHASE1_PLAN gap 4). The ingestion worker already skips jobs for older versions.
- **`q` searches metadata with an escaped, case-insensitive regex.** Fine at MVP scale; content search is the `/search` work in Week 4.
- **New CI step `scripts/check-server-dist.sh`:** it loads the built `dist/api.js` and `dist/worker.js` under plain Node. A named import of `connection` from mongoose passed every Vitest test but crashed the built API (mongoose is CommonJS). A manual smoke run caught it, and this check now catches that kind of bug in CI.

## 2026-12-22 — Task 2.6 collections

- **No collection pagination, with a cap of 500 per user.** That keeps the list (used by pickers and the sidebar) a single bounded request.
- **`documentCount` is computed per request** with an aggregation over the user's documents, using the `{ userId, collectionIds }` index. It isn't stored, so it can't drift.
- **Delete order:** the collection is deleted first, then removed from the user's documents with `$pull`. If the second step failed, a document could briefly keep an id that no longer exists. That id matches no collection and is rejected if sent back on PATCH. A transaction would need a replica set in every environment, which the in-memory test server isn't. Revisit if this shows up in practice.

## 2026-12-22 — Task 2.7 library UI, part A

- **Task 2.7 ships as two PRs** to keep each one reviewable. Part A: dashboard, library list, add page. Part B: document detail and editing, delete, the collections page, and optimistic updates. Until Part B, list items are not links, so there are no dead controls.
- **Library filters live in the URL** (`?type=pdf&q=…`). They survive refresh and back/forward, and are parsed with the API's own schema. Invalid values are dropped, not sent.
- **"Add" is a page (`/library/add?type=pdf|url|note`), not a modal.** Simpler focus handling and deep-linkable from the dashboard.
- **Uploads use XMLHttpRequest** because `fetch` can't report upload progress. Error handling is shared with `apiRequest`. Text fields are appended before the file.
- **Client PDF pre-check** (name, empty, size against `DEFAULT_MAX_UPLOAD_MB`) only gives faster feedback. The server stays the authority and its 413/415 verdict is shown on the file field.
- **Dashboard counts are real:** one `limit=1` list request per status, reading `total`. Processing and Ready show 0 until Week 3, because that's the truth.
- **Honest status copy (D15):** queued items read "Saved. Waiting for processing.", and the library shows one notice explaining that extraction isn't built yet.

## 2026-12-22 — Task 2.7 library UI, part B

- **Optimistic updates where they're safe:** document metadata (title, description, tags, collections) and collection renames show immediately and roll back on error, with the server's message. New note text isn't optimistic: it changes processing state, so the screen waits for the server's version.
- **Delete confirmations are inline panels, not `window.confirm`.** Focus moves to Cancel when the panel opens and returns to the trigger when it closes. The copy says what is and isn't removed (a collection's items are kept).
- **Unknown, deleted and other users' item ids all show "Item not found"**, matching the API's single 404.
- **External source links** open in a new tab with `rel="noopener noreferrer nofollow"`.

## 2026-12-24 — Task 3.1 text primitives

- **Started before the Week 3 card was answered.** This task uses only the defaults proposed in D20 (chunk sizes) and D21 (tokeniser), and both are constructor options or constants, so a different answer changes values, not code. It needs none of D16–D19 or D22.
- **Code lives in `apps/server/src/ingestion/text/`** (server-only, pure functions, no I/O). Search queries in Week 4 use the same `tokenize`, so keyword matching on chunks and queries can't drift apart.
- **Offsets refer to the cleaned text.** Raw extracted text is never stored (gap 5), so the cleaned text is the only reference point. Each chunk stores its own text for citations.
- **Single line breaks are kept** as weak chunk boundaries. Notes use them for lists. Words hyphenated across a PDF line break are not re-joined, because that would also join real compounds ("well-known").
- **Chunk boundary choice:** in the window from 60% of the target up to the maximum, the strongest boundary type wins (paragraph, then line, sentence, clause, word), and among those the one closest to the target. Text with no spaces is hard-cut at the target. The overlap is moved forward to start on a word.
- **Options are validated:** target at least 100, max at least target, overlap at most half the target. Invalid settings fail at startup, not mid-ingestion.
- **Tokeniser:** NFKC, lower case, inner apostrophes dropped, runs of Unicode letters, marks and digits. Removes a 33-word stop list and single Latin letters, and skips tokens over 64 characters. No stemming yet (Week 6 evaluation). Scripts without spaces (Chinese, Japanese, Thai) tokenise poorly, and semantic search covers them.

## 2026-12-24 — Week 3 plan approved; Task 3.2 extractors

- **The Week 3 plan was approved with every recommendation (D16–D22):**
  - D16: Voyage `voyage-4-lite`, 1024 dimensions.
  - D17: `unpdf`.
  - D18: Readability with `linkedom`.
  - D19: the test embedding provider in tests and CI only.
  - D20: chunk defaults.
  - D21: term frequencies on chunks.
  - D22: no OCR.
- **`unpdf` 3.1.0 uses its bundled serverless pdf.js build**, with no `pdfjs-dist` or canvas dependency. That build never runs scripts embedded in a PDF. It gets a copy of the bytes, because pdf.js takes ownership of typed arrays.
- **Errors are typed `IngestionError`s** with a stable code, a user-safe message and a `permanent` flag. The parser's own error is kept only as `cause`, for logs. Task 3.5 maps `permanent` to BullMQ's `UnrecoverableError`.
- **Limits fail clearly instead of truncating:** more than 500 pages gives `PDF_TOO_MANY_PAGES`, and more than 2,000,000 cleaned characters gives `TEXT_TOO_LONG`. Silently indexing part of a document would make search results look complete when they aren't. The page limit is checked before any text is extracted.
- **PDF metadata titles are used only if they look real.** Defaults such as "untitled", "Microsoft Word - …" or a bare file name are ignored, and so is anything over 300 characters. As in Week 2, a title is only ever applied when the user didn't type one (`autoTitle`).
- **Test PDFs are generated by `scripts/generate-pdf-fixtures.py`** (reportlab and pypdf) and committed, so CI doesn't need Python. The script documents each fixture's exact contents.

## 2026-12-24 — Task 3.3 safe URL fetching and HTML extraction

- **The address check runs inside the connection's own DNS lookup.** The fetcher uses an undici `Agent` with a custom `lookup`, so the address that was checked is the one that gets dialled. That closes DNS rebinding without a separate resolve-then-connect step.
  - Every hop of a redirect gets a fresh connection, with no keep-alive reuse, and so a fresh check.
  - If any address a hostname resolves to is non-public, the whole hostname is refused.
  - IP literals never go through DNS, so they are checked before the request.
- **"Public" means ipaddr.js range `unicast` and nothing else.** IPv4-mapped IPv6 is unwrapped first. This refuses:
  - loopback, private, carrier-grade NAT and link-local, including cloud metadata at 169.254.169.254 and fd00:ec2::254;
  - multicast, reserved and documentation ranges;
  - 6to4, Teredo and NAT64 prefixes, which can carry a private IPv4 address.
- **Only http and https on default ports, with no credentials in the URL.** Non-standard ports are how internal admin services are usually reached. Tests use a local server, so they turn this off with a test-only option.
- **Limits:**
  - redirects are followed by hand, at most 5;
  - one 10 s deadline covers every hop;
  - bodies are capped at 5 MB, by Content-Length and while streaming;
  - `Accept-Encoding: identity`, so the cap counts real bytes (no decompression bombs);
  - only HTML and PDF are accepted, so a PDF link goes through the PDF extractor.
- **Errors are split into retryable and permanent:**
  - **Retryable:** network failures and timeouts (`URL_UNREACHABLE`), and HTTP 429 and 5xx (`URL_SERVER_ERROR`).
  - **Permanent:** other 4xx (`URL_HTTP_ERROR`), blocked addresses, too many redirects, too large, unsupported type, and no readable content.
- **HTML extraction:**
  - Page chrome (nav, footer, aside, forms, `aria-hidden`) is removed first.
  - Mozilla Readability then runs on linkedom with `charThreshold` 200. Its HTML output becomes text with paragraph breaks around block elements, and `<br>` becomes a line break.
  - The title comes from Readability, then `og:title`, then `<title>`.
  - The canonical URL is kept only if it's http(s).
  - The charset is taken from the header, then `<meta charset>`, then UTF-8.
  - Pages with under 50 characters of text fail with `URL_NO_CONTENT` (JavaScript-only apps, login walls). No headless browser, per the MVP scope.
- **The dev container can't reach most public websites**, so these tests use a local HTTP server with an injected resolver. A real-site check runs in the Task 3.8 browser verification.

## 2026-12-24 — Task 3.4 embedding provider

- **The interface follows ARCHITECTURE §7:** `embedDocuments(texts)` and `embedQuery(text)`. Each provider also exposes `name`, `model` and `dimensions`, so chunks can record which model made their vectors.
- **New `VOYAGE_BASE_URL`, defaulting to `https://ai.mongodb.com/v1`.** Voyage AI is now part of MongoDB, and keys created in Atlas use that host. Older Voyage dashboard keys use `https://api.voyageai.com/v1`. Both serve the same `/embeddings` API ([MongoDB API reference](https://www.mongodb.com/docs/api/doc/atlas-embedding-and-reranking-api/operation/operation-createembedding)). It must be https.
- **Request shape:**
  - `input_type` is `document` for chunks and `query` for searches, as Voyage recommends for retrieval.
  - `output_dimension` comes from `EMBEDDING_DIMENSIONS` (256/512/1024/2048, default 1024).
  - `truncation: false`, so over-long input fails instead of being silently cut. Chunks are at most 2,400 characters, far below the 32k-token context.
- **Batching:** at most 128 inputs and about 100k estimated tokens (characters ÷ 3) per request. Voyage allows 1,000 inputs and 1M tokens for voyage-4-lite, but smaller batches make each retry cheaper.
- **Retries:**
  - Up to 4 retries for 429, 5xx, network errors and timeouts (30 s per request).
  - The delay uses full jitter (random up to 500 ms × 2ⁿ, capped at 20 s). A `Retry-After` header (seconds or a date, capped at 60 s) takes priority.
  - 400, 401 and 403 are never retried.
- **Responses are validated:** they must have the expected shape, every index exactly once, and exactly `EMBEDDING_DIMENSIONS` numbers per vector. Anything else is `EMBEDDING_BAD_RESPONSE`, never a silently mismatched vector.
- **Secrets and text stay out of logs.** Provider error bodies are discarded unread, because they can echo input. Retry logs record attempt, delay, status and batch size only. A test captures the log output and checks that the key and the text never appear in it.
- **No key means items fail clearly (D19):**
  - Without `VOYAGE_API_KEY`, the app still starts, and items fail with `EMBEDDINGS_NOT_CONFIGURED`.
  - `EMBEDDING_PROVIDER=test` is a deterministic feature-hashing provider (`recall-test-hash-v1`) for tests and CI. Env validation refuses it in production.

## 2026-12-24 — Task 3.5 ingestion pipeline

- **Live chunks are chosen by `Document.indexedVersion`, not by a flag on each chunk.**
  - Writing a version's chunks and making them live are separate steps, and only the second is one atomic, conditional document update.
  - Searches filter chunks to `ingestVersion === indexedVersion`. Week 4 joins documents for titles anyway, so this costs nothing extra.
  - A crash at any point leaves at worst some unused chunks of another version. They're never visible, and the next successful run deletes them.
- **While a new version is being built, the old one stays searchable.** Search results for a note being edited show its previous text until the new version is ready. Hiding it would make a just-edited item disappear from search for seconds or minutes.
- **Races are decided by conditional updates on `activeVersion`.**
  - Every stage change and the final swap match `{ _id, userId, activeVersion: version }`.
  - If a newer edit or a delete overtook the job, the match fails. The job deletes the chunks it wrote and finishes as "skipped", not "failed".
- **Retries:**
  - Only errors marked permanent (`IngestionError.permanent`, or an `EmbeddingError` that isn't retryable) fail at once. They're thrown as BullMQ `UnrecoverableError`, so the job isn't retried.
  - Retryable errors keep the item in `processing` and rethrow, so BullMQ retries them (5 attempts, exponential backoff from 5 s).
  - On the last attempt, the item is marked `failed` with that error's code.
  - Unknown errors are treated as retryable. If they still fail on the last attempt, the item gets the generic `PROCESSING_FAILED` message, and the real error goes only to the worker log.
- **Re-runs are idempotent.** Before inserting, a job deletes chunks of its own version. A retried attempt, or a stalled job BullMQ hands to another worker, can't duplicate chunks. A document in `processing` can be picked up again for the same version.
- **Retrying a failed item is allowed only for `failed` items.** It's conditional on `{ status: "failed", activeVersion }`, so a double click starts one version. It's limited to 30 per user per hour, because each retry repeats extraction and paid embedding calls. Re-indexing `ready` items isn't offered yet.
- **`createRateLimiter` gained a `perUser` option** that keys by the signed-in user id. It's for limits on actions that cost money, where an IP-based key is wrong both ways: a shared office IP, or a user switching networks.
- **Chunk inserts must not use `lean: true`.** Lean `insertMany` skips casting, so `userId` and `documentId` were stored as strings and no ownership-scoped query matched them. A pipeline test caught it. The code now carries a comment explaining why.
- **Worker env gained `CHUNK_TARGET_CHARS`, `CHUNK_OVERLAP_CHARS`, `CHUNK_MAX_CHARS` and `PDF_MAX_PAGES`.** Invalid chunk settings stop the worker at startup with the rule that failed. `URL_FETCH_TIMEOUT_MS` and `URL_FETCH_MAX_BYTES` from the plan were left as code constants (10 s, 5 MB). They're security limits rather than tuning knobs, so they shouldn't be loosened by accident.

## 2026-12-24 — Task 3.6 indexes, corpus stats and filter copies

- **`pnpm db:indexes` creates every Mongoose index plus the vector index, then waits until the index is queryable.** It's a script, not an API or worker startup step. Creating search indexes needs more privileges than the app should run with, and it can take minutes on Atlas.
- **When the dimensions change, the vector index is dropped and recreated.** Atlas Local rejects in-place `updateSearchIndex` for vector indexes ("mappings is required"). A dimension change means every chunk has to be re-embedded anyway, so nothing usable is lost.
- **Vector search tests run against a real Atlas Local container**, not a mock. CI now runs `mongodb/mongodb-atlas-local:8` as a service (`TEST_ATLAS_URI`). The tests create the index, check it's idempotent, change the dimensions, and run a `$vectorSearch` with `userId` and `type` pre-filters. Plain MongoDB gives a clear `VectorSearchUnsupportedError`.
- **Corpus stats are kept up to date incrementally, with a repair function.**
  - The swap uses `findOneAndUpdate` with `returnDocument: "before"`, so the worker knows the previous live counts without another query.
  - A crash between the swap and the `$inc` could cause drift. `recomputeCorpusStats` rebuilds the stats from live chunks.
  - Exact stats aren't critical: they only set BM25's length normalisation and IDF scale.
- **Filter copies on chunks are updated where the change happens:**
  - the document PATCH;
  - collection delete;
  - the worker right after its swap, for edits made during processing.
  - It isn't a background sync, so search filters are correct as soon as the request returns.

## 2026-12-24 — Task 3.7 processing UI

- **Statuses refresh by polling, every 3 seconds, and only while something is unfinished.**
  - The library list polls while any row on the page is queued or processing. The detail page polls while its item is. The dashboard's Queued and Processing tiles poll while their count is above zero.
  - TanStack Query pauses polling in hidden tabs, and it stops when everything is ready or failed.
  - I didn't use server-sent events or WebSockets. They would add a long-lived connection to the API and to the Vercel rewrite (D4) for a status that changes a few times per item. We can revisit this if polling load is ever measurable.
- **Retry appears only where it can help.** Failures caused by the saved input itself (a password-protected or unreadable PDF, a scanned PDF with no text, a file too large, a blocked address) fail the same way every time. The UI keeps the reason but shows no Retry for them, and the API refuses them with 409, so a script can't burn embedding calls on them. Website errors stay retryable, because the site can change.
- **The stage text maps the worker's real `processingStage`.** An unknown stage shows "Processing…", never an invented step or a percentage.
- **Small fix outside the task:** the app header overflowed by 8px at phone width since Collections was added in Week 2. It now wraps. I checked it at 390px and 320px.

## 2026-12-24 — Week 4 plan approved (D23–D29)

The user replied "ok" right after being asked to approve or change the Week 4 plan. That was taken as approval of every recommendation in `docs/PHASE4_PLAN.md`, and they were told this reading so they could correct it:

- D23 BM25 `k1 = 1.2`, `b = 0.75`, Lucene IDF.
- D24 a `live` flag on chunks.
- D25 RRF `k = 60`, 50 candidates per list, at most 3 passages per document.
- D26 in-process LRU for query vectors.
- D27 say so when semantic search is unavailable.
- D28 highlight offsets, not HTML.
- D29 defer search history.

**Task 4.1:** BM25 and top-K are pure functions with no database access. Retrieval (Task 4.3) supplies the candidates and statistics, so the ranking maths is unit-tested on its own.

## 2026-12-24 — Task 4.3 keyword retrieval

- **Live handover order:** first set the old version to `live: false`, then the new one to `live: true`. Doing it the other way round would briefly show the document twice and count it twice. The cost is a moment, measured in milliseconds, where the document has no live chunks. A failure between the steps throws, so BullMQ retries the job. The swap's condition still matches, so the retry finishes the handover.
- **IDF and N always cover the user's whole live library**, even when filters are applied. Scores then don't change because a filter is on: the same passage scores the same whether or not you filter by tag, which a test checks.
- **Tag filter means "has all of these tags"** (`$all`). Type filter means "any of these types". Collection filter is one collection. These match the API spec's example shape (`type: [...]`, `tags: [...]`, `collectionId`).
- **Candidates are capped at 5,000 per query, and `capped: true` reports it.** Which candidates are kept past the cap follows index order, not relevance. That's acceptable for a personal library, and the cap is logged so we can see if it is ever hit (Task 4.5).
- **`pnpm db:indexes` now uses `syncIndexes` for chunks**, to drop the replaced `{ userId, "terms.t" }` index. That only touches indexes on the chunks collection. Other models still use `createIndexes`.

## 2026-12-24 — Task 4.4 semantic retrieval

- **`embeddingModel` is now a vector filter field, and every semantic query filters on it.** AI_SEARCH §4 says never to mix vectors from different models. A dimension change already forces a rebuild, but two models with the same dimension would otherwise be compared silently. Adding the field means one more `pnpm db:indexes` (the index is recreated, and chunks don't change).
- **The index state is checked before querying**, and "ready" is cached for 30 seconds. Atlas returns an empty result, not an error, for a missing or building index, so without this check "not set up" would look like "nothing found". This is D27's "say so" rule applied at the retrieval layer. Task 4.5 maps `SemanticUnavailableError` and `EmbeddingError` to 503 or degraded hybrid results.

## 2026-12-24 — Task 4.5 search API

- **New error code `SERVICE_UNAVAILABLE` (503).** `semantic` mode can't fall back to anything without misleading the user (D27), and none of the existing codes fit "set up incorrectly or temporarily down".
- **The per-document cap is applied after loading chunks, not inside fusion.** Chunks that stopped being live since retrieval are dropped first, so a deleted or reprocessed item can't use up one of a document's 3 slots. Each list asks for `topK × 3` candidates in single modes, and 50 each in hybrid, so the cap rarely leaves fewer than `topK` results.
- **Snippets highlight every query term present, in every mode.** Semantic-only results can still contain the query's words, and highlighting them helps the user see why a passage matched. Nothing is highlighted that isn't really in the passage.
- **Results are loaded again by `userId`.** Retrieval already filters by user, but the chunk and title lookups do too, so a bug in a retriever can't leak another user's passage (a test injects such a bug).

## 2026-12-24 — Task 4.7 Week 4 checkpoint

- **Week 4 is complete.** Every exit criterion passed on a fresh clone; the evidence is in PHASE4_PLAN "Checkpoint".
- **Deviation:** the latency sample used the test embedding provider and a synthetic 355-chunk corpus, not real material. It shows the cost of retrieval and ranking, but not the Voyage call. Week 6 measures again on real data.
- **Proposed, not decided:** a minimum similarity score for meaning search (D33), plus D30–D32 and D34–D36 for Week 5. These wait for approval in PHASE5_PLAN.md.

## 2026-12-25 — Week 5 plan approved

- **D30–D36 approved as recommended** (decision card, 2026-12-25):
  - Claude Opus 5.6 at `medium` effort, configurable with `CHAT_MODEL`;
  - inline `[S1]` markers plus `citationIds`, validated by the server;
  - top 8 passages within about 6,000 tokens, no streaming;
  - `SEMANTIC_MIN_SCORE`, unset until calibrated;
  - separate message collection;
  - no model call when there is no evidence;
  - 20 questions per user per minute, with no question or answer text in logs.
- **Task 5.1 differences from DATABASE §5:**
  - citations carry an `index` and a required `excerpt` snapshot;
  - conversations carry `messageCount` and an optional `documentId`;
  - messages store `model` and `usage` for cost reporting, which the API never returns.

## 2026-12-25 — Task 5.2 chat provider

- **The Anthropic SDK is `@anthropic-ai/sdk` 1.25.0.** Requests use `client.beta.messages.parse` with:
  - structured output (`output_config.format`, from a Zod schema);
  - explicit `effort`;
  - no sampling parameters (current models reject them);
  - the SDK's default of 2 retries, with backoff, for connection errors, 429 and 5xx.
- **Refusal fallback is on: `fallbacks: "default"` with the `server-side-fallback-2026-07-01` beta.** When a request is declined by a safety classifier, the API re-runs it inside the same call on a model it picks for that refusal category. The answer records which model actually answered. This is Anthropic's recommended default for current models. Turn it off by removing the two fields in `ai/chat/anthropic.ts`.
- **A response is used only when `stop_reason` is `end_turn` and the output parses against the schema.**
  - `refusal` → `CHAT_REFUSED` (422).
  - `max_tokens`, `schema_enforcement_failed` or any other stop, a cut-off answer or output that doesn't match the schema → `CHAT_BAD_OUTPUT` (502).
  - Auth failures → 503; 429 → 503 "busy"; 5xx and network errors → 503; other 4xx → 502.
  - Each has a fixed user message, and provider bodies are never echoed.
- **Deviation:** `CHAT_MAX_OUTPUT_TOKENS` defaults to 8000, not 2000. With adaptive thinking, thinking tokens count toward the limit, and a cut-off response is discarded. So a low cap would waste paid calls rather than save money. The prompt (Task 5.3) keeps answers short.
- **Dependency note:** the SDK brings in `@opentelemetry/api`. That gave vitest a second peer variant, which broke jest-dom's types in the web app. `pnpm dedupe` fixed it, and the lockfile now has one vitest variant again.
- **Auth detail:** SDK 1.x sends the API key as `Authorization: Bearer …`. The key is read only from `ANTHROPIC_API_KEY`, and the app still starts without it: questions then return `CHAT_NOT_CONFIGURED` (503).

## 2026-12-25 — Task 5.3 retrieval and prompt

- **Context uses `runSearchWithText`,** the same hybrid search as `/search`. It also returns full chunk text to server code; the HTTP search response is unchanged. The per-document cap of 3 also applies to answers, so one long PDF can't fill the context.
- **Asking about one item** adds a server-only `documentId` filter to both retrievers. In vector search it is a pre-filter, since `documentId` was already in the index's filter fields.
- **Token estimate:** 4 characters per token. It only sizes the budget, and the provider reports real usage. The first passage is always kept, because chunks are at most 2,400 characters.
- **Passages are wrapped as XML-like elements with their text escaped,** not as plain text with separators. That way a saved page can't close its own element or forge `<source id="S9">`. The system prompt says source text is material, not instructions.
- **The test chat provider** now cites the `<source id>` elements it receives, so API tests in Task 5.4 exercise the real context format.

## 2026-12-25 — Task 5.4 ask endpoint

- **Nothing is saved until the answer is ready.** The plan's flow saved the question first. If the model call failed, that left an unanswered question behind, and a retry duplicated it. The conversation and both messages are now written only after a successful answer (or the no-evidence reply). The cost is that a question isn't kept when the answer service is down.
- **Response shape:** `{ conversation, question, answer }` instead of the flat fields in the original API_SPEC example. The UI gets the saved messages and the updated conversation in one response.
- **Markers:** the model writes `[S2]`, and the server rewrites it to `[n]`, numbered by first use, matching `citations[].index`. Unknown ids are removed from the text, and the `[S1, S3]` form is handled too. Ids listed but never marked are still cited, after the marked ones.
- **An answer with no valid citations counts as insufficient evidence,** even if the model said otherwise. A grounded answer must point at something.
- **Cap check is atomic:** two message slots are reserved with a conditional update, so concurrent questions can't pass 200 messages.
- **Scope:** a conversation stays scoped to an item while every question is about that item. Asking a follow-up about something else clears it.
- **New error code `ANSWER_REFUSED` (422)** for model refusals, because rephrasing can help where a 5xx would suggest retrying. Other provider failures use `SERVICE_UNAVAILABLE` with `details.reason`.

## 2026-12-25 — Task 5.5 Ask UI

- **Routes:** `/ask` starts a conversation, `/ask?documentId=` scopes it to one item, and `/ask/:id` continues one. On wide screens the conversation list sits beside the thread. On phones, the list shows on `/ask` and a conversation has an "All conversations" link.
- **No optimistic answers:** the question shows as pending while the server answers, and the saved turn replaces it. A failed question stays in the box with Try again. There's no Try again when retrying can't help: a full conversation, a refusal, or no API key.
- **Citations:** `[n]` markers become links to the cited passage only when a citation with that number exists. Anything else stays plain text. All text is rendered as text, never HTML.
- **Finding from the browser run:** with vector search working, a library with any items always returns its nearest passages. So the no-evidence path (no model call) only triggers for an empty library, or an item scope with no match, until `SEMANTIC_MIN_SCORE` is calibrated. Until then, unrelated questions still reach the model, which must report insufficient evidence itself. Calibration is in Task 5.6.

## 2026-12-25 — Task 5.6 Week 5 checkpoint

- **New scripts:**
  - `pnpm smoke:chat` makes two real calls with fixed sample sources and checks grounding, the injected page and insufficient evidence.
  - `pnpm calibrate:semantic` embeds 16 fixed sentences and suggests `SEMANTIC_MIN_SCORE` on Atlas's 0–1 scale, computed as (1 + cosine) / 2. When related and unrelated pairs overlap, it keeps every related pair.
  - Neither sends user data. Their check logic is unit-tested without the network.
- **Calibration uses fixed sentences, not your library.** It's quick and private, but a rough guide; Week 6's evaluation set gives a better-grounded value (PHASE6_PLAN Task 6.4).
- **Proposed, not decided:** D37–D42 for Week 6, in PHASE6_PLAN.md.

## 2026-12-25 — Week 6 approved; Task 6.1 evaluation set

- **D37–D42 approved as recommended** (in this thread, 2026-12-25):
  - **D37:** Render (API and worker) plus Vercel, Atlas Free, Render Key Value and R2.
  - **D38:** a small hand-made, openly licensed corpus.
  - **D39:** answer evaluation runs on demand, with the cost shown first.
  - **D40:** signup allowlist.
  - **D41:** 100 questions per user per day.
  - **D42:** early users after launch.
- **Corpus source: MDN Web Docs, not Wikipedia.** This differs from the D38 examples. MDN's prose is CC BY-SA 2.5, it's reachable from this environment (via raw.githubusercontent.com, at a pinned commit), and technical documentation is what Recall is for.
  - The corpus is a derivative and stays under CC BY-SA 2.5, with attribution in `eval/corpus/ATTRIBUTION.md`. It's separate files, so the code's licence is unaffected.
  - Markup, code samples, images and the Specifications, Browser compatibility and See also sections were removed. Two guides were turned into PDFs and seven into HTML pages, so every ingestion path is exercised.
- **Labels are anchor phrases, not chunk ids.** A passage counts as relevant if it contains the whole anchor. With overlapping chunks, an anchor can sit in two chunks, and either one counts.
- **The generated corpus is excluded from Prettier** so it stays exactly as the build script writes it.

## 2026-12-25 — Task 6.2 retrieval evaluation

- **Metrics live in `apps/server/src/eval/metrics.ts`, not `search/metrics.ts`** as PHASE6_PLAN said. They're only used by the evaluation, so they sit with it and stay out of the request path.
- **The evaluation indexes through the real worker code.** `createIngestionProcessor` is called directly (no queue), and web pages come from a local server through the same SSRF-checked fetcher, allowed to reach 127.0.0.1 for a fixed test hostname only. So the numbers cover extraction and chunking as they run in production.
- **A separate database is required.** `EVAL_MONGODB_URI` must be set and must differ from `MONGODB_URI`. Only the fixed evaluation user's documents, chunks and stats are deleted, so another user's data in that database is untouched (tested).
- **Added "Doc hit@10"** beside the planned metrics. The first run showed that keyword search finds a labelled document for all 32 answerable questions, while Recall@10 is 0.781. Without it, "right document, wrong passage" and "missed entirely" look the same.
- **Results aren't committed.** `eval/results/` is git-ignored. Numbers that matter are copied into the docs with their date, corpus, model and sample size.
- **No calibration from test embeddings.** The test provider hashes words, so its scores say nothing about a model's; the report suggests a `SEMANTIC_MIN_SCORE` only with a real provider.

## 2026-12-25 — Task 6.3 answer evaluation

- **The ask logic moved into `ai/answer.ts` (`answerQuestion`).** The route keeps ownership checks, the message cap, persistence and logging; retrieval, the model call and citation validation are shared with the evaluation, so it measures exactly what users get. Behaviour is unchanged (the 12 ask API tests pass unmodified). The failure log line no longer carries the source count, because the context isn't available after a failed call.
- **Cost confirmation (D39):** the script builds every real prompt first and shows estimated input tokens and a cost range. The low end assumes 1,000 output tokens per answer, the high end the `CHAT_MAX_OUTPUT_TOKENS` cap, because thinking length varies. Without a terminal it cancels rather than spending; `--yes` skips the question.
- **Prices live in `eval/pricing.ts`** with their source and date. An unknown model's cost is reported as unknown rather than guessed. A failed call makes the total unknown, because it may have been billed without usage being reported.
- **Citation precision is a lower bound.** It is measured against anchor labels, which mark one passage per fact.
- **Only the dry run has been run here.** There is no Anthropic key in this environment, so the first real numbers come from a run on your machine.

## 2026-12-25 — Local only, zero cost; Task 6.4 limits

- **Recall runs on the user's own computer, at zero cost** (decided in this thread, 2026-12-25): "no not online", then "zero cost", then "Free local models (Ollama)" on the decision card. This replaces parts of earlier decisions:
  - **D37 (hosting) is withdrawn.** Nothing is deployed, so there's no Render, Vercel, Atlas, Redis or R2 bill. PHASE6_PLAN Task 6.5 becomes a one-command local setup instead of a deployment.
  - **D16 and D30 (Voyage embeddings, Claude answers) change to local models served by Ollama,** behind the existing provider interfaces, in the next task. Voyage and Claude stay available as options.
- **D40 signup allowlist:** implemented as approved, but it matters less now. On a personal computer it stays unset, which means open signup. `SIGNUP_ALLOWLIST` takes emails or `@domain` entries, matched case-insensitively, and is checked before the password is hashed or anything is stored. Env errors name the entry's position, never its value. The production rule (refuse to start without a list unless `SIGNUP_OPEN=true`) is kept, because it costs nothing and protects anyone who later hosts it.
- **D41 daily cap:** `ASK_DAILY_LIMIT` (default 100) runs as a second limiter after the per-minute one, per user, stored in Redis. The window is 24 hours from the first question in it, not a calendar day. With local models it limits machine load rather than money.
- **Conversation paging:** the API already paged; the Ask sidebar now loads 50 at a time with "Show more".

## 2026-12-25 — Ollama providers (local, free AI)

- **Ollama behind the existing interfaces.** `EMBEDDING_PROVIDER=ollama` and `CHAT_PROVIDER=ollama`, plus `OLLAMA_URL`, talk to Ollama's HTTP API (`/api/embed`, `/api/chat`) with plain `fetch`; no new dependency. Voyage and Claude remain available as options.
- **Defaults for the user's computer** (16 GB of RAM, no graphics chip, stated in this thread): `embeddinggemma` at 768 dimensions for search by meaning, and `gemma4:e4b` for answers, which runs faster on a processor than `qwen3.5:9b` at some cost in quality. Answers time out after 5 minutes (`CHAT_TIMEOUT_MS=300000`; the ceiling is now 15 minutes). Speeds are estimates until `pnpm eval:answers` measures them on that machine.
- **Same answer contract (D31).** The reply must match `generatedAnswerSchema`, which is passed as Ollama's `format` JSON schema and repeated in the system prompt, as Ollama's guide recommends. Temperature is 0. A cut-off reply (`done_reason` other than `stop`) or one that doesn't match the schema is rejected, never partly used. Citations are validated by the caller exactly as before.
- **Embedding task prefixes.** EmbeddingGemma and Qwen3-Embedding expect task prefixes on queries (and EmbeddingGemma on documents); the adapter adds them by model name. Vectors of the wrong size are refused rather than stored. `EMBEDDING_DIMENSIONS` now also allows 768.
- **`CHAT_CONTEXT_TOKENS`** (default 6000, D32's budget) makes the passage budget configurable; `.env.example` uses 3000 so a processor reads less per question. **`OLLAMA_NUM_CTX`** (default 16384, `.env.example` 8192) sets Ollama's context window, whose own 4,096 default can't hold the passages.
- **Clear local errors.** New codes `CHAT_LOCAL_UNREACHABLE` ("Start Ollama"), `CHAT_MODEL_MISSING` and `EMBEDDING_MODEL_MISSING` ("run ollama pull"). Questions and document text never appear in errors.
- **Env guards.** Choosing `ollama` with a Claude or Voyage model name fails at startup with a hint.
- **Evaluation:** local models count as free, so `pnpm eval:answers` runs without the cost question.
- **Not run against a real Ollama here.** This environment can't download Ollama models; the adapters are tested against a fake Ollama server that follows the documented API.

## 2026-12-25 — Task 6.5 (local): one-command start

- **`pnpm start:local` replaces deployment** (D37 withdrawn). It's a TypeScript script run with tsx, with no new dependency:
  1. Preflight: `.env`, Docker, and Ollama with the configured models, via Ollama's `/api/tags`. Each failure prints the exact fix.
  2. `docker compose up -d mongodb redis`, then a wait until both are healthy. A port conflict gets a plain message.
  3. `pnpm db:indexes`.
  4. The API, worker and web app run in development mode, with labelled output. If one exits, the others stop, and Ctrl+C stops all three.
- **Development servers, not production builds.** For one person on their own computer, the dev servers are simpler (no build step) and fast enough. The production build and start commands still work, but aren't part of the local path.
- **Docker stays.** MongoDB Atlas Local is what provides vector search locally (D22). The S3 test container isn't started, because local disk storage is the default.

## 2026-12-25 — Product website

- **A public page, not a hosted app.** The owner chose "Product website, app stays local". Visitors read about Recall and install it themselves. The app stays local and zero cost.
- **GitHub Pages.** The repository is public, so Pages is free and needs no new account. The page is served from `/recall/`, so every link in it is relative.
- **Plain HTML and CSS in `site/`, outside the pnpm workspace.** One page doesn't need React or a build step. It has one small script, for the Copy buttons, and makes no third-party requests: the font (Schibsted Grotesk, SIL OFL) is self-hosted.
- **Visual direction.** Blue, ink and highlighter yellow come from the app's own tokens. JellyKit is the owner's style reference; its live design hasn't been viewed yet.
- **Honest content.** Screenshots are of the real app, in keyword mode, with the MDN evaluation articles. There's no Ask screenshot because this environment can't run the local answer model and the test provider's text isn't a real answer. The page says that search by meaning and answer quality are unmeasured.
