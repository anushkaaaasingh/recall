# Recall — Architecture Review and Phase 1 Plan

**Status:** Approved (D1–D7) and implemented. Phase 1 complete as of 2026-12-19.
**Date:** 2026-12-19
**Inputs read:** `CLAUDE.md`, `README.md`, `docs/PRODUCT_SPEC.md`, `docs/ARCHITECTURE.md`, `docs/DATABASE.md`, `docs/API_SPEC.md`, `docs/AI_SEARCH.md`, `docs/ROADMAP.md`, `docs/PROGRESS.md`.

**Repository state observed:** Only the documentation set exists in the project's shared folder. No application code, `package.json`, Git history or lockfile was visible. If the local `recall` folder on your machine contains code, connect it (or push it to GitHub) and I will re-inspect before Phase 1 starts.

---

## 1. My understanding of Recall

Recall is a single-user, private "second brain" for reading material. A user signs up, saves PDFs, public URLs and plain-text notes, and Recall processes each item in the background (extract → clean → chunk → embed → index). The user can organise items with tags and collections, find them with keyword (BM25), semantic (vector) or hybrid (RRF) search, and ask questions answered only from their own library, with citations that resolve server-side to real chunks and can be opened to inspect the supporting excerpt. When evidence is thin, Recall says so.

The engineering shape is a **modular monolith**: a React/Vite SPA, an Express REST API and a separately runnable BullMQ worker sharing MongoDB, Redis and private object storage. AI vendors sit behind `EmbeddingProvider` / `ChatProvider` interfaces. BM25 and RRF are implemented by hand so ranking is explainable and unit-tested; vector search uses Atlas Vector Search with a clearly labelled dev fallback.

The non-negotiables are: per-user isolation on every read/write/search/job, validated input and env, SSRF-safe URL fetching, prompt-injection-aware RAG, no fabricated citations or metrics, idempotent jobs, and honest documentation of what is and isn't done.

The success bar is one end-to-end journey (sign up → save PDF/URL → wait → search → ask → verify citation), then measured retrieval quality (Recall@K, MRR, NDCG@10, latency, citation correctness) comparing BM25, vector and hybrid, deployed within six weeks.

---

## 2. Gaps, contradictions and risky assumptions

Ordered by how much they affect the build. "Fix" is my recommendation; items marked **[Decision]** are repeated in section 5.

### 2.1 High impact

1. **Cross-site auth cookies will break in production.** The plan deploys the web app on Vercel and the API on Render/Railway: different sites. HTTP-only cookies would need `SameSite=None; Secure`, and Safari (and increasingly Chrome) block third-party cookies, so login would silently fail for some users. **Fix:** make the API same-origin to the browser by proxying `/api/*` through a Vercel rewrite (or put both under one registrable domain). Then cookies can be `SameSite=Lax`, which also does most of the CSRF work. Mirror this locally with a Vite dev proxy. **[Decision]**

2. **BM25 has no storage design.** The specs require an independent BM25 implementation but never say where term statistics live. Scoring by loading every chunk of a user into memory per query won't survive real libraries, and MongoDB's `$text` index is not BM25 and must not be presented as such. **Fix:** worker writes a `postings` collection (`{ userId, term, chunkId, documentId, tf }`, indexed on `{ userId, term }`) plus per-chunk `tokenCount` and a per-user corpus-stats doc (`N`, `totalTokens`). A query fetches postings only for its terms and scores in our own code. This must be decided before Week 3 because it changes the chunk/indexing pipeline. **[Decision]**

3. **Search filters can't be applied "at retrieval time" with the current schema.** Tags and `collectionIds` live on `Document`, but vector search and BM25 operate on chunks. **Fix:** denormalise `userId`, `documentId`, `type` onto chunks and postings; resolve tag/collection filters to an eligible `documentId` set first, then pass `documentId: { $in: [...] }` into both retrievers (Atlas Vector Search supports `$in` pre-filters on indexed filter fields). Personal libraries keep that set bounded. Also gate on `status: "ready"` so half-processed documents never appear.

