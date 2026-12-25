# Recall — API Specification

Base path: `/api`. All authenticated endpoints require a valid session unless stated otherwise.

## 1. Response conventions

Success:

```json
{
  "success": true,
  "data": {}
}
```

Error:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "The request could not be validated."
  }
}
```

Use appropriate HTTP status codes. Do not expose stack traces or internal provider errors to clients.

## 2. Authentication

| Method | Path           | Purpose        |
| ------ | -------------- | -------------- |
| POST   | `/auth/signup` | Create account |
| POST   | `/auth/login`  | Authenticate   |
| POST   | `/auth/logout` | Clear session  |
| GET    | `/auth/me`     | Current user   |

Validate email and password. Hash passwords. Set secure HTTP-only cookies and configure CORS/credentials correctly.

## 3. Documents

| Method | Path                       | Purpose                                   |
| ------ | -------------------------- | ----------------------------------------- |
| POST   | `/documents/upload`        | Upload PDF                                |
| POST   | `/documents/url`           | Save URL for ingestion                    |
| POST   | `/documents/notes`         | Create note                               |
| GET    | `/documents`               | List with pagination and filters          |
| GET    | `/documents/:id`           | Get document details                      |
| PATCH  | `/documents/:id`           | Update metadata                           |
| DELETE | `/documents/:id`           | Delete document and derived data          |
| POST   | `/documents/:id/reprocess` | Retry processing a failed item (Task 3.5) |

Suggested list query parameters:

- `page`, `limit`
- `type`
- `status`
- `tag`
- `collectionId`
- `sortBy`, `sortOrder`
- `q` for title/metadata search

Upload endpoint must enforce file size and type limits. URL endpoint must use SSRF-safe fetching in the worker.

### 3.1 Create endpoints (implemented, Task 2.4)

All three require a session and an allowed `Origin`. Each creates a document with `status: "queued"`, enqueues one ingestion job, and returns `201 { document }` (`DocumentDetail`). If the job queue can't be reached within 5 seconds, the document is still saved but returned with `status: "failed"` and `processingError.code: "QUEUE_UNAVAILABLE"`, so it is never left silently stuck.

**`POST /documents/notes`** (JSON): `{ title, text, tags?, collectionIds? }`. `text` ≤ 100,000 characters.

**`POST /documents/url`** (JSON): `{ url, title?, tags?, collectionIds? }`. Only `http(s)`, no embedded credentials, ≤ 2048 characters; the `#fragment` is dropped. The URL is saved, not fetched. Without a title, the URL is used until extraction finds the page title. Saving a URL the user already has returns `409 CONFLICT` with `error.details.existingDocumentId` (D14). Other users can save the same URL.

**`POST /documents/upload`** (`multipart/form-data`):

| Part            | Required | Notes                                                   |
| --------------- | -------- | ------------------------------------------------------- |
| `file`          | yes      | Exactly one file. Name must end in `.pdf`               |
| `title`         | no       | Defaults to the file name without `.pdf`                |
| `tags`          | no       | Repeat the field once per tag (≤ 20)                    |
| `collectionIds` | no       | Repeat once per collection; all must belong to the user |

The file is streamed to private storage as it arrives (D13). The browser's MIME type is ignored: the first bytes must be `%PDF-`.

| Failure                                                                                    | Response                    |
| ------------------------------------------------------------------------------------------ | --------------------------- |
| Larger than `MAX_UPLOAD_MB` (checked while streaming, and up front from `Content-Length`)  | `413 FILE_TOO_LARGE`        |
| Not named `.pdf`, empty, or not starting with `%PDF-`                                      | `415 UNSUPPORTED_FILE_TYPE` |
| No file, two files, unknown or repeated fields, invalid tags or collections, not multipart | `400 VALIDATION_ERROR`      |

On any failure nothing is kept: a partly stored file is deleted.

**Collection ids** on all three endpoints must belong to the caller. Another user's id is reported exactly like a missing one: `400 VALIDATION_ERROR` on `collectionIds`.

Error bodies may include `details` (string map) for machine-readable extras.

### 3.2 Read, update, delete (implemented, Task 2.5)

