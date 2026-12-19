# Recall — Six-Week Build Roadmap

**Goal:** Ship a coherent, deployed MVP with a demonstrable end-to-end knowledge workflow and measured retrieval quality.

## Week 1 — Foundation and product shell

### Build

- Inspect repository and settle architecture.
- Set up TypeScript frontend and backend.
- Establish lint, formatting, environment validation, and shared types/schemas where useful.
- Build app shell, navigation, responsive layout, and design tokens.
- Implement signup, login, logout, current-user endpoint, and protected routes.
- Connect MongoDB and establish error handling.

### Exit criteria

- User can sign up, log in, refresh, and log out.
- Protected pages work.
- Frontend and API run locally.
- No secrets committed.
- Initial Git checkpoint exists.

## Week 2 — Library and ingestion entry points

### Build

- Document and collection schemas.
- PDF upload with validation and private storage.
- URL save and note creation.
- Document list, filters, metadata editing, detail page.
- Processing status UI.
- Add BullMQ/Redis and worker skeleton.

### Exit criteria

- User can add a PDF, URL, or note.
- Items are isolated by user.
- Jobs are queued and status is visible.
- Unsupported/oversized files fail clearly.

## Week 3 — Processing and indexing

### Build

- PDF text extraction with page metadata where available.
- SSRF-safe URL extraction.
- Text cleaning and configurable overlapping chunking.
- Embedding provider adapter.
- Batch embedding and retry handling.
- Persist chunks and index metadata.
- Idempotent reprocessing.

### Exit criteria

- A supported document reaches `ready`.
- Failed processing reports a safe error.
- Chunks preserve source metadata.
- Reprocessing does not create duplicate chunks.

## Week 4 — Search and ranking

### Build

- Independent BM25 implementation and tests.
- Vector retrieval.
- RRF hybrid ranking.
- Search endpoint and UI.
- Metadata filters and source snippets.
- Search latency instrumentation.

### Exit criteria

- Keyword, semantic, and hybrid modes work.
- Results are restricted to the authenticated user's library.
- Ranking logic has unit tests.
- Search results navigate to the correct source.

## Week 5 — RAG assistant and citations

### Build

- Conversation/message persistence.
- Retrieval orchestration and context budgeting.
- Chat provider adapter.
- Grounded answer prompt and injection handling.
- Citation resolution and source excerpts.
- Insufficient-evidence behaviour.
- Ask about one document and across the library.

### Exit criteria

- User can ask questions about indexed material.
- Citations resolve to real documents/chunks.
- Unsupported answers are not presented as certain.
- Conversation ownership is enforced.

## Week 6 — Evaluation, polish, and launch

### Build

- Unit and API integration tests for critical flows.
- Evaluation set and BM25/vector/hybrid comparison.
- Measure Recall@K, MRR, NDCG@10, latency, and citation correctness.
- Fix highest-impact UX and reliability issues.
- Deploy frontend, API, worker, database, Redis, and storage.
- Write README, architecture notes, setup instructions, and demo script.
- Recruit 10–20 early users if feasible.

### Exit criteria

- A new user can complete the end-to-end journey.
- Deployment and worker are operational.
- Benchmarks report actual measured values.
- Known limitations are documented.
- Public demo and repository are present.

## Weekly working rhythm

For each feature:

1. Write acceptance criteria.
2. Implement the smallest vertical slice.
3. Run tests and typecheck.
4. Manually test the user journey.
5. Commit a coherent checkpoint.
6. Update `PROGRESS.md`.

## Priority rule

If time runs short, preserve this sequence:

1. Auth and user isolation.
2. PDF/note ingestion and processing.
3. Search with at least one reliable retrieval path.
4. Grounded answers with verifiable citations.
5. Tests and deployment.

Defer analytics polish, graph features, and nonessential UI until the core journey works.