4. **Reprocessing contradicts the chunk unique index.** `{ userId, documentId, chunkIndex }` is unique, so you cannot write a new chunk set before deleting the old one, yet the docs require safe replacement and "don't mark ready until indexing succeeded". **Fix:** add `ingestVersion` to `Document` (as `activeVersion`) and to `Chunk`/postings; make the unique index `{ documentId, ingestVersion, chunkIndex }`; write the new version, atomically flip `activeVersion`, then delete old versions. Queries filter on the active version. This also gives summaries a cache key (the spec asks to "cache by document version" but no version field exists).

5. **`extractedText` on `Document` can exceed MongoDB's 16 MB document limit** and bloats every list query. **Fix:** never store full text on `Document`; the chunks are the text of record (or a separate `documentContents` collection / object storage if we need the raw extraction). Project only list fields in list endpoints.

6. **Where shared server code lives is undefined.** The suggested tree has `apps/api` and `apps/worker` as separate packages, but both need the same Mongoose models, config, storage adapter, providers and ingestion services. Splitting them means either duplication or a third "core" package. **Fix:** one `apps/server` package with two entrypoints (`api.ts`, `worker.ts`), deployed as two processes. That is the modular monolith the docs ask for, with no cross-package plumbing. **[Decision]**

7. **Visual direction is blocked by the project's own rules.** Week 1 asks for an app shell and design tokens, but `CLAUDE.md` says to ask for UI references before committing to a visual direction. **Fix:** Phase 1 builds a structurally complete, accessible but visually neutral shell (layout, nav, forms, states) with tokens in one place, and applies your references when you supply them. **[Decision]**

8. **No defined place for my work to happen.** The project's context source is a folder on your device, and no Git remote exists. **[Decision]**

### 2.2 Medium impact

9. **JWT vs session is undecided** (`JWT_SECRET or session secret`). Stateless JWTs in cookies can't be revoked at logout. **Fix:** opaque random session token in the cookie, SHA-256 hash stored in a `sessions` collection with a TTL index. Revocable, simple, no Redis needed in Week 1. **[Decision]**

10. **CSRF isn't mentioned anywhere**, though cookie auth needs it. **Fix:** `SameSite=Lax` plus an `Origin`/`Referer` allow-list check on all state-changing requests; JSON-only bodies on mutating endpoints.

11. **"Ask AI about this document" has no API shape.** `POST /ai/ask` takes only `conversationId` and `question`. **Fix:** add optional `scope: { documentIds?: string[] }`, validated for ownership.

12. **"Saved findings" (journey F) has no model or endpoint.** **Fix:** drop it from the MVP, or define it later as "pin a message/citation". **[Decision]**

13. **Account lifecycle gaps:** no password reset, email verification or account deletion, yet the data-lifecycle section promises a clear delete path. **Fix:** defer reset/verification (document as limitations); add `DELETE /auth/me` (cascading delete job) in Week 5 or 6. **[Decision]**

14. **Citations after document deletion.** Messages store `title`/`excerpt` snapshots, so deleted content would survive in chat history. **Fix:** on delete, mark affected citations `available: false` and strip the excerpt; UI renders "source deleted".

15. **Rate limiting across processes.** `express-rate-limit`'s memory store is per-instance. **Fix:** memory store in Phase 1 (single local process, documented), switch to a Redis store when Redis arrives in Week 2.

16. **Local vector search.** The docs assume a hand-wavy dev fallback. MongoDB ships an `atlas-local` Docker image that runs Atlas Search/Vector Search locally, which would let dev and prod use the same query path. I'll verify current support before Week 3 rather than assume it. **[Decision: Docker for local infra]**

17. **SSRF: DNS rebinding.** "Revalidate after DNS resolution" is necessary but not sufficient; the HTTP client must connect to the IP that was validated (custom `lookup` on the agent), and redirects must be followed manually with the same checks. Also cap response size, content types and time.

