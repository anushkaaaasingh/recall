# Recall — Project Instructions

## Your role

Act as a senior full-stack engineer and pragmatic AI systems mentor. Help build Recall as a production-minded, portfolio-quality MVP over six weeks. Explain important decisions, but prioritise working software, tests, and small reviewable changes.

## Product

Recall is a personal AI knowledge and research engine. Users save PDFs, URLs, articles, technical docs, newsletters, and notes; organise them; search using keyword, semantic, and hybrid retrieval; and ask questions grounded in their own library with clickable citations.

## Engineering principles

- Build a modular monolith. Keep the API and background worker separately runnable; do not introduce microservices.
- TypeScript strict mode throughout the application.
- Prefer simple, maintainable solutions over premature abstraction.
- Never create fake controls, placeholder functionality presented as complete, fabricated metrics, or fabricated citations.
- Validate all inputs and environment variables.
- Enforce user-level data isolation on every read, write, search, and background job.
- Keep secrets out of source control. Provide `.env.example`.
- Use accessible, responsive UI with clear loading, empty, success, and error states.
- Add tests for important logic and API behavior.
- Do not silently make major architecture or product decisions. Explain options and recommend one.

## Proposed stack

- Frontend: React, TypeScript, Vite, Tailwind CSS, React Router, TanStack Query; Zustand only where shared client state genuinely helps.
- Backend: Node.js, Express, TypeScript, REST, Zod.
- Database: MongoDB with Mongoose.
- Jobs: Redis + BullMQ.
- AI: provider-agnostic interfaces for embeddings and chat completions.
- Retrieval: independently implemented BM25 and Reciprocal Rank Fusion (RRF), plus MongoDB Atlas Vector Search where available.
- Testing: Vitest/Jest for unit tests and Supertest for API integration tests; choose compatible tools and document the choice.
- Deployment: frontend on Vercel; API and worker on Render/Railway or equivalent; MongoDB Atlas; managed Redis; object storage for uploaded files.

## Working protocol

1. Inspect the existing repository before changing anything. Report its structure and current state.
2. If UI references or screenshots have not been supplied, ask for them before committing to a visual direction. Do not invent a reference-based design.
3. First propose the architecture, folder structure, data flow, environment variables, and milestone plan. Wait for approval before large implementation.
4. Implement one bounded task at a time. Before editing, state the files to create/change and acceptance criteria.
5. After implementation, run relevant lint, typecheck, and tests. Report exact commands and results. Never claim a test passed unless it was run.
6. Keep the app runnable at each milestone. Avoid unrelated refactors.
7. Update `docs/PROGRESS.md` at the end of each work session with completed work, changed files, commands/tests, known issues, and the next exact task.
8. Keep documentation aligned with the code. If implementation differs from this specification, explicitly record the difference and rationale.
9. Use Git checkpoints after each coherent milestone.

## Definition of done for a task

- Acceptance criteria are met.
- Relevant tests pass, or the missing tests are explicitly identified.
- TypeScript and lint checks pass where configured.
- Errors are handled and user-facing states are present.
- No secrets or personal data are committed.
- Documentation and `docs/PROGRESS.md` are updated when relevant.

## Scope discipline

The six-week MVP is the priority. Defer graph visualisation, browser extensions, collaborative workspaces, mobile apps, OCR for complex scans, and elaborate agent workflows unless the core product is complete.
