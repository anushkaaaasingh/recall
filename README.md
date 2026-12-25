# Recall

Recall is a personal knowledge and research engine. Save PDFs, web pages and notes, organise them with tags and collections, find things with keyword, meaning-based or hybrid search, and ask questions that are answered only from your own library, with clickable citations to the passages used.

It runs entirely on your own computer and costs nothing: answers and search by meaning use free local models through [Ollama](https://ollama.com), so nothing you save leaves your machine.

![Hybrid search with highlighted matches and which retriever found each passage](docs/screenshots/19-search-hybrid.png)

## What it does

- **Save anything:** upload PDFs (with page numbers kept), save a web page by URL (fetched safely and cleaned to its article text), or write a note. Tag items and group them into collections.
- **Background processing:** a separate worker extracts text, splits it into overlapping passages, indexes it for keyword search and embeds it for search by meaning. The library shows each step live, explains any failure in plain words and offers Retry only when it can help.
- **Three kinds of search:**
  - **Keyword:** BM25, implemented from scratch, with term statistics kept per user.
  - **Meaning:** vector search with MongoDB Atlas Vector Search.
  - **Hybrid:** both, merged with Reciprocal Rank Fusion (also implemented from scratch). Each result shows which retriever found it, highlights the matching words and opens the document at the exact passage.
- **Grounded answers:** Ask about the whole library or one item. Recall retrieves the best passages, the model must answer only from them and cite them, and the server checks every citation: a cited passage that wasn't supplied is removed, and an answer without valid citations is marked "Not enough evidence". When nothing relevant is found, the model isn't called at all.
- **Private by design:** every read, write, search and background job is scoped to the signed-in user (tested for each feature). Logs never contain document text, questions or answers.

| Library with processing status                    | Answer with checked citations              |
| ------------------------------------------------- | ------------------------------------------ |
| ![Library](docs/screenshots/14-library-ready.png) | ![Ask](docs/screenshots/24-ask-answer.png) |

_The screenshots come from automated browser runs with the built-in test providers, so the answer text reads "Test answer based on…". With Ollama the same screen shows the model's answer._

## How it works

```text
apps/web (React)  ──/api──▶  apps/server API (Express)  ──▶  MongoDB (Atlas Local): items, passages, vectors
                                     │  enqueue                    ▲
                                     ▼                             │
                                  Redis (BullMQ)  ──▶  apps/server worker: extract → chunk → BM25 stats → embed
                                                                   │
                                     Ollama (local models): embeddings and answers
```

- **Modular monolith:** one server package with two entry points, the API (`src/api.ts`) and the worker (`src/worker.ts`), run as separate processes.
- **Provider interfaces:** embeddings and answers sit behind small interfaces with Ollama (default), Voyage and Claude adapters, plus deterministic test providers for CI.
- **Validation everywhere:** shared Zod schemas validate every request and every environment variable; the server refuses to start with a bad setting and names it.
- **Stack:** React, TypeScript (strict), Vite, Tailwind, TanStack Query; Node.js, Express 5, Zod, Mongoose; Redis and BullMQ; Vitest and Supertest.

Design details are in [Architecture](docs/ARCHITECTURE.md), [AI and search](docs/AI_SEARCH.md), [Database](docs/DATABASE.md) and the [API](docs/API_SPEC.md).

## Quality and measurements

- **722 automated tests** (shared 67, web 91, server 564), plus lint, strict typecheck and build, all run in CI on every pull request. Browser runs checked each week's goals end to end.
- **Evaluation set:** 27 openly licensed MDN Web Docs pages (notes, web pages and PDFs) with 40 labelled questions, 8 of which have no answer in the set ([eval/README.md](eval/README.md)).
- **Keyword search, measured** on that set (Atlas Local, 32 answerable questions, top 10, 2026-12-25): Recall@5 0.750, Recall@10 0.781, MRR 0.572, NDCG@10 0.622, and the right document in the top 10 for every question. A search took about 24 ms on the server in a typical run and 29 ms at the slow end.
- **Local answer model, smoke check** (`pnpm smoke:chat`, gemma4:e4b on an Apple-silicon MacBook Air with 16 GB, 2026-12-25): the answerable sample question got a cited answer in 14.8 s with no invented citations, and the off-topic question was correctly marked "not enough evidence" in 3.6 s. This is two fixed sample questions, not a quality score.
- **Not yet measured with the local models:** search by meaning, hybrid search and answer quality. Run them on your computer with `pnpm eval:retrieval` and `pnpm eval:answers` (both free with Ollama); the numbers above will be joined by those results.

## Run Recall on your computer

Recall runs entirely on your own computer and costs nothing. Answers and search by meaning use free models through Ollama, so nothing you save leaves your machine.

**Once:**

1. Install [Node.js 24](https://nodejs.org/), [Docker Desktop](https://www.docker.com/products/docker-desktop/) and [Ollama](https://ollama.com/download), then start Docker and Ollama.
2. In this folder:

   ```bash
   corepack enable               # provides pnpm
   pnpm install
   cp .env.example .env          # the defaults work as they are
   ollama pull embeddinggemma    # search by meaning (about 600 MB)
   ollama pull gemma4:e4b        # answers (a few GB)
   ```

**Every time:**

```bash
pnpm start:local
```

It checks Docker, Ollama and both models, and if anything is missing it says exactly what to run. Then it starts MongoDB and Redis, creates the database indexes, and runs the API, the worker and the web app together. Open http://localhost:5173 and create your account. Ctrl+C stops Recall, and `docker compose stop` also stops the databases.

**What to expect:** on an Apple-silicon Mac with 16 GB, a sample answer took about 15 seconds. On a computer without a graphics chip, an answer can take a minute or more, and saving a long PDF takes a while to index. With a graphics chip, or for better answers, set `CHAT_MODEL=qwen3.5:9b` in `.env` and run `ollama pull qwen3.5:9b`.

## Development setup

### Prerequisites

- Node.js 24 LTS (`.nvmrc`; 22.12+ also works)
- pnpm 10 (`corepack enable` or `npm i -g pnpm@10`)
- Docker (for local MongoDB)
- [Ollama](https://ollama.com/download), for the free local AI models

### Steps

```bash
pnpm install
cp .env.example .env          # fill in values; never commit .env
docker compose up -d          # MongoDB (Atlas Local) :27017, Redis :6379, S3 test server :9000
pnpm db:indexes               # create MongoDB indexes and the vector search index (safe to re-run)
ollama pull embeddinggemma    # search by meaning (about 600 MB)
ollama pull gemma4:e4b        # answers (a few GB)
```

Recall runs entirely on your computer and costs nothing: answers and search by meaning use free models through Ollama (see `.env.example`). On a computer without a graphics chip, expect an answer to take a minute or more.

`pnpm smoke:embeddings` checks the embedding model and its dimensions, and `pnpm smoke:chat` checks that the answer model returns cited, structured answers. Both use fixed sample text, never your data.

Run `pnpm db:indexes` again after changing `EMBEDDING_DIMENSIONS` or the embedding model, then use Retry on items so they're indexed with the new model.

### Run the API

```bash
pnpm dev:server     # http://localhost:4000, reloads on change, pretty logs
curl localhost:4000/api/health   # {"success":true,"data":{"status":"ok"}}
curl localhost:4000/api/ready    # 200 when MongoDB is reachable, otherwise 503
```

Production build: `pnpm build`, then `pnpm --filter @recall/server start` with the environment set. The API refuses to start if any variable is missing or invalid and names which one.

Auth endpoints (`/api/auth/signup`, `/login`, `/logout`, `/me`) use an HTTP-only session cookie. State-changing requests must send an `Origin` header matching `CLIENT_ORIGIN`, so when testing with curl add `-H "Origin: http://localhost:5173"`.

### Run the background worker

```bash
pnpm dev:worker     # consumes the ingestion queue (separate process from the API)
```

The worker extracts, chunks, indexes and embeds each saved item. Run it alongside the API (`pnpm start:local` does both).

### Run the web app

```bash
pnpm dev:server     # terminal 1: API on :4000
pnpm dev:web        # terminal 2: http://localhost:5173
```

Vite proxies `/api` to the API (set `API_PROXY_TARGET` to change it), so the browser sees a single origin and the session cookie is first-party, the same as in production.

### Checks

```bash
pnpm format:check   # Prettier
pnpm lint           # ESLint with type-aware typescript-eslint rules
pnpm typecheck      # tsc --noEmit in every workspace package
pnpm test           # Vitest in every workspace package
```

Queue, worker and rate-limit tests need a running Redis (`docker compose up -d redis`, or set `TEST_REDIS_URL`), storage tests need the S3-compatible test server (`docker compose up -d s3`, or set `TEST_S3_ENDPOINT`), and vector index tests need Atlas Local (`docker compose up -d mongodb`, or set `TEST_ATLAS_URI`). CI provides all three as service containers.

API integration tests start a throwaway MongoDB with `mongodb-memory-server`, which downloads a `mongod` binary on first run. If your network blocks that download, point it at a local binary:

```bash
MONGOMS_SYSTEM_BINARY=/path/to/mongod pnpm test
```

CI (`.github/workflows/ci.yml`) runs the same four commands plus `pnpm build` on every push to `main` and every pull request.

## Product website

`site/` is the public page that introduces Recall and shows how to install it. The app itself stays local. It's plain HTML and CSS with no build step, so opening `site/index.html` previews it. `.github/workflows/site.yml` publishes it to https://anushkaaaasingh.github.io/recall/ when a change to `site/` reaches `main` (this needs **Settings > Pages > Source** set to **GitHub Actions**).

## Repository layout

```text
apps/web          React app: library, search, Ask, collections, auth
apps/server       Express API (src/api.ts), BullMQ worker (src/worker.ts), scripts (src/scripts)
packages/shared   Zod schemas, types and error codes shared by web and server
site/             Product website (plain HTML and CSS, published to GitHub Pages)
eval/             Evaluation corpus and labelled questions
docs/             Specifications, weekly plans, decisions and progress log
```

## Useful commands

| Command                                    | What it does                                                  |
| ------------------------------------------ | ------------------------------------------------------------- |
| `pnpm start:local`                         | Checks the setup and runs everything locally                  |
| `pnpm smoke:embeddings`, `pnpm smoke:chat` | Checks the embedding and answer models with fixed sample text |
| `pnpm eval:retrieval`                      | Measures search quality on the evaluation set                 |
| `pnpm eval:answers`                        | Measures answers and citations (free with local models)       |
| `pnpm calibrate:semantic`                  | Suggests a minimum similarity score for search by meaning     |
| `pnpm db:indexes`                          | Creates the database and vector indexes (safe to repeat)      |

## Documentation

- [Product specification](docs/PRODUCT_SPEC.md) and [six-week roadmap](docs/ROADMAP.md)
- [Architecture](docs/ARCHITECTURE.md), [database design](docs/DATABASE.md), [API](docs/API_SPEC.md), [AI and search](docs/AI_SEARCH.md)
- Weekly plans: [1](docs/PHASE1_PLAN.md), [2](docs/PHASE2_PLAN.md), [3](docs/PHASE3_PLAN.md), [4](docs/PHASE4_PLAN.md), [5](docs/PHASE5_PLAN.md), [6](docs/PHASE6_PLAN.md)
- [Decision log](docs/DECISIONS.md), including where the build differs from the original specification and why
- [Progress log](docs/PROGRESS.md)

## Licence notes

The evaluation corpus in `eval/corpus/` is adapted from MDN Web Docs under CC BY-SA 2.5 (see its `ATTRIBUTION.md`).