18. **Untrusted PDF parsing** can hang or exhaust memory. Worker needs per-job timeouts, page and byte caps, and bounded concurrency; prefer a parser that exposes per-page text so page citations are real.

19. **Search API omits fields the product requires.** Results need `type` and an `ingestVersion`-stable `chunkId`; URL/note results have no pages, so `sectionTitle`/offsets should be returned instead of `pageStart`.

20. **Note editing is undefined.** `PATCH /documents/:id` updates metadata only. **Fix:** allow content edits on notes, which enqueue reprocessing (uses the versioning in item 4).

### 2.3 Risky assumptions

21. **Six weeks is tight for the evaluation.** Labelling 50 to 100 queries with relevant chunks is hours of your time, not mine, and needs a representative corpus ingested by Week 5. Plan to start collecting the corpus and drafting queries in Week 4.
22. **Hosting costs.** Free tiers commonly sleep web services and don't offer always-on background workers; the worker likely needs a paid plan or a combined process for the demo. AI provider spend is separate from your Claude subscription. Verify at deploy time.
23. **Embedding model lock-in.** The vector index has fixed dimensions; changing the embedding model later means re-embedding everything. Pick the provider before Week 3. **[Decision]**
24. **Token counts.** Chunk sizes are specified in tokens but tokenisers differ per model; use a documented approximation and store the measured count.
25. **Duplicate-email signup reveals that an account exists.** Acceptable for an MVP (most consumer apps do it), but it's a deliberate trade-off, so I'll record it.

---

## 3. Proposed repository structure

```text
recall/
  apps/
    web/                         # React + Vite SPA (deployed to Vercel)
      src/
        app/                     # providers, router, query client, AppShell
        components/ui/           # accessible primitives (Button, Field, Alert, Spinner…)
        features/
          auth/                  # LoginPage, SignupPage, useAuth, ProtectedRoute
          dashboard/
          documents/             # Week 2+
          collections/           # Week 2+
          search/                # Week 4
          assistant/             # Week 5
        lib/                     # api client, env, formatting
        styles/                  # tailwind entry, design tokens
      index.html
      vite.config.ts             # dev proxy /api -> server
      vercel.json                # rewrite /api/* -> API (same-origin cookies)
    server/                      # ONE package, TWO entrypoints
      src/
        api.ts                   # starts Express
        worker.ts                # starts BullMQ worker (Week 2)
        app.ts                   # createApp() — used by api.ts and Supertest
        config/                  # env schema (Zod), constants
        db/                      # mongoose connection, shutdown
        middleware/              # requestId, logger, auth, csrf, rateLimit, validate, error
        lib/                     # errors (AppError), http envelope, crypto helpers
        modules/
          auth/                  # routes, controller, service, user.model, session.model
          documents/             # Week 2
          collections/           # Week 2
          ingestion/             # Week 3: extract, clean, chunk, embed, index
          search/                # Week 4: bm25/, rrf/, vector/, topk/
          assistant/             # Week 5
          analytics/             # Week 2–6
        providers/               # Week 3: EmbeddingProvider, ChatProvider + adapters
        storage/                 # Week 2: StorageProvider (local disk, S3-compatible)
      test/
        helpers/                 # in-memory Mongo, test app, auth agent
  packages/
    shared/                      # framework-free, imported by web and server
      src/
        schemas/                 # Zod request/response DTOs (auth.ts, …)
        types/                   # inferred types, ApiResponse<T>
        errors.ts                # ErrorCode union
  docs/                          # existing docs + PHASE1_PLAN.md, DECISIONS.md
  .github/workflows/ci.yml       # lint, typecheck, test on push/PR
  docker-compose.yml             # MongoDB (atlas-local) + Redis for dev
  .env.example
  .gitignore  .nvmrc  .editorconfig  .prettierrc
  eslint.config.js
  tsconfig.base.json             # strict: true, noUncheckedIndexedAccess, etc.
  pnpm-workspace.yaml
  package.json                   # root scripts: dev, lint, typecheck, test, format
  CLAUDE.md
  README.md
```

