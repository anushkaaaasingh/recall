# Recall — Progress Log

Use this file as the handoff between work sessions. Update it after every meaningful session.

## Current status

- **Current phase:** Phase 1 (Week 1). Task 1.1 complete locally; awaiting GitHub access to push
- **Last updated:** 2026-12-19
- **Local run status:** Tooling verified (format, lint, typecheck, test pass); no runnable app yet
- **Deployment status:** Not deployed

## Completed

- [x] Repository initialised (local Git; not yet pushed)
- [x] Architecture approved (D1–D7, see `docs/DECISIONS.md`)
- [ ] Design system approved
- [ ] Authentication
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

- Push Task 1.1 as the first PR once GitHub is connected.
- Then Task 1.2, shared package schemas: `signupSchema`, `loginSchema`, `publicUserSchema`, API envelope types, with tests for valid input, bad email, password length bounds, and email normalisation.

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
