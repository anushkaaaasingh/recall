# Recall

Recall is a personal AI knowledge and research engine for saving, organising, searching, and asking questions about PDFs, URLs, articles, technical documents, newsletters, and notes.

## Product goal

A user should be able to save a source, let Recall process it, find it later using keyword or semantic search, and ask questions with answers grounded in clickable source citations.

## Planned stack

- React + TypeScript + Vite + Tailwind
- Node.js + Express + TypeScript
- MongoDB + Mongoose
- Redis + BullMQ background worker
- Embedding and chat provider adapters
- BM25 + vector retrieval + Reciprocal Rank Fusion

## Documentation

- [Product specification](docs/PRODUCT_SPEC.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Database design](docs/DATABASE.md)
- [API specification](docs/API_SPEC.md)
- [AI and search](docs/AI_SEARCH.md)
- [Six-week roadmap](docs/ROADMAP.md)
- [Phase 1 plan and review](docs/PHASE1_PLAN.md)
- [Phase 2 plan (proposal)](docs/PHASE2_PLAN.md)
- [Decision log](docs/DECISIONS.md)
- [Progress log](docs/PROGRESS.md)
- [Claude instructions](CLAUDE.md)

## Project status

Phase 1 (Week 1): sign up, sign in, sign out and a protected dashboard work locally. Library, search and AI features are not built yet. Do not treat planned features as implemented until they exist and have been tested.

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

**What to expect:** on a computer without a graphics chip, an answer can take a minute or more, and saving a long PDF takes a while to index. With a graphics chip, or for better answers, set `CHAT_MODEL=qwen3.5:9b` in `.env` and run `ollama pull qwen3.5:9b`.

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

In Week 2 the worker only records that an item is waiting for extraction (decision D15). Real processing arrives in Week 3.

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

## Repository layout

```text
apps/web          React SPA: auth screens, protected routes, app shell
apps/server       Express API (src/api.ts) and BullMQ worker (src/worker.ts)
packages/shared   Zod schemas, types and error codes shared by web and server
docs/             Specifications, plan, decisions and progress log
```
