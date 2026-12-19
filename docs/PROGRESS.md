# Recall — Progress Log

Use this file as the handoff between work sessions. Update it after every meaningful session.

## Current status

- **Current phase:** Phase 1 (Week 1). Tasks 1.1–1.3 merged; Task 1.4 (auth API) in PR #4
- **Last updated:** 2026-12-19
- **Local run status:** API runs locally; signup → me → logout → login verified with curl against Docker MongoDB
- **Deployment status:** Not deployed

## Completed

- [x] Repository initialised (github.com/anushkaaaasingh/recall, private)
- [x] Architecture approved (D1–D7, see `docs/DECISIONS.md`)
- [ ] Design system approved
- [ ] Authentication (API done in Task 1.4; UI in Task 1.5)
- [ ] Document and collection CRUD
- [ ] PDF/URL/note ingestion
- [ ] Background worker
- [ ] Extraction and chunking
- [ ] Embeddings and vector retrieval
- [ ] BM25
- [ ] RRF hybrid search
- [ ] RAG assistant and citations
- [ ] Evaluation
- [ ] Tests and deployment

## Session log

### 2026-12-19 — Task 1.4: authentication API

**Goal:**

- Signup, login, logout and current-user endpoints with secure sessions, CSRF protection and rate limits.

**Implemented:**

- `User` model (unique normalised email, `passwordHash` excluded by default) and `toPublicUser` allow-list.
- `Session` model (`tokenHash` unique, `userId` index, TTL index on `expiresAt`).
- argon2id hashing with rehash-on-login and dummy verification for unknown emails.
- Session service: random 32-byte token, SHA-256 at rest, expiry check on lookup, safe handling of malformed or non-string cookies.
- `POST /api/auth/signup` (201), `POST /api/auth/login`, `POST /api/auth/logout` (idempotent), `GET /api/auth/me`.
- `requireAuth` middleware (`req.auth`), `originCheck` CSRF middleware on all `/api` mutations, per-IP auth rate limiter (429 `RATE_LIMITED`).
- Env: `SESSION_TTL_DAYS`, `COOKIE_SECURE` (must be true in production), `AUTH_RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_WINDOW_MINUTES`.
- API startup waits for User/Session indexes before listening.

**Files changed:**

- `apps/server/src/modules/auth/{auth.routes,cookies,password,session.model,session.service,user.model}.ts`
- `apps/server/src/middleware/{originCheck,rateLimit,requireAuth}.ts`, `src/types/express.d.ts`
- `apps/server/src/{app.ts, api.ts, config/env.ts}`, `apps/server/package.json` (argon2 0.45.3, express-rate-limit 8.7.6)
- `apps/server/test/{auth.test.ts, env.test.ts, helpers/app.ts}`
- Root: `eslint.config.js`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `README.md`, `docs/DECISIONS.md`, `docs/PROGRESS.md`

**Commands run:**

```bash
pnpm format:check   # clean
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                    # shared 27, web 1, server 59: all passed
pnpm build          # success
# Manual against Docker MongoDB (built API on :4100):
#   signup 201 -> me 200 -> logout 200 -> me 401 -> login (upper-case email) 200
#   POST with Origin https://evil.test -> 403 FORBIDDEN
#   stored hash: $argon2id$v=19$m=19456,t=2,p=1$…; session indexes: tokenHash, userId, expiresAt
#   API log contains no "password"/"argon" strings
```

**Tests / checks:**

- 28 new auth tests: signup (public fields only, argon2id at rest, cookie flags incl. Secure toggle, token hashed at rest, case-insensitive duplicate 409, validation 400, extra fields rejected); login (normalised email, identical 401s, no cookie on failure, session rotation); me (valid, missing, malformed, unknown, injected-object cookie, expired, orphaned session); logout (session deleted, cookie cleared, old cookie rejected, idempotent); CSRF (foreign Origin, foreign Referer, neither, same-origin Referer, safe methods); rate limit 429 with Retry-After; index checks. Plus env tests for the new variables.

**Known issues:**

- Rate limiting is per IP and in-memory (single process). Redis store comes in Week 2; per-account lockout is a possible follow-up.
- No password reset or email verification (deferred, D11).

**Next exact task:**

- Task 1.5, web foundation and auth UI: Vite/React/Tailwind/Router/TanStack Query scaffold, API client, login/signup pages, protected routes, app shell, honest empty dashboard, Vite `/api` proxy and `vercel.json` rewrite. Needs UI references for visual direction (D5); a neutral shell is built if none are supplied.

### 2026-12-19 — Task 1.3: server foundation

**Goal:**

- A runnable, tested Express API skeleton: validated config, security middleware, logging, error envelope, MongoDB, health/readiness.

**Implemented:**

