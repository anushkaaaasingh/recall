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
