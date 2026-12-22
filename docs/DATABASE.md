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

```ts
type Chunk = {
  _id: ObjectId;
  userId: ObjectId;
  documentId: ObjectId;
  chunkIndex: number;
  text: string;
  tokenCount?: number;
  pageStart?: number;
  pageEnd?: number;
  sectionTitle?: string;
  startOffset?: number;
  endOffset?: number;
  embedding?: number[];
  embeddingModel?: string;
  createdAt: Date;
  updatedAt: Date;
};
```

Indexes:

- `{ userId: 1, documentId: 1, chunkIndex: 1 }` unique.
- `{ userId: 1, documentId: 1 }`.
- Configure Atlas Vector Search index for the embedding field and matching dimensions, similarity metric, and filter fields supported by the deployment.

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