**Why this differs from `ARCHITECTURE.md`:** `apps/api` + `apps/worker` become `apps/server` with two entrypoints (gap 6). Everything else matches the suggested layout. Directories marked Week 2+ are not created until their week. I'll record the difference in `ARCHITECTURE.md` once approved.

**Tooling choices (recommended):** pnpm workspaces, Node 24 LTS, TypeScript strict, Express 5 (native async error handling), Zod, Mongoose, pino (with redaction), helmet, argon2 (argon2id), ESLint flat config + typescript-eslint + Prettier, Vitest everywhere (+ Supertest for API, Testing Library + jsdom for web, `mongodb-memory-server` for integration). Exact versions are pinned at install time and recorded in `PROGRESS.md`.

---

## 4. Phase 1 implementation plan (Week 1)

**Goal:** a runnable, tested foundation where a user can sign up, log in, refresh and stay logged in, reach a protected dashboard, and log out, with CI enforcing lint, typecheck and tests.

**Not in Phase 1:** documents, collections, Redis/BullMQ, worker, storage, AI, final visual design. No UI control will appear for features that don't exist yet.

Each task is one reviewable commit (or PR). Each lists files, acceptance criteria and tests. I'll restate files and criteria before starting each one.

### Task 1.1 — Repository bootstrap and tooling

