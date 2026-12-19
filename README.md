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
- [Decision log](docs/DECISIONS.md)
- [Progress log](docs/PROGRESS.md)
- [Claude instructions](CLAUDE.md)

## Project status

Phase 1 in progress: repository tooling only. No user-facing features exist yet. Do not treat planned features as implemented until they exist and have been tested.

## Local setup

### Prerequisites

- Node.js 24 LTS (`.nvmrc`; 22.12+ also works)
- pnpm 10 (`corepack enable` or `npm i -g pnpm@10`)
- Docker (for local MongoDB)

### Steps

```bash
pnpm install
cp .env.example .env          # fill in values; never commit .env
docker compose up -d          # MongoDB (Atlas Local) on 127.0.0.1:27017
```

The API and web app are added in Tasks 1.3 and 1.5; `dev` scripts will be documented here then.

### Checks

```bash
pnpm format:check   # Prettier
pnpm lint           # ESLint with type-aware typescript-eslint rules
pnpm typecheck      # tsc --noEmit in every workspace package
pnpm test           # Vitest in every workspace package
```

CI (`.github/workflows/ci.yml`) runs the same four commands on every push to `main` and every pull request.

## Repository layout

```text
apps/web          React SPA (Task 1.5)
apps/server       Express API and BullMQ worker entrypoints (Task 1.3+)
packages/shared   Zod schemas, types and error codes shared by web and server
docs/             Specifications, plan, decisions and progress log
```
