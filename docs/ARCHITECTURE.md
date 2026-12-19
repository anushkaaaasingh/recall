# Recall — Architecture

**Architecture style:** Modular monolith with a separately runnable background worker.

## 1. High-level components

```text
Browser (React + TypeScript)
        |
        | HTTPS / REST
        v
Express API (Node.js + TypeScript)
  |        |           |
  |        |           +---- AI provider interfaces
  |        |
  |        +---------------- MongoDB
  |
  +---- Redis / BullMQ queue
                 |
                 v
          Background worker
          |      |       |
          |      |       +---- Embedding provider
          |      +------------ PDF / URL extraction
          +------------------- MongoDB + vector index

Uploaded files -> private object storage (or local dev storage)
```

The API handles authentication, validation, CRUD, search orchestration, and chat requests. Long-running ingestion is delegated to the worker.

## 2. Suggested repository structure

```text
recall/
  apps/
    web/
      src/
        app/
        components/
        features/
          auth/
          dashboard/
          documents/
          collections/
          search/
          assistant/
        hooks/
        lib/
        routes/
        styles/
    api/
      src/
        config/
        middleware/
        modules/
          auth/
          documents/
          collections/
          search/
          assistant/
          analytics/
        services/
        utils/
    worker/
      src/
        jobs/
        processors/
        services/
  packages/
    shared/
      src/
        schemas/
        types/
  docs/
    PRODUCT_SPEC.md
    ARCHITECTURE.md
    DATABASE.md
    API_SPEC.md
    AI_SEARCH.md
    ROADMAP.md
    PROGRESS.md
  .env.example
  .gitignore
  package.json
  README.md
```

> **Implemented deviation (2026-12-19, D2):** `apps/api` and `apps/worker` are combined into a single `apps/server` package with two entrypoints (`src/api.ts`, `src/worker.ts`). See `docs/DECISIONS.md`.

This is a proposed layout, not a requirement to create every directory immediately. Keep workspace tooling simple. If a monorepo adds friction, begin with `client/`, `server/`, and `worker/` and document the choice.

## 3. Backend module boundaries

- `auth`: signup, login, logout, current-user endpoint, password hashing, cookie handling.
- `documents`: upload, URL save, note creation, metadata, list, detail, update, delete.
- `collections`: collection CRUD and document membership.
- `ingestion`: extraction, cleaning, chunking, embedding and indexing services.
- `search`: BM25, vector retrieval, RRF, filtering, snippets.
- `assistant`: retrieval orchestration, prompt construction, model call, citation mapping, conversation history.
- `analytics`: small aggregate queries for dashboard metrics.

Modules may call shared services through explicit interfaces. Avoid circular imports and giant controllers.

## 4. Ingestion flow

1. API validates request and creates a `Document` record with `queued` status.
2. File bytes are stored in private object storage; URL and note metadata are saved as appropriate.
3. API enqueues a BullMQ job containing document ID and user ID (not large file bytes).
4. Worker loads the document and verifies ownership/state.
5. Worker extracts text:
   - PDF: preserve page boundaries if the parser supports it.
   - URL: fetch safely, extract readable article/document text, record canonical URL and title.
   - Note: use submitted text.
6. Worker cleans text without destroying meaningful structure.
7. Worker chunks text with configurable size and overlap.
8. Worker creates embeddings in batches with retry/backoff and provider rate-limit handling.
9. Worker persists chunks and embedding metadata, and makes them searchable.
10. Worker marks the document `ready`; on terminal failure, marks `failed` and stores a safe error code/message.

### Reliability requirements

- Jobs should be idempotent. Re-running a job must not create duplicate chunks.
- Track processing stage and timestamps.
- Retry transient network/provider failures, not permanent invalid-input failures.
- Use bounded concurrency.
- Avoid storing huge payloads in Redis.
- If a document is reprocessed, replace or version its old derived chunks safely.
- Do not mark a document ready until the required indexing steps have succeeded.

## 5. Search flow

1. Authenticate user.
2. Validate query and filters.
3. Run BM25 against eligible chunks belonging to that user.
4. Generate query embedding and run vector retrieval, if enabled.
5. Apply user/document/tag/collection filters at retrieval time, not only after ranking.
6. Fuse rankings with RRF.
7. Return top results with snippets and source metadata.
8. Record search history if enabled.

If Atlas Vector Search is unavailable in local development, provide a clearly documented development fallback. Do not pretend a linear in-memory scan is production vector search.

## 6. RAG flow

1. Validate the question and conversation ownership.
2. Retrieve top relevant chunks from the user's library.
3. Deduplicate overlapping or near-identical chunks where practical.
4. Build a context within a token budget.
5. Include source identifiers and page/section metadata with every chunk.
6. Call the chat model through a provider interface.
7. Validate/resolve returned citation IDs against the actual retrieved context.
8. Persist user and assistant messages with citations.
9. Return answer, citations, and any insufficient-evidence indication.

The model must not be allowed to invent citation IDs. Prefer structured citation markers or a constrained output schema, then resolve them server-side.

## 7. Provider abstraction

Define interfaces so the application does not depend on one vendor's SDK throughout the codebase.

Example conceptual interfaces:

```ts
interface EmbeddingProvider {
  embedDocuments(texts: string[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
}

interface ChatProvider {
  generateAnswer(input: {
    system: string;
    question: string;
    context: RetrievedChunk[];
  }): Promise<GeneratedAnswer>;
}
```

Keep provider-specific request/response mapping inside adapter modules. Validate embedding dimensions and ensure the configured vector index uses the same model/dimension.

## 8. Configuration

Use environment variables validated at startup. Expected categories:

- Runtime: `NODE_ENV`, `PORT`, `CLIENT_ORIGIN`.
- Database: `MONGODB_URI`.
- Auth: `SESSION_TTL_DAYS`, `COOKIE_SECURE`, `AUTH_RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_WINDOW_MINUTES`. Sessions are opaque random tokens stored hashed in MongoDB (D3), so no signing secret is needed.
- Queue: `REDIS_URL`.
- Storage: provider credentials/bucket or local storage directory.
- AI: provider name, API key, embedding model, chat model.
- Limits: maximum upload size, chunk size, overlap, retrieval top-K, rate limits.

Never commit real values. `.env.example` contains placeholders only.

## 9. Observability

Log:

- Request ID, route, status, and duration.
- Job ID, document ID, stage, retry count, duration.
- Provider latency and safe error category.
- Search latency and retrieval mode.

Do not log passwords, tokens, API keys, raw private documents, or full prompts containing private content.

## 10. Deployment

Deploy the web app, API, and worker as separate processes/services. Use managed MongoDB, Redis, and private object storage. Configure CORS and cookies for the deployed domains. Add health/readiness endpoints and verify that worker jobs can access the same database, Redis, and storage configuration.