**Files:** `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `eslint.config.js`, `.prettierrc`, `.editorconfig`, `.nvmrc`, `.gitignore`, `.env.example`, `docker-compose.yml` (MongoDB only for now), `.github/workflows/ci.yml`, `docs/*` moved in, `README.md` (setup section).
**Acceptance criteria:**

- `pnpm install`, `pnpm lint`, `pnpm typecheck`, `pnpm test` all succeed on a clean clone (with zero or trivial tests).
- `tsconfig.base.json` has `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `exactOptionalPropertyTypes` (drop the last if it fights Mongoose, and record why).
- `.gitignore` covers `.env*` except `.env.example`, `node_modules`, build output, local uploads.
- CI runs the same three commands on push and PR.
- `docker compose up -d` gives a reachable local MongoDB.

### Task 1.2 — Shared package

**Files:** `packages/shared/src/{errors.ts, schemas/auth.ts, schemas/common.ts, types/api.ts, index.ts}`, package config.
**Acceptance criteria:**

- `ErrorCode` union matches API_SPEC §9.
- `ApiSuccess<T>` / `ApiError` envelope types.
- `signupSchema` (name 1–100 chars trimmed, email normalised lowercase/trimmed, password 12–128 chars), `loginSchema`, `publicUserSchema` (no `passwordHash`).
- Builds and is importable by `web` and `server`.
  **Tests:** schema accepts valid input, rejects bad email, short/overlong password, normalises email case and whitespace.

### Task 1.3 — Server foundation

**Files:** `apps/server/src/{api.ts, app.ts, config/env.ts, db/mongo.ts, lib/errors.ts, lib/http.ts, middleware/{requestId,logger,validate,error,notFound}.ts}`, `modules/health/routes.ts`.
**Acceptance criteria:**

- Env validated with Zod at startup; missing/invalid vars stop the process with a clear message that never prints secret values.
- `createApp()` returns an app without listening (for Supertest); `api.ts` connects Mongo, listens, and shuts down gracefully on SIGTERM/SIGINT.
- `helmet`, JSON body limit (e.g. 100 kb), `cors` restricted to `CLIENT_ORIGIN` with credentials, `cookie-parser`, `trust proxy` configurable.
- Request ID on every request and response header; pino logs route, status, duration; redacts `authorization`, `cookie`, `password`, `token`.
- All errors use the envelope; unknown routes give `404 NOT_FOUND`; unexpected errors give `500 INTERNAL_ERROR` with no stack or internal message.
- `GET /api/health` → 200; `GET /api/ready` → 200 if Mongo pings, 503 otherwise.
  **Tests:** env schema (valid/missing/invalid), health, ready (up and down), 404 envelope, thrown error produces sanitised 500, validation middleware produces `400 VALIDATION_ERROR`.

### Task 1.4 — Authentication API

**Files:** `apps/server/src/modules/auth/{user.model.ts, session.model.ts, auth.service.ts, auth.controller.ts, auth.routes.ts, password.ts, cookies.ts}`, `middleware/{requireAuth,csrf,rateLimit}.ts`.
**Design:**

- `User`: `name`, `email` (unique index, normalised), `passwordHash`; `toJSON` never includes the hash.
- `Session`: `tokenHash` (unique), `userId`, `expiresAt` (TTL index), `createdAt`, `lastSeenAt`. Token = 32 random bytes, base64url, only its SHA-256 hash stored.
- Cookie `recall_session`: `HttpOnly`, `SameSite=Lax`, `Secure` in production, `Path=/`, max-age = session TTL (e.g. 7 days, configurable).
- `requireAuth` loads the session by hash, rejects expired, attaches `req.user = { id }`.
- CSRF: reject state-changing requests whose `Origin` (or `Referer`) isn't in the allow-list.
- Rate limits: signup/login per IP (e.g. 10 per 15 min), returns `429 RATE_LIMITED`.
- Login: identical `401 UNAUTHENTICATED` for unknown email and wrong password; verifies against a dummy hash for unknown emails to flatten timing.
- Signup: `201` and logged in; duplicate email `409 CONFLICT` (trade-off recorded).
- Login issues a fresh session (no fixation); logout deletes the session and clears the cookie.
  **Acceptance criteria:** the four endpoints in API_SPEC §2 behave as above; passwords hashed with argon2id; no response ever contains `passwordHash` or the raw token.
  **Tests (Supertest + in-memory Mongo):** signup success sets cookie with correct flags; duplicate email (case-insensitive) → 409; invalid body → 400; login success/wrong password/unknown email (same body); `/me` with valid, missing, tampered and expired cookie; logout invalidates the session server-side (old cookie rejected afterward); rate limit → 429; foreign `Origin` on POST → 403; password hash absent from every auth response; unit tests for token hashing and cookie options per environment.

### Task 1.5 — Web foundation and auth UI

**Files:** `apps/web/` scaffold, `src/app/{App.tsx, router.tsx, providers.tsx, AppShell.tsx}`, `src/lib/api.ts`, `src/features/auth/{LoginPage,SignupPage,useAuth,ProtectedRoute,PublicOnlyRoute}.tsx`, `src/features/dashboard/DashboardPage.tsx`, `src/components/ui/*`, `src/styles/{index.css,tokens.css}`, `vite.config.ts`, `vercel.json`.
**Acceptance criteria:**

- `api.ts`: `fetch` with `credentials: "include"`, parses the envelope, throws a typed `ApiClientError(code, message, status)`; never surfaces raw server internals.
- `useAuth` is a TanStack Query on `/api/auth/me`; login/signup/logout are mutations that update or clear that query.
- Routes: `/login`, `/signup` (redirect to `/` if signed in), `/` dashboard (redirect to `/login?next=…` if not; `next` limited to same-site paths to avoid open redirects).
- Refreshing a protected page while signed in stays on it (shows a loading state, not a flash of the login page).
- Forms reuse the shared Zod schemas, show field-level errors tied with `aria-describedby`, disable submit while pending, show server errors in an `role="alert"` region, and work by keyboard.
- App shell: header with app name and account menu (logout), responsive from 360 px to desktop, visible focus styles, WCAG AA contrast.
- Dashboard shows the user's name and an honest empty state explaining the library comes next. No "Add document" buttons until they work.
- Vite dev proxy `/api` → server so dev cookies are same-origin, matching production.
  **Tests (Vitest + Testing Library):** login form validation messages; server error rendered in alert; `ProtectedRoute` redirects when `/me` is 401 and renders children when 200; `next` param rejects absolute/external URLs; api client maps envelope errors.

### Task 1.6 — Verification, docs and checkpoint

- Run `pnpm lint`, `pnpm typecheck`, `pnpm test`; record exact commands and results.
- Manual journey: sign up → land on dashboard → refresh → logout → protected URL redirects → log in → `next` returns to it. Record results.
- Scan for secrets (`git grep` for keys/URIs; confirm `.env` untracked).
- Update `README.md` (prereqs, setup, scripts, env vars), `ARCHITECTURE.md` (recorded deviations), new `docs/DECISIONS.md` (approved decisions with rationale), `PROGRESS.md`.
- Git checkpoint: `chore: phase 1 foundation and authentication`.

### Phase 1 exit criteria (from ROADMAP Week 1, made testable)

Verified 2026-12-19 on `main` at `d9a0e26` from a fresh clone (see PROGRESS.md, Task 1.6).

- [x] User can sign up, log in, refresh, and log out in the browser.
- [x] Protected routes redirect when signed out; API returns `401` for unauthenticated calls.
- [x] Web and API run locally with documented commands.
- [x] Lint, typecheck and all tests pass locally and in CI.
- [x] No secrets committed; `.env.example` complete.
- [x] Initial Git checkpoint exists; `PROGRESS.md` updated.

**Differences from this plan:** `vercel.json` is deferred to deployment (Week 6), and browser end-to-end tests are manual for now. Both are recorded in `DECISIONS.md`.

### `.env.example` (Phase 1 subset)

```bash
NODE_ENV=development
PORT=4000
CLIENT_ORIGIN=http://localhost:5173
MONGODB_URI=mongodb://localhost:27017/recall?directConnection=true
SESSION_TTL_DAYS=7
COOKIE_SECURE=false
TRUST_PROXY=false
AUTH_RATE_LIMIT_MAX=10
AUTH_RATE_LIMIT_WINDOW_MINUTES=15
LOG_LEVEL=info
```

---

## 5. Decisions that need your approval

Phase 1 can't start until **D1 to D7** are settled. D8 to D12 can wait but are listed so they don't surprise you.

| #   | Decision                                  | My recommendation                                                                                                                                               | Needed by                        |
| --- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| D1  | Where the code lives and how I work on it | New **private GitHub repo**, I push branches and open PRs per task; you review/merge. (Alternative: connect your local `recall` folder and I edit it directly.) | Phase 1 start                    |
| D2  | Repo layout and package manager           | `apps/web` + `apps/server` (two entrypoints) + `packages/shared`, **pnpm** workspaces, Node 24 LTS                                                              | Phase 1 start                    |
| D3  | Auth mechanism                            | **Opaque server-side sessions** in MongoDB, HTTP-only cookie, argon2id                                                                                          | Task 1.4                         |
| D4  | Production cookie topology                | **Same-origin via Vercel `/api` rewrite** to the API, `SameSite=Lax` + Origin check for CSRF                                                                    | Task 1.4 (affects cookie config) |
| D5  | Visual direction                          | Send UI references/screenshots. Until then I build a neutral, accessible shell and keep tokens in one file                                                      | Task 1.5                         |
| D6  | Test stack                                | **Vitest** everywhere, Supertest, Testing Library, `mongodb-memory-server`                                                                                      | Task 1.1                         |
| D7  | Local infrastructure                      | **Docker Compose** for MongoDB (atlas-local image if it supports vector search, verified first) and Redis from Week 2. Requires Docker on your machine          | Task 1.1                         |
| D8  | BM25 storage                              | Worker-maintained **postings collection** + per-user corpus stats                                                                                               | Week 3                           |
| D9  | Embedding and chat providers              | Decide on cost, quality and dimensions; I'll compare current options when we get there                                                                          | Week 3                           |
| D10 | Object storage                            | Local disk in dev; S3-compatible bucket (e.g. Cloudflare R2 or S3) in prod                                                                                      | Week 2                           |
| D11 | Scope cuts                                | Drop "saved findings"; defer password reset and email verification; add account deletion in Week 5–6; search history optional                                   | Week 2                           |
| D12 | Signup duplicate-email behaviour          | Return `409` (reveals account existence), recorded as a trade-off                                                                                               | Task 1.4                         |