- `loadEnv()`: Zod-validated env (NODE_ENV, PORT, CLIENT_ORIGIN list, MONGODB_URI, LOG_LEVEL, TRUST_PROXY). It fails fast, naming the variable but never printing its value, and requires https origins in production.
- `createApp()` factory: helmet, exact-origin CORS with credentials, 100 kb JSON limit, cookie-parser, `trust proxy`, no `x-powered-by`.
- pino logger with redaction; pino-http request logs (id, method, path, status, duration; no bodies or query strings); `X-Request-Id` on every response.
- `AppError`, `sendSuccess`/`sendError`, `parseInput()`; error handler maps AppError, malformed JSON (400), oversized body (413) and unknown errors (generic 500, logged with request id); 404 handler.
- MongoDB connect/disconnect, `isMongoReady()` ping with timeout, `sanitizeFilter` and `strictQuery` on.
- `GET /api/health` (liveness) and `GET /api/ready` (MongoDB ping, 503 when down).
- `api.ts` entrypoint with graceful SIGTERM/SIGINT shutdown (10 s cap) and unhandled-rejection handling.
- Scripts: `pnpm dev:server` (tsx watch + pino-pretty, loads root `.env`), `pnpm build` (tsup), `start`. CI now also runs `pnpm build`.

**Files changed:**

- `apps/server/src/{api.ts, app.ts}`, `src/config/env.ts`, `src/db/mongo.ts`, `src/lib/{errors,http,logger}.ts`, `src/middleware/{errorHandler,requestLogger}.ts`, `src/modules/health/health.routes.ts`
- `apps/server/test/{app,env,logger,mongo}.test.ts`, `test/helpers/{app,mongo}.ts` (removed `test/workspace.test.ts` smoke test)
- `apps/server/{package.json, tsconfig.json, tsup.config.ts, vitest.config.ts}`
- Root: `package.json`, `pnpm-workspace.yaml` (`onlyBuiltDependencies`), `pnpm-lock.yaml`, `eslint.config.js` (test-file override), `.env.example`, `.github/workflows/ci.yml`, `README.md`, `docs/DECISIONS.md`, `docs/PROGRESS.md`

**Commands run:**

```bash
pnpm format:check   # All matched files use Prettier code style!
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                    # shared 27, web 1, server 31: all passed
pnpm build          # ESM build success
# Manual: built API against Docker MongoDB on :4100
curl /api/health    # 200 {"success":true,"data":{"status":"ok"}} + X-Request-Id
curl /api/ready     # 200 {"success":true,"data":{"status":"ready"}}
curl /api/nope      # 404 NOT_FOUND envelope
kill -TERM          # "Shutting down" -> "MongoDB disconnected" -> "Shutdown complete"
MONGODB_URI=postgres://u:hunter2@x node dist/api.js
                    # exit 1; names CLIENT_ORIGIN and MONGODB_URI; value not printed
pnpm dev:server     # starts, /api/ready 200, pretty logs
```

**Tests / checks:**

- 59 tests in total, all passing. Server coverage: env validation (defaults, missing, malformed origins, prod https, secrets not echoed), health/ready (200/503, no detail leak), request IDs, security headers, CORS allow/deny, 404/400/413/500 envelopes, AppError pass-through, `parseInput` field errors, log redaction, Mongo readiness lifecycle, operator-injection rejection.
- Bug found by tests and fixed: a malformed `CLIENT_ORIGIN` crashed validation (`new URL` threw) instead of reporting an error.

**Known issues:**

- `mongodb-memory-server` can't download `mongod` in the Claude dev container (host blocked), so tests there use `MONGOMS_SYSTEM_BINARY` with the binary copied from the Atlas Local image. CI and normal machines download it automatically.
- Rate limiting and auth arrive in Task 1.4.

**Next exact task:**

- Task 1.4, authentication API: User and Session models, argon2id, signup/login/logout/me, `requireAuth`, Origin-check CSRF, auth rate limits. Acceptance and tests as in `docs/PHASE1_PLAN.md` §4.

### 2026-12-19 — Task 1.2: shared auth schemas and API types

**Goal:**

- Shared, tested validation for auth and the API envelope, used by both server and web.

**Implemented:**

