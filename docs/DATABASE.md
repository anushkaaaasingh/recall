# Recall — Database Design

Database: MongoDB with Mongoose. All user-owned records must include `userId` and be queried with ownership constraints.

> **Implemented differences (2026-12-21, Task 2.1).** See `docs/DECISIONS.md`.
>
> - `Document` has no `extractedText` (16 MB limit, list size). Notes keep their body in `noteText` (≤ 100,000 chars, excluded from queries by default). Extracted PDF/URL text lives in chunks from Week 3.
> - `Document.autoTitle` (boolean, default `false`) is `true` when the server chose the title because the user gave none (a PDF's file name, or the URL itself). Week 3 extraction may replace such a title with the real one; a title the user typed is never overwritten. Not exposed by the API.
> - `Document.activeVersion` (starts at 0) versions processed content. Chunks will carry `ingestVersion`, and their unique index becomes `{ documentId, ingestVersion, chunkIndex }`.
> - `processingError` is `{ code, message }` (safe message only), not a bare string.
> - Extra indexes: `{ userId, updatedAt }`, `{ userId, tags }`, `{ userId, collectionIds }`, `{ userId, title }` with case-insensitive collation, and a unique partial `{ userId, sourceUrl }` for `type: "url"` (D14).
> - Collections: `{ userId, name }` is unique with case-insensitive collation. Membership stays as `Document.collectionIds`.

## 1. User

```ts
type User = {
  _id: ObjectId;
  name: string;
  email: string; // normalised, unique
  passwordHash: string;
  createdAt: Date;
  updatedAt: Date;
};
```

Indexes:

- Unique index on normalised `email`.

Never return `passwordHash` from API responses.

## 2. Document

```ts
type Document = {
  _id: ObjectId;
  userId: ObjectId;
  title: string;
  description?: string;
  type: "pdf" | "url" | "note";
  status: "queued" | "processing" | "ready" | "failed";
  sourceUrl?: string;
  storageKey?: string;
  mimeType?: string;
  sizeBytes?: number;
  tags: string[];
  collectionIds: ObjectId[];
  extractedText?: string; // consider separate storage for large content
  pageCount?: number;
  processingStage?: string;
  processingError?: string; // safe, user-readable error
  createdAt: Date;
  updatedAt: Date;
  processedAt?: Date;
};
```

Indexes:

- `{ userId: 1, createdAt: -1 }`
- `{ userId: 1, type: 1, status: 1 }`
- `{ userId: 1, title: "text" }` only if useful for document-level search.
- Validate collection membership belongs to the same user.

## 3. Chunk

Implemented in Task 3.5 (`apps/server/src/modules/chunks/chunk.model.ts`). Only the worker writes chunks.

```ts
type Chunk = {
  _id: ObjectId;
  userId: ObjectId;
  documentId: ObjectId;
  ingestVersion: number; // the Document.activeVersion it was built from
  live: boolean; // true only for the document's indexedVersion (D24, Task 4.3)
  chunkIndex: number;
  text: string;
  startOffset: number; // into the cleaned text: text === cleaned.slice(startOffset, endOffset)
  endOffset: number;
  pageStart?: number; // PDFs, 1-based
  pageEnd?: number;
  embedding: number[]; // EMBEDDING_DIMENSIONS long
  embeddingModel: string;
  terms: { t: string; f: number }[]; // BM25 term frequencies (D21)
  length: number; // token count, for BM25 length normalisation
  type: "pdf" | "url" | "note"; // copied from the document for filtering (gap 3)
  tags: string[];
  collectionIds: ObjectId[];
  createdAt: Date;
};
```

Indexes:

- `{ documentId: 1, ingestVersion: 1, chunkIndex: 1 }` unique. This replaces the earlier `{ userId, documentId, chunkIndex }`, which couldn't hold two versions during a reprocess.
- `{ userId: 1, documentId: 1 }`.
- `{ userId: 1, live: 1, "terms.t": 1 }` (multikey) for BM25 candidate and document-frequency lookups. This replaced `{ userId: 1, "terms.t": 1 }` in Task 4.3, and `pnpm db:indexes` drops the old index with `syncIndexes`.
- Atlas Vector Search index `chunk_embedding` (Task 3.6, created by `pnpm db:indexes`):
  - a `vector` field on `embedding` with `numDimensions = EMBEDDING_DIMENSIONS` and `cosine` similarity;
  - `filter` fields `userId`, `documentId`, `ingestVersion`, `live` (added in Task 4.3), `embeddingModel` (Task 4.4), `type`, `tags` and `collectionIds`.
  - It is dropped and recreated when the dimensions change.

**Live chunks:** `Document.indexedVersion` names the version whose chunks are searchable. The worker writes the new version's chunks first, then sets `status: "ready"` and `indexedVersion` in one conditional update (`activeVersion` must still match), and only then deletes other versions. Searches keep only chunks with `ingestVersion === indexedVersion`, which `live: true` records on the chunk itself (D24), because `$vectorSearch` filters can't join to documents. Right after the swap, the worker sets the old version's chunks to `live: false`, then the new version's to `live: true`, so a document is never live twice. If a step fails, the job retries and the swap repeats harmlessly. `repairLiveFlags()` (run by `pnpm db:indexes`) backfills and repairs the flag from `indexedVersion`. That way a half-written or abandoned version is never visible, and the previous version stays searchable while a new one is built.

`Document` also gained `indexedVersion`, `chunkCount`, `indexedLength` (the sum of live chunk lengths), `embeddingModel` and `canonicalUrl` (links).

**Copies stay in sync (Task 3.6):**

- `PATCH /documents/:id` copies changed `tags` and `collectionIds` to all of the document's chunks.
- Deleting a collection `$pull`s it from chunks as well as from documents.
- The worker copies the document's current values onto its chunks right after the swap, so edits made while processing aren't lost.

### 3.1 CorpusStats (`corpus_stats`)

```ts
type CorpusStats = {
  _id: ObjectId;
  userId: ObjectId;
  chunkCount: number;
  totalLength: number;
  updatedAt: Date;
};
```

- One document per user (`userId` unique): BM25's `N` and `avgdl = totalLength / chunkCount` over that user's live chunks (D21).
- When a document becomes ready, the worker applies `new − previous live` (the previous values come from the swap's "before" image). Deleting a document subtracts its live counts.
- `recomputeCorpusStats(userId)` rebuilds the stats from live chunks, in case a crash between a swap and its update caused drift.

Do not put unbounded full-text data into Redis. Store chunks in MongoDB or a suitable dedicated store.

## 4. Collection

```ts
type Collection = {
  _id: ObjectId;
  userId: ObjectId;
  name: string;
  description?: string;
  color?: string;
  createdAt: Date;
  updatedAt: Date;
};
```

Indexes:

- `{ userId: 1, name: 1 }` (unique if duplicate names are disallowed).

A collection is owned by one user. A document can belong to multiple collections if the product design retains `collectionIds` on Document. Alternatively use a join-like membership collection if membership grows complex; choose one approach and keep it consistent.

## 5. Conversation and Message

> **Implemented in Task 5.1** (`apps/server/src/modules/conversations/conversation.model.ts`). It uses separate collections (D34), with these differences from the sketch below:
>
> - **Conversation:** adds `documentId?` (a conversation scoped to one document) and `messageCount`, kept in step on write so lists don't count per row.
> - **Message:**
>   - adds `insufficientEvidence?`;
>   - adds `model?` and `usage { inputTokens, outputTokens }?`, for cost reporting and never returned by the API;
>   - gives each citation an `index`, the `[n]` used in the answer text, and stores `excerpt` as a required snapshot.
> - **Indexes:** `{ userId: 1, updatedAt: -1, _id: -1 }` and `{ userId: 1, documentId: 1, updatedAt: -1 }` on Conversation, and `{ userId: 1, conversationId: 1, createdAt: 1, _id: 1 }` on Message. The `_id` keys give stable order.
> - **Limits:** at most 200 messages per conversation (`MESSAGES_PER_CONVERSATION_MAX`). The 200 cap is enforced when asking (Task 5.4).
> - **Deleting:** removing a conversation deletes its messages first, then the conversation. Citations keep their snapshot when a document is deleted, and the passage link then reports it as unavailable (§8.5).

A simple MVP can store messages as an embedded array, but unbounded arrays are not recommended. Prefer separate collections once conversation length is not tightly bounded.

```ts
type Conversation = {
  _id: ObjectId;
  userId: ObjectId;
  title: string;
  createdAt: Date;
  updatedAt: Date;
};

type Message = {
  _id: ObjectId;
  userId: ObjectId;
  conversationId: ObjectId;
  role: "user" | "assistant";
  content: string;
  citations?: Array<{
    chunkId: ObjectId;
    documentId: ObjectId;
    title: string;
    pageStart?: number;
    pageEnd?: number;
    excerpt?: string;
  }>;
  createdAt: Date;
};
```

Indexes:

- `{ userId: 1, updatedAt: -1 }` on Conversation.
- `{ userId: 1, conversationId: 1, createdAt: 1 }` on Message.

Validate that conversation, messages, documents, and chunks all belong to the same user.

## 6. Search history (optional)

```ts
type SearchHistory = {
  _id: ObjectId;
  userId: ObjectId;
  query: string;
  mode: "keyword" | "semantic" | "hybrid";
  filters?: Record<string, unknown>;
  createdAt: Date;
};
```

Index `{ userId: 1, createdAt: -1 }`.

## 7. Tenant isolation rules

Every database operation involving user-owned content must scope by both record ID and authenticated user ID, for example:

```ts
Document.findOne({ _id: documentId, userId: req.user.id });
```

Never fetch by document ID first and check ownership later if that can expose existence or metadata. Apply equivalent constraints in worker jobs, search pipelines, citation resolution, and delete operations.

## 8. Deletion and consistency

When deleting a document:

1. Verify ownership.
2. Delete or invalidate chunks and embeddings.
3. Remove document ID from collection memberships.
4. Delete the private uploaded object.
5. Delete or invalidate citations referencing deleted chunks/documents, or render them as unavailable.
6. Use a retryable cleanup job if storage deletion is not part of a database transaction.

MongoDB transactions may be used where supported, but do not assume object storage participates in a transaction.

## 9. Data lifecycle

Define a retention policy for failed uploads and abandoned processing jobs. Avoid retaining raw uploaded files or extracted content longer than the product needs. Provide a clear delete action and ensure derived vectors are deleted too.
