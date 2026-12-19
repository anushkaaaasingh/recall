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