- `signupSchema` (name trimmed 1–100; email trimmed, lower-cased, max 254; password 12–128, never trimmed; unknown keys rejected).
- `loginSchema` (no min-length policy check so policy changes don't lock users out; max 128 bounds hashing cost).
- `publicUserSchema` (strict: `id`, `name`, `email`, `createdAt`; any extra field such as `passwordHash` fails).
- `objectIdSchema`, `emailSchema`; `ApiSuccess`/`ApiFailure`/`ApiResponse` types and `apiFailureSchema`; `toFieldErrors` helper.
- Dependency: `zod@4.6.7` in `packages/shared`.

**Files changed:**

- `packages/shared/src/{index.ts, validation.ts, validation.test.ts}`
- `packages/shared/src/schemas/{auth.ts, auth.test.ts, common.ts, common.test.ts}`
- `packages/shared/src/types/{api.ts, api.test.ts}`
- `packages/shared/package.json`, `pnpm-lock.yaml`, `docs/PROGRESS.md`

**Commands run:**

```bash
pnpm format:check   # All matched files use Prettier code style!
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
pnpm test           # shared 27 passed (5 files), web 1 passed, server 1 passed
```

**Tests / checks:**

- 29 tests in total, all passing. PR #1 CI: `check` succeeded.

**Known issues:**

- None open (PR #2 was retargeted to `main` and merged).

**Next exact task:**

- Task 1.3, server foundation: Zod env config, `createApp()`, helmet/CORS/cookie-parser/body limits, request IDs and pino logging with redaction, error envelope and 404 handler, `/api/health` and `/api/ready`. Acceptance and tests as in `docs/PHASE1_PLAN.md` §4.

### 2026-12-19 — Task 1.1: repository bootstrap and tooling

**Goal:**

- Workspace, strict TypeScript, lint/format, CI, env template, local MongoDB.

**Implemented:**

- pnpm workspace with `apps/web`, `apps/server`, `packages/shared` (skeletons only).
- `tsconfig.base.json` (strict, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`).
- ESLint flat config with type-aware `strictTypeChecked`, React Hooks rules for web, Prettier.
- `packages/shared`: `ErrorCode` list from API_SPEC §9 and `isErrorCode` guard, with tests.
- Smoke tests in web and server proving the shared package resolves (to be replaced in Tasks 1.3/1.5).
- `.gitignore`, `.env.example`, `.nvmrc`, `.editorconfig`, `docker-compose.yml` (MongoDB Atlas Local), GitHub Actions CI.
- `docs/DECISIONS.md`; README setup section; deviation note in `ARCHITECTURE.md`.

**Files changed:**

- `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `tsconfig.base.json`, `eslint.config.js`, `.prettierrc`, `.prettierignore`, `.editorconfig`, `.nvmrc`, `.gitignore`, `.env.example`, `docker-compose.yml`, `.github/workflows/ci.yml`
- `packages/shared/{package.json,tsconfig.json,src/index.ts,src/errors.ts,src/errors.test.ts}`
- `apps/server/{package.json,tsconfig.json,test/workspace.test.ts}`, `apps/web/{package.json,tsconfig.json,src/workspace.test.ts}`
- `README.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/PROGRESS.md`; all docs reformatted by Prettier (whitespace only)

**Commands run:**

```bash
pnpm install          # ok (pnpm 10.34.10, Node 22.23.5 in the dev container)
pnpm format:check     # All matched files use Prettier code style!
pnpm lint             # 0 problems; also confirmed it fails on a deliberate `any`
pnpm typecheck        # 3 packages: Done
pnpm test             # shared 2 passed, web 1 passed, server 1 passed
docker compose up -d  # mongodb healthy
# Ad-hoc check: created a vectorSearch index on atlas-local and ran $vectorSearch: returned scored results
```

**Tests / checks:**

- 4 tests, all passing. CI workflow not yet executed (repo not on GitHub yet).

**Known issues:**

- GitHub account not linked, so the private repo and first PR are not created yet. Code exists only in the dev container and can be lost after 30 days.
- TypeScript pinned to 6.0.3 because typescript-eslint does not support 7.x yet.

**Next exact task:**

- Task 1.2, shared package schemas: `signupSchema`, `loginSchema`, `publicUserSchema`, API envelope types, with tests for valid input, bad email, password length bounds, and email normalisation.

### 2026-12-19 — Specification review and Phase 1 plan

**Goal:**

- Read all specs, identify gaps, propose repo structure and an exact Phase 1 plan. No coding.

**Implemented:**

- No application code. Planning document only.

**Files changed:**

- Added `docs/PHASE1_PLAN.md` (understanding, 25 gaps/risks, repo structure, Phase 1 tasks 1.1–1.6, decisions D1–D12).
- Updated `docs/PROGRESS.md` (this entry).

**Commands run:**

```bash
# Read-only inspection of the documentation set. No build, lint or test commands exist yet.
```

**Tests / checks:**

- None: there is no code to test yet.

**Known issues:**

- No repository or Git remote exists yet; only docs are present in the project folder.
- Highest-impact spec gaps: cross-site cookies in production, missing BM25 storage design, chunk filters vs schema, reprocessing vs unique chunk index, `extractedText` size limit. See `PHASE1_PLAN.md` §2.

**Next exact task:**

- After D1–D7 are approved: Task 1.1, repository bootstrap and tooling. Acceptance: `pnpm install`, `pnpm lint`, `pnpm typecheck`, `pnpm test` pass on a clean clone; CI runs the same; `.env.example` present; local MongoDB starts via Docker Compose.

## Handoff instructions

At the end of each Claude session, update this file with:

- What is genuinely complete.
- Exact files changed.
- Commands actually run and their results.
- Current bugs and blockers.
- The next small task with acceptance criteria.

Do not mark a feature complete merely because code was generated. It must be integrated and tested.
