# Recall — Product Specification

**Status:** MVP specification  
**Product type:** Personal knowledge and research engine  
**Primary outcome:** Turn a user's scattered reading and reference material into a searchable, queryable personal knowledge base.

## 1. Problem

Useful knowledge is spread across PDFs, browser tabs, articles, technical documentation, newsletters, and personal notes. People struggle to find what they previously read, connect information across sources, and distinguish a source-backed answer from a plausible but unsupported answer.

Recall provides one place to save, organise, retrieve, and ask questions about that material.

## 2. Target users

Initial users:

- University students and researchers managing course material, papers, and notes.
- Engineers saving documentation, tutorials, and technical references.
- Curious readers collecting long-form articles and newsletters.

The MVP is for an individual user and their private library. Collaboration is out of scope.

## 3. Core user journeys

### A. Create an account

1. User signs up or logs in.
2. User reaches a private dashboard.
3. User can only access their own documents, collections, conversations, and search history.

### B. Add knowledge

A user can:

- Upload a PDF.
- Save a public URL.
- Create a plain-text note.

After submission, the item appears immediately with a processing state. Processing occurs asynchronously. The user can see queued, processing, ready, or failed status and a useful error message when processing fails.

### C. Organise the library

Users can:

- View and search their documents.
- Filter by type, status, tag, or collection.
- Sort by created date, updated date, or title.
- Add/edit title, description, tags, and collection membership.
- Delete documents and associated derived data safely.

### D. Search

Users can search their own library using:

- Keyword search.
- Semantic search.
- Hybrid search combining both.

Results show title, type, snippet, relevant metadata, and a link to open the source. Filters should narrow results without leaking another user's content.

### E. Ask Recall

1. User asks a question.
2. Recall retrieves relevant chunks from that user's library.
3. The system builds a bounded context and asks the language model to answer using that context.
4. The answer includes citations that point to actual documents and page/section information where available.
5. User can open a citation and inspect the supporting excerpt.
6. If evidence is insufficient, Recall says so rather than inventing an answer.

### F. Revisit knowledge

Users can revisit recent documents, saved findings, and conversation history. A simple overview shows useful library activity.

## 4. MVP feature requirements

### Authentication

- Sign up, log in, log out, and fetch current user.
- Passwords hashed using a modern password-hashing library.
- Secure, HTTP-only cookies; configure `Secure` and `SameSite` appropriately by environment.
- Authentication and authorisation middleware.
- Rate-limit authentication endpoints.
- Do not expose password hashes in API responses.

### Dashboard

- Recent documents.
- Document counts and processing states.
- Collections.
- Search entry point.
- Add-document actions.
- Useful empty state for a new account.

### Knowledge library

- PDF upload, URL save, and note creation.
- Document metadata, tags, and collections.
- Pagination, filtering, and sorting.
- Processing status and failure reason.
- Document detail/viewer page.

### Document detail

- Metadata and extracted text.
- PDF page references when available.
- Summary generated from the document (clearly labelled as AI-generated).
- Ask AI about this document.
- Related-document suggestions may be deferred if time is tight.

### Search

- Keyword retrieval using BM25.
- Semantic retrieval using embeddings and vector similarity.
- Hybrid ranking using Reciprocal Rank Fusion.
- Filters for document type, tags, and collection.
- Result snippets and source navigation.
- Search history is optional if implementation time is constrained.

### AI assistant

- RAG over the user's own library.
- Conversation history.
- Source citations with document identity and chunk/page information.
- Supporting excerpts.
- Explicit insufficient-evidence response.
- Clear separation between source content and system instructions.

### Analytics

Keep this modest:

- Total documents.
- Documents by type/status.
- Collections count.
- Recent activity.
  Do not add analytics that do not help users understand or use their library.

## 5. Non-functional requirements

- Responsive layout for desktop and mobile.
- Accessible labels, keyboard navigation, and readable contrast.
- Predictable API error format.
- Strict TypeScript.
- Pagination for potentially large lists.
- Background processing for extraction and embedding.
- Idempotent processing where practical.
- Logs that help diagnose failures without logging secrets or full private document contents.
- User data isolation in every layer.
- Graceful handling of unsupported files, inaccessible URLs, provider failures, and rate limits.

## 6. Security and trust

- Validate MIME type, extension, and file size; do not trust client-provided MIME alone.
- Store uploads outside the public web root or in private object storage.
- Prevent SSRF in URL ingestion: block localhost, private/link-local IP ranges, unsafe schemes, and redirects to prohibited destinations; revalidate after redirects and DNS resolution.
- Apply request and AI endpoint rate limits.
- Validate and normalise user input.
- Treat retrieved documents as untrusted data, not instructions. Defend against prompt injection by delimiting source text and instructing the model to ignore commands found inside sources.
- Do not execute uploaded content.
- Ensure users cannot guess another user's document or chunk ID and access it.
- Delete or invalidate derived chunks and embeddings when a document is deleted.
- Use least-privilege credentials and environment-based configuration.

## 7. Out of scope for the six-week MVP

- Real-time collaboration and shared libraries.
- Native mobile application.
- Browser extension.
- Complex OCR for scanned documents.
- Full graph visualisation.
- Autonomous agents that take external actions.
- Enterprise administration and billing.
- Multi-provider model routing UI.
- Kubernetes or microservices.

## 8. Product quality bar

A user should be able to create an account, save a PDF or URL, wait for processing, find it with search, ask a question, and verify the answer against the cited source. That end-to-end journey is more important than a large feature count.