For every `:id` route, a malformed id, a missing id and another user's id all return the same `404 NOT_FOUND`.

**`GET /documents`**: query `page` (≥ 1, default 1), `limit` (1–50, default 20), `type`, `status`, `tag` (normalised like stored tags), `collectionId`, `sortBy` (`createdAt` | `updatedAt` | `title`, default `createdAt`), `sortOrder` (`asc` | `desc`, default `desc`), `q` (case-insensitive substring of title or description; characters are literal). Unknown or repeated parameters return `400`. Returns `{ items: DocumentSummary[], page, limit, total }`. Note text is never included in lists. Title sorting ignores case.

**`GET /documents/:id`** → `{ document: DocumentDetail }` (includes `noteText` for notes).

**`PATCH /documents/:id`** (JSON, at least one of): `title`, `description` (`null` clears it), `tags` (replaces), `collectionIds` (replaces; all must be the caller's), `noteText` (notes only, else `400`). Changed note text starts a new processing version: `status` returns to `queued`, old processing stage and error are cleared, and a new job is queued. Unchanged text does nothing. → `{ document }`.

### 3.3 Processing (implemented, Task 3.5)

`DocumentSummary` now also carries `chunkCount` and, for links, `canonicalUrl` once an item is ready. While `status` is `processing`, `processingStage` is one of `extracting`, `chunking`, `embedding` or `indexing` (`PROCESSING_STAGES` in `@recall/shared`). A failed item has `processingError: { code, message }`. The message is safe to show, and the code is one of the `IngestionError`, `EmbeddingError`, `QUEUE_UNAVAILABLE` or `PROCESSING_FAILED` codes.

**`POST /documents/:id/reprocess`** (no body) → `{ document }`.

- **Allowed:** only for `failed` items. Anything else gives `409 CONFLICT`.
- **Not for failures a retry can't fix (Task 3.7):** `UNRETRYABLE_FAILURE_CODES` in `@recall/shared` lists them: `PDF_ENCRYPTED`, `PDF_UNREADABLE`, `PDF_TOO_MANY_PAGES`, `NO_TEXT_FOUND`, `TEXT_TOO_LONG` and `URL_BLOCKED`. These give `409 CONFLICT` ("Retrying won't help…"), and the UI shows no Retry for them.
- **Effect:** starts a new processing version, so `status` returns to `queued`, the error is cleared, and a job is queued. If the queue is unreachable, the item comes back `failed` with `QUEUE_UNAVAILABLE`.
- **Concurrent retries:** two at once start one version; the second gets `409`.
- **Rate limit:** 30 per user per hour, then `429 RATE_LIMITED`.

**`DELETE /documents/:id`** → `204`. Deletes the document and its chunks. Collection membership is stored on the document, so it goes too. A stored PDF is removed by a retryable `storage-cleanup` job in the worker. If that queue is unreachable, the API deletes the file directly.

## 4. Collections

| Method | Path               | Purpose                |
| ------ | ------------------ | ---------------------- |
| POST   | `/collections`     | Create                 |
| GET    | `/collections`     | List                   |
| GET    | `/collections/:id` | Details and/or members |
| PATCH  | `/collections/:id` | Update                 |
| DELETE | `/collections/:id` | Delete                 |

Define whether deleting a collection removes only the collection or also its documents. MVP default: deleting a collection does not delete documents.

### 4.1 Implemented (Task 2.6)

Collection bodies: `{ id, name, description?, color?, documentCount, createdAt, updatedAt }`. `documentCount` counts only the caller's documents.

- **`POST /collections`**: `{ name (1–80), description? (≤ 500), color? (#rrggbb) }` → `201 { collection }`. Names are unique per user ignoring case, so a duplicate returns `409 CONFLICT`. Each user can have at most 500 collections (`400` beyond that).
- **`GET /collections`** → `{ items }`, sorted by name ignoring case. Not paginated, because the 500 cap bounds it.
- **`GET /collections/:id`** → `{ collection }`. List members with `GET /documents?collectionId=<id>`.
- **`PATCH /collections/:id`**: any of `name`, `description` (`null` clears it), `color` (`null` clears it) → `{ collection }`. Renaming to another collection's name returns `409`. Changing only the case of its own name is allowed.
- **`DELETE /collections/:id`** → `204`. Removes the collection and pulls it from the user's documents. Documents are never deleted.

Malformed, missing and other users' ids all return the same `404`.

## 5. Search

`POST /search`

Example request:

```json
{
  "query": "How does TCP congestion control work?",
  "mode": "hybrid",
  "filters": {
    "type": ["pdf", "url"],
    "tags": ["networking"],
    "collectionId": "..."
  },
  "topK": 10
}
```

Example response:

```json
{
  "success": true,
  "data": {
    "results": [
      {
        "documentId": "...",
        "chunkId": "...",
        "title": "Networking Notes",
        "snippet": "...",
        "score": 0.82,
        "pageStart": 4,
        "pageEnd": 5
      }
    ]
  }
}
```

The example values are illustrative, not benchmark results. Validate and cap `topK`. Always scope results to the authenticated user.

**As implemented (Task 4.5).** Shared schemas live in `packages/shared/src/schemas/search.ts`.

- **Request:**
  - `query`: 1–500 characters after trimming.
  - `mode`: `hybrid` (default), `keyword` or `semantic`.
  - `filters`: `type` (any of), `tags` (all of), `collectionId`.
  - `topK`: 1–50, default 10.
  - Unknown fields are rejected.
- **Response:** `{ results, meta }`.
  - **Each result** is `{ chunkId, documentId, title, type, chunkIndex, pageStart?, pageEnd?, snippet: { text, highlights: [start, end][], truncatedStart, truncatedEnd }, score, ranks: { keyword?, semantic? } }`.
  - **`score` depends on the mode** (BM25, cosine 0–1, or RRF) and is comparable only within one response.
  - **`meta`** is `{ mode, degraded: ["semantic"]?, degradedReason?, candidatesCapped, timingsMs: { keyword?, semantic?, total } }`.
- **Ranking:** hybrid fuses 50 candidates from each list with RRF (`k = 60`). Every mode keeps at most 3 passages per document.
- **When semantic search can't run** (no vector index, plain MongoDB, no embedding key): `semantic` mode returns `503 SERVICE_UNAVAILABLE` with the reason. `hybrid` returns keyword results with `meta.degraded: ["semantic"]` and `degradedReason` (D27).
- **Other errors and limits:**
  - `400 VALIDATION_ERROR` for bad input, with field errors.
  - Rate limit: 60 searches per user per minute, then `429 RATE_LIMITED`.
- **Logging:** each search logs its mode, counts and timings, and never the query text.

**`GET /documents/:id/chunks/:chunkId`** → `{ chunk: { id, documentId, chunkIndex, text, pageStart?, pageEnd? } }` gives the passage a result points to. Only a live chunk of the user's own document is returned. Anything else gets the same `404`.

**`GET /documents/:id/file`** → the original PDF bytes (`Content-Type: application/pdf`, `Content-Disposition: inline`, `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`). It isn't a JSON envelope. Only the owner of a PDF item gets it. Another user's item, a note or a link gets the same `404`. The Ask and search screens link to it as `…/file#page=N`, so formulas and tables that text extraction garbles can be read in the original. The app-wide CSP is removed on this response, because a sandbox or `object-src` rule can stop the browser's PDF viewer from showing the file.

Optional:

- `GET /search/history`

## 6. Assistant

### 6.1 Conversations (implemented, Task 5.1)

All routes require sign-in. Another user's id, a missing id and a malformed id all get the same `404 NOT_FOUND`.

- `GET /ai/conversations?page&limit&documentId` → `Paginated<{ id, title, documentId?, messageCount, createdAt, updatedAt }>`, newest activity first. `limit` is at most 50.
- `GET /ai/conversations/:id` → `{ conversation, messages: [{ id, role, content, citations: [{ index, chunkId, documentId, title, pageStart?, pageEnd?, excerpt }], insufficientEvidence?, createdAt }] }`. Messages are oldest first.
- `PATCH /ai/conversations/:id` with `{ title }` (1–120 characters) → `{ conversation }`.
- `DELETE /ai/conversations/:id` → `204`. It also deletes the conversation's messages.

Conversations are created by `POST /ai/ask` (Task 5.4).

`POST /ai/ask` (implemented, Task 5.4)

Request: `{ question, conversationId?, documentId? }`.

- `question` is trimmed and must be 1–2,000 characters. Unknown fields are rejected.
- Without `conversationId`, a new conversation is started. Its title comes from the question.
- `documentId` limits retrieval to one of the user's items. A follow-up without it stays on the conversation's item.

Response: `201` for a new conversation, `200` for a follow-up.

```json
{
  "success": true,
  "data": {
    "conversation": {
      "id": "...",
      "title": "...",
      "documentId": "...",
      "messageCount": 2,
      "createdAt": "...",
      "updatedAt": "..."
    },
    "question": {
      "id": "...",
      "role": "user",
      "content": "...",
      "citations": [],
      "createdAt": "..."
    },
    "answer": {
      "id": "...",
      "role": "assistant",
      "content": "BM25 normalises by length [1] ...",
      "insufficientEvidence": false,
      "citations": [
        {
          "index": 1,
          "chunkId": "...",
          "documentId": "...",
          "title": "Example paper",
          "pageStart": 3,
          "pageEnd": 4,
          "excerpt": "..."
        }
      ],
      "createdAt": "..."
    }
  }
}
```

**Differs from the original example:** the response returns both saved messages and the conversation summary instead of flat fields, so the UI can render the turn and update the conversation list without another request. Answer markers are `[n]`, matching `citations[].index`.

**Rules:**

- **Ownership:** another user's `conversationId` or `documentId` gives `404`, the same as a missing one.
- **Citations (D31):** only ids of passages that were in this answer's context survive. Each is resolved by the server to its chunk, with a title, pages and an excerpt of up to 400 characters. Markers for anything else are removed from the text. An answer that cites nothing valid is marked `insufficientEvidence: true`.
- **No evidence (D35):** when retrieval finds nothing, no model is called. The answer says so and has `insufficientEvidence: true`.
- **Errors:** nothing is saved when answering fails, so a retry doesn't duplicate the question.
  - `503 SERVICE_UNAVAILABLE` with `details.reason`: `CHAT_NOT_CONFIGURED`, `CHAT_AUTH_FAILED`, `CHAT_RATE_LIMITED` or `CHAT_UNAVAILABLE`.
  - `502 SERVICE_UNAVAILABLE`: `CHAT_REQUEST_REJECTED` or `CHAT_BAD_OUTPUT`.
  - `422 ANSWER_REFUSED`: `CHAT_REFUSED`.
- **Limits:**
  - `409 CONFLICT` when a conversation would pass 200 messages.
  - `429 RATE_LIMITED` above 20 questions per user per minute (D36).
- **Logs:** counts, timings, model and token usage only. Never the question, passages or answer.

`POST /ai/summarise/:documentId`

- Verify document ownership and readiness.
- Summarise extracted content.
- Label the result as AI-generated.
- Consider caching the summary by document version.

## 7. Analytics

`GET /analytics/overview`

Return modest aggregate metrics:

- Document count.
- Counts by type and processing status.
- Collection count.
- Recent activity.

## 8. Operational endpoints

- `GET /health`: process health.
- Optional readiness endpoint checks required dependencies without exposing credentials.

## 9. Validation and error codes

Use Zod (or a consistent schema validator) for body, params, and query validation. Suggested codes:

- `VALIDATION_ERROR`
- `UNAUTHENTICATED`
- `FORBIDDEN`
- `NOT_FOUND`
- `CONFLICT`
- `FILE_TOO_LARGE`
- `UNSUPPORTED_FILE_TYPE`
- `PROCESSING_FAILED`
- `RATE_LIMITED`
- `SERVICE_UNAVAILABLE` (a required dependency isn't available, for example semantic search; added in Task 4.5)
- `ANSWER_REFUSED` (the answer model declined the question; rephrasing can help; added in Task 5.4)
- `INTERNAL_ERROR`

Do not return different responses that reveal whether another user's private document ID exists.
