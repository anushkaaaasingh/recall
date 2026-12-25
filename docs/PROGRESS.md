# Recall — Progress Log

Use this file as the handoff between work sessions. Update it after every meaningful session.

## Current status

- **Current phase:** Complete. The six-week MVP is finished and declared done by the owner on 2026-12-25. It runs locally at zero cost.
- **Last updated:** 2026-12-25
- **Local run status:** 722 tests pass, and `pnpm start:local` was verified here with the test providers. On the owner's MacBook Air (16 GB), `pnpm smoke:chat` passed with gemma4:e4b on 2026-12-25 (cited answer in 14.8 s; off-topic question marked insufficient in 3.6 s). `eval:retrieval` and `eval:answers` with local models are still to run.
- **Deployment status:** The app is local only, at zero cost (decided 2026-12-25). A product website in `site/` is set up for GitHub Pages; it goes live once its PR is merged and Pages is switched on.

## Completed

- [x] Repository initialised (github.com/anushkaaaasingh/recall, private)
- [x] Architecture approved (D1–D7, see `docs/DECISIONS.md`)
- [x] Design system (neutral fallback; no UI references were supplied)
- [x] Authentication (API: Task 1.4; UI: Task 1.5)
- [x] Document and collection CRUD
- [x] PDF/URL/note ingestion
- [x] Background worker (queue plumbing only; processing in Week 3)
- [x] Extraction and chunking
- [x] Embeddings and vector retrieval
- [x] BM25
- [x] RRF hybrid search
- [x] RAG assistant and citations
- [x] Evaluation harnesses (keyword search measured; local-model runs pending on the owner's computer)
- [x] Tests (722) and local one-command start; hosting dropped by decision

## Session log

### 2026-12-25 — Product website

- **Owner's decision:** a public product website, with the app staying local.
- **Added:** `site/` (landing page, screenshots, self-hosted font, Copy buttons) and `.github/workflows/site.yml`, which publishes it to GitHub Pages.
- **Changed:** `eslint.config.js` (browser globals for `site/`), `README.md`, `docs/DECISIONS.md`.
- **Checks:** `pnpm format:check` and `pnpm lint` pass. In Chromium at 1280, 768, 390 and 320 px: no sideways scroll, no failed requests, section links resolve and Copy puts the right commands on the clipboard. The app's code didn't change, so its tests were left to CI.
- **Not checked:** the setup steps on a clean computer, and the published site.
- **Next exact task:** merge, set Settings > Pages > Source to GitHub Actions, run the Website workflow, and open the live page. Then add an Ask screenshot taken with the real local model.

### 2026-12-25 — Open the original PDF

- **Found on the owner's Mac:** the matched passage from a CTMC PDF reads "pijnuj = Σi != j piiqij". The PDF's text layer lost the subscripts and Greek letters (π_j ν_j), and that can't be recovered from the extracted text.
- **Added:** `GET /api/documents/:id/file`, which serves the original PDF to its owner only, with the same 404 for anything else. The item page and the matched passage now have "Open the original PDF (at page N)" links that open it in the browser's PDF viewer. The passage view says that extracted text can garble formulas.
- **Changed:** `apps/server/src/modules/documents/document.routes.ts`, `apps/server/test/documents-create.test.ts` (+2 tests), `apps/web/src/features/search/MatchedPassage.tsx`, `apps/web/src/features/library/DocumentPage.tsx`, `apps/web/src/features/search/search.test.tsx`, `docs/API_SPEC.md`.
- **Checks:** typecheck, lint and format pass. Server `documents-create.test.ts` 35/35 and web 94/94 pass. Not checked here: whether the PDF actually opens in Chrome or Safari, because headless Chromium downloads PDFs instead of showing them.

### 2026-12-25 — Fix: answer maths and stray "\n" text

- **Found on the owner's Mac:** a CTMC answer from gemma4:e4b showed literal `\n\n` and raw TeX (`$\pi_i q_{ij}$`).
- **Cause:** the local model escaped newlines twice in its JSON reply, and the Ask screen had no maths rendering.
- **Fix:** `normalizeAnswerText` (shared) turns a literal `\n` into a line break unless a lowercase letter follows, so `\nu` and `\neq` survive. The server applies it before saving, and the web app applies it when showing an answer, so already-saved answers are repaired. Maths is rendered with KaTeX (`trust: false`, errors shown as source). The prompt now asks for LaTeX between `$…$` and `$$…$$`.
- **Changed:** `packages/shared/src/text/answerText.ts` (+test), `apps/server/src/ai/answer.ts`, `apps/server/src/ai/prompt.ts`, `apps/web/src/features/ask/AnswerText.tsx` (+test), `apps/web/package.json` (katex 0.19.1).
- **Checks:** typecheck, lint and format pass. Tests: shared 75/75 and web 94/94 pass, and server 517 pass. The 3 server files that need Docker (semantic search, storage, vector index) couldn't start here because Docker wasn't running in this workspace; CI runs them. The web bundle grew by about 260 KB (KaTeX).

### 2026-12-25 — Project complete: final README

**Owner's decision:** "my project is complete update the read me".

**Done:** the README was rewritten for the finished product. It covers what Recall does, how it works, quality and measurements, the local run guide, development setup, commands and documentation links. It also adds five screenshots in `docs/screenshots/`, captioned as test-provider runs. The status checklist above is updated.

**What was measured, and what wasn't:**

- **Measured:** keyword search on the evaluation set (Task 6.2) and 722 automated tests.
- **Not measured:** search by meaning, hybrid search and answer quality with the local Ollama models. The README says so and names the commands to run.

**If work resumes:** run `pnpm eval:retrieval` and `pnpm eval:answers` on the owner's computer, add the results to the README, and set `SEMANTIC_MIN_SCORE` from `pnpm calibrate:semantic`.

### 2026-12-25 — Task 6.5 (local): one-command start

**Goal:** run Recall on the user's computer with one command, at zero cost (it replaces the deployment task).

**Done:**

- **`apps/server/src/scripts/lib/preflight.ts`:** Ollama checks (running, and each configured model installed, with `:latest` matching) and formatted results with fixes.
- **`apps/server/src/scripts/startLocal.ts`** and the `start:local` scripts: checks `.env`, Docker and Ollama, starts MongoDB and Redis and waits for them to be healthy, creates the indexes, then runs the API, worker and web app together, stopping them together.
- **README:** a "Run Recall on your computer" guide with one-time steps and `pnpm start:local`.
- **DECISIONS** updated.

**Tests:** `test/preflight.test.ts` (5) covers model-name matching, which providers need Ollama, all checks passing, a missing model with its `ollama pull` fix, and Ollama unreachable or erroring.

**Manual runs here:**

- **No `.env`:** prints the `cp .env.example .env` fix.
- **Default `.env`, no Ollama in this environment:** "✗ Ollama: not reachable" with the install fix, exit 1.
- **Port 6379 taken:** led to the new port-conflict message.
- **Test providers:**
  - Docker was confirmed, then MongoDB and Redis started and the indexes were created.
  - `/api/health` returned 200 and the web app returned 200.
  - On stop, all three processes exited and none were left behind.

**Commands run:**

```bash
pnpm format:check && pnpm lint && pnpm typecheck   # clean
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test   # 722 passed: shared 67, web 91, server 564
pnpm start:local   # as above
```

**Known issues:**

- **Not yet run with real Ollama models:** do this on your computer.
- **Windows:** child processes are spawned through the shell. This hasn't been tested on Windows.

**Next exact task:**

- **Task 6.6:** the launch check on your computer. Run `pnpm start:local`, `pnpm smoke:chat`, `pnpm eval:retrieval` and `pnpm eval:answers` with the local models, record the real numbers in the README, and tune `SEMANTIC_MIN_SCORE`.

### 2026-12-25 — Task 6.4b: free local models with Ollama

**Goal:** zero-cost answers and search by meaning on the user's own computer (decided in this thread).

**Done:**

- **`apps/server/src/ai/ollama/`:** `client.ts` (HTTP and error mapping), `embeddings.ts` (`/api/embed`, batches of 16, task prefixes, size check) and `chat.ts` (`/api/chat` with the answer JSON schema, temperature 0, cut-off and schema checks, usage).
- **Config:** `EMBEDDING_PROVIDER` and `CHAT_PROVIDER` accept `ollama`, and `OLLAMA_URL`, `OLLAMA_NUM_CTX` and `CHAT_CONTEXT_TOKENS` are new. 768 dimensions are allowed, the answer timeout ceiling is now 15 minutes, and choosing `ollama` with a Claude or Voyage model name fails at startup.
- **Defaults:** `.env.example` now defaults to Ollama with `embeddinggemma` and `gemma4:e4b`, tuned for 16 GB of RAM without a graphics chip. The README setup now includes `ollama pull`.
- **Evaluation:** local models count as free, and the passage budget is configurable throughout the ask path.

**Tests:**

- `test/ai/ollama.test.ts` (9), against a fake Ollama server:
  - batching and prefixes;
  - size mismatch refused;
  - missing model, bad body and unreachable server, with no input leaked;
  - the chat request shape and parsed answer;
  - cut-off, malformed and incomplete replies refused;
  - missing model and Ollama not running;
  - factories.
- `env.test.ts`: Ollama settings and mismatch guards.
- `ask-api.test.ts`: a lower `CHAT_CONTEXT_TOKENS` sends fewer passages.

**Commands run:**

```bash
pnpm format:check && pnpm lint && pnpm typecheck   # clean
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test   # 717 passed: shared 67, web 91, server 559
pnpm build   # ok
```

**Known issues:**

- **No real Ollama run yet.** This environment can't download Ollama models. On your computer, run `ollama pull embeddinggemma` and `ollama pull gemma4:e4b`, then `pnpm smoke:embeddings`, `pnpm smoke:chat` and `pnpm eval:answers`, which is free with local models.
- **Speed is unmeasured.** On a processor, an answer may take a minute or more.
- **Re-index after switching from Voyage:** run `pnpm db:indexes`, then retry items, because the vectors from the two models can't be mixed.

**Next exact task:**

- **Task 6.5 (local version):** one-command local start (a `pnpm start:local` that checks Docker, Ollama and the models, then runs the API, worker and web), plus a first-run guide in the README.

### 2026-12-25 — Task 6.4 (part 1): limits, paging, local-only decision

**Decision in this thread:** Recall runs only on the user's own computer, at zero cost, with free local models served by Ollama. D37 hosting is withdrawn, and Claude and Voyage are replaced by local models in the next task (see DECISIONS).

**Done:**

- **`SIGNUP_ALLOWLIST` and `SIGNUP_OPEN` (D40):** emails or `@domain` entries. The allowlist is checked before anything is stored, and unlisted emails get a 403 "invite-only" message. Unset means open signup. If `NODE_ENV=production`, the API refuses to start with no list unless `SIGNUP_OPEN=true`.
- **`ASK_DAILY_LIMIT` (D41, default 100):** a per-user 24-hour limiter on `/api/ai/ask`, stored in Redis, after the per-minute limit.
- **Ask sidebar paging:** loads 50 conversations at a time, with "Show more" (an infinite query).
- **Docs:** `.env.example`, DECISIONS.

**Tests:**

- `env.test.ts`: parsing, malformed entries reported by position, the production rule.
- `auth.test.ts`: matching and the 403 before signup.
- `ask-api.test.ts`: the daily cap, with each user having their own allowance.
- `ask.test.tsx`: Show more.

**Changed files:**

- `apps/server/src/config/env.ts`, `apps/server/src/modules/auth/auth.routes.ts`, `apps/server/src/modules/conversations/ask.routes.ts`, `apps/server/src/app.ts`
- `apps/web/src/features/ask/askApi.ts`, `apps/web/src/features/ask/AskPage.tsx`
- tests: `env`, `auth`, `ask-api`, `ask.test.tsx`
- `.env.example`, docs: `DECISIONS`, `PHASE6_PLAN`, `PROGRESS`

**Commands run:**

```bash
pnpm format:check && pnpm lint && pnpm typecheck   # clean
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test   # 706 passed: shared 67, web 91, server 548
```

**Next exact task:**

- **Task 6.4b:** Ollama providers for embeddings and answers (structured output, the same citation contract), config, tests with a fake Ollama server, and docs. Model choice depends on the user's RAM.

### 2026-12-25 — Task 6.3: answer evaluation

**Goal:** `pnpm eval:answers`, which measures grounded answers on the evaluation set (PHASE6_PLAN Task 6.3, D39).

**Done:**

- **`apps/server/src/ai/answer.ts`:** `answerQuestion` (retrieve, call the model only with evidence, validate citations), extracted from the ask route, which now calls it. `NO_EVIDENCE_ANSWER` moved with it and is re-exported from the route.
- **`apps/server/src/eval/answers.ts`:** citation scoring, the evaluation runner, the cost estimate built from the real prompts, a summary and the console table. **`eval/pricing.ts`:** list prices with source and date.
- **`apps/server/src/scripts/evalAnswers.ts`** with `--dry-run` and `--yes`, and the `eval:answers` scripts. The shared setup moved to `scripts/lib/evalSetup.ts` and `evalResults.ts`; `evalRetrieval.ts` uses it (same results after the move).
- **Docs:** `eval/README.md`, `docs/AI_SEARCH.md` §10, DECISIONS.

**Dry run** (test chat provider, Atlas Local, test embeddings): 40 questions, no errors. The cost estimate for Claude Opus 5.6 at effort medium is about 150,800 input tokens, $1.40 with short answers and up to $7.00 at the output cap. These are estimates; no real model was called.

**Tests:** `test/eval-answers.test.ts` (5):

- citation scoring;
- pricing, with unknown models returning null;
- a dry run of all 40 questions with no answer text in the report;
- a scripted model with known abstentions and one ChatError, checking every rate, the error count and that the total cost becomes unknown;
- the cost estimate calling no model.

**Changed files:**

- `apps/server/src/ai/answer.ts`, `apps/server/src/eval/answers.ts`, `apps/server/src/eval/pricing.ts` (new)
- `apps/server/src/scripts/evalAnswers.ts`, `apps/server/src/scripts/lib/evalSetup.ts`, `apps/server/src/scripts/lib/evalResults.ts` (new)
- `apps/server/test/eval-answers.test.ts` (new)
- `apps/server/src/modules/conversations/ask.routes.ts`, `apps/server/src/scripts/evalRetrieval.ts`
- `package.json`, `apps/server/package.json`, `eval/README.md`
- docs: `AI_SEARCH`, `DECISIONS`, `PROGRESS`

**Commands run:**

```bash
pnpm format:check && pnpm lint && pnpm typecheck   # clean
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test   # 699 passed: shared 67, web 90, server 542
pnpm build   # ok
pnpm eval:answers --dry-run   # 40 questions, 0 errors
CHAT_PROVIDER=anthropic ANTHROPIC_API_KEY=<fake> pnpm eval:answers </dev/null   # estimate shown, cancelled, no call made
pnpm eval:retrieval   # unchanged after the refactor
```

**Known issues:**

- **No real answer numbers yet.** They need your Anthropic key: run `pnpm eval:answers` on your machine. It costs about $1.40 to $7.00 with Opus 5.6.
- **Citation precision is a lower bound** (see `eval/README.md`).

**Next exact task:**

- **Task 6.4:** fixes from the numbers. That covers a calibrated `SEMANTIC_MIN_SCORE` once your real runs exist, conversation list paging, `ASK_DAILY_LIMIT` (D41) and `SIGNUP_ALLOWLIST` (D40), each with tests.

### 2026-12-25 — Task 6.2: retrieval evaluation

**Goal:** `pnpm eval:retrieval`, which measures search quality on the evaluation set (PHASE6_PLAN Task 6.2).

**Done:**

- **`apps/server/src/eval/metrics.ts`:** Recall@k, reciprocal rank, NDCG@k with binary gains, mean and nearest-rank percentile.
- **`apps/server/src/eval/retrieval.ts`:** indexes the corpus for a throwaway user through the real worker pipeline (PDFs through storage, web pages from a local server through the SSRF-checked fetcher), runs the 40 questions in all three modes with `runSearch`, and reports the metrics, Doc hit@10, latency, per-question ranks and (with a real embedding model) a suggested `SEMANTIC_MIN_SCORE`.
- **`apps/server/src/scripts/evalRetrieval.ts`** and the `eval:retrieval` scripts. It requires `EVAL_MONGODB_URI`, refuses to reuse `MONGODB_URI`, creates the vector index, waits for it to see every chunk and writes JSON to `eval/results/` (git-ignored).
- **Docs:** `eval/README.md`, `docs/AI_SEARCH.md` §10 (as implemented), PHASE6_PLAN result, DECISIONS, `.env.example`.

**First measurement** (Atlas Local, test embeddings, 32 answerable questions, top 10): keyword Recall@5 0.750, Recall@10 0.781, MRR 0.572, NDCG@10 0.622, Doc hit@10 1.000, server p50 23.5 ms and p95 29.4 ms. The semantic and hybrid rows used test embeddings and don't measure real meaning search. All 7 keyword misses found the right document but ranked another passage of it first.

**Tests:**

- `test/eval-metrics.test.ts` (6): perfect, empty, hand-worked partial ranking, a label counted once across chunks, no labels refused, percentiles.
- `test/eval-retrieval.test.ts` (2): the whole corpus indexed through the pipeline, keyword metrics in range, semantic reported unavailable (never faked) on mongodb-memory-server with hybrid falling back for all 40, another user's data untouched, and a second run replacing rather than adding.

**Changed files:**

- `apps/server/src/eval/metrics.ts`, `apps/server/src/eval/retrieval.ts`, `apps/server/src/scripts/evalRetrieval.ts` (new)
- `apps/server/test/eval-metrics.test.ts`, `apps/server/test/eval-retrieval.test.ts` (new)
- `apps/server/src/worker/ingestionProcessor.ts` (comment only)
- `package.json`, `apps/server/package.json`, `.gitignore`, `.env.example`, `eval/README.md`
- docs: `AI_SEARCH`, `PHASE6_PLAN`, `DECISIONS`, `PROGRESS`

**Commands run:**

```bash
pnpm format:check && pnpm lint && pnpm typecheck   # clean
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test   # 694 passed: shared 67, web 90, server 537
pnpm build   # server and web built
EVAL_MONGODB_URI=mongodb://127.0.0.1:27017/recall_eval?directConnection=true pnpm eval:retrieval   # 3 runs, identical metrics
```

**Known issues:**

- **No real meaning-search numbers yet.** This environment has no Voyage key. Run `pnpm eval:retrieval` with your key for the real semantic and hybrid rows and a calibrated `SEMANTIC_MIN_SCORE`.
- **Rough numbers.** With 32 answerable questions, one question moves Recall by about 0.03.

**Next exact task:**

- **Task 6.3:** `pnpm eval:answers`. It runs every question through the ask logic, scores citation precision and recall and the insufficient-evidence rate, and reports real token usage and cost. It shows the estimated cost and asks before calling the model (D39), and has a dry run with the test chat provider.

### 2026-12-25 — Task 6.1: evaluation set

**Goal:** a labelled evaluation set that uses all three item types (PHASE6_PLAN Task 6.1, D38).

**Done:**

- **`eval/corpus/`:** 27 MDN Web Docs pages (CC BY-SA 2.5, pinned commit) on HTTP, web security and browser APIs: 18 notes, 7 HTML pages and 2 PDFs (11 pages each). It also has `manifest.json` and `ATTRIBUTION.md`.
- **`eval/queries.json`:** 32 answerable questions with anchor-phrase labels (two have relevant passages in two documents), and 8 questions the corpus doesn't answer. Each of those was checked by searching the corpus for its key term.
- **`scripts/build-eval-corpus.py`:** a deterministic rebuild (the same PDF bytes on every run).
- **`apps/server/src/eval/dataset.ts`:** schemas, a loader, extraction with the worker's own extractors, and anchor matching.
- **Also:** `eval/README.md`, and `.prettierignore` now skips the corpus.

**Tests:** `test/eval-dataset.test.ts` (5) covers ids and the question mix, attribution of every source, real extraction of all 27 documents, every anchor exactly once in its document and whole in a chunk, and whitespace-insensitive matching.

**Changed files:**

- `eval/` (new)
- `scripts/build-eval-corpus.py` (new)
- `apps/server/src/eval/dataset.ts` and `apps/server/test/eval-dataset.test.ts` (new)
- `.prettierignore`
- docs: `PHASE6_PLAN`, `DECISIONS`, `PROGRESS`

**Commands run:**

```bash
python3 -I scripts/build-eval-corpus.py /tmp/mdn-raw   # 27 documents, deterministic
pnpm format:check && pnpm lint && pnpm typecheck   # clean
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test   # 686 passed: shared 67, web 90, server 529
```

**Known issues:**

- **Rough numbers.** With 40 questions, the metrics are only rough.
- **Same author.** The labels were written by the same assistant that built Recall (see `eval/README.md`).

**Next exact task:**

- **Task 6.2:** `pnpm eval:retrieval`. That covers metric functions with unit tests, ingesting the corpus into a throwaway user, running all three modes, and reporting Recall@5, Recall@10, MRR, NDCG@10 and latency.

### 2026-12-25 — Task 5.6: Week 5 checkpoint

**Goal:** verify Week 5 on a fresh clone, add the scripts that need your keys, and propose Week 6.

**Done:**

- **`pnpm smoke:chat`** (`src/scripts/chatSmoke.ts`, `src/scripts/lib/chatSmoke.ts`) makes two real calls with fixed sources and prints only model, time, tokens and check results.
- **`pnpm calibrate:semantic`** (`src/scripts/calibrateSemantic.ts`, `src/scripts/lib/calibration.ts`) suggests `SEMANTIC_MIN_SCORE`.
- **Fresh-clone checkpoint:** recorded in PHASE5_PLAN with the evidence for each exit criterion.
- **`docs/PHASE6_PLAN.md`:** the Week 6 plan, with D37–D42 waiting for approval.
- **Doc fix:** the PHASE5_PLAN env table showed the old 2,000 output-token default (now 8,000).

**Tests:** `test/scripts.test.ts` (6) covers cosine, the Atlas score, the suggestion when separated and when overlapping, empty input, the smoke checks on the test provider, and a scripted good and bad model.

**Commands run** (fresh clone at `ec41980`):

```bash
pnpm install --frozen-lockfile && pnpm format:check && pnpm lint && pnpm typecheck && pnpm build   # clean
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test   # 681 passed: shared 67, web 90, server 524
node /tmp/e2e55/run.cjs   # 18/18 (Ask)
node /tmp/e2e46/run.cjs   # 14/14 (Week 4 search, rerun)
npx tsx src/scripts/chatSmoke.ts   # with CHAT_PROVIDER=test: OK; with anthropic and no key: clear CHAT_NOT_CONFIGURED
```

**Changed files:**

- `apps/server/src/scripts/{chatSmoke.ts, calibrateSemantic.ts, lib/chatSmoke.ts, lib/calibration.ts}` (new), `apps/server/test/scripts.test.ts` (new)
- `apps/server/package.json`, `package.json`
- docs: `PHASE5_PLAN`, `PHASE6_PLAN` (new), `DECISIONS`, `PROGRESS`

**Known issues:**

- **Not yet run with real keys.** Real Claude and Voyage haven't been exercised from here (no keys in this environment). You run `pnpm smoke:chat` and `pnpm calibrate:semantic` locally.
- **`SEMANTIC_MIN_SCORE` is unset** until you run the calibration.

**Next exact task:**

- **Approve or change D37–D42,** then start Task 6.1, the evaluation corpus and labelled queries.

### 2026-12-25 — Task 5.5: Ask UI

**Goal:** the Ask screen (PHASE5_PLAN Task 5.5).

**Done:**

- **New `apps/web/src/features/ask/`:**
  - `askApi.ts`: conversation list and detail queries, plus ask, rename and delete mutations. Ask is never retried automatically, and a success appends the turn to the cached conversation.
  - `AnswerText.tsx`: `[n]` markers become accessible links to the cited passage.
  - `AskPage.tsx`:
    - conversation list;
    - new conversation, with whole-library or one-item scope;
    - thread with a distinct "Not enough evidence in your library" state and a Sources list with excerpts;
    - pending state;
    - errors that keep the question, with Try again where it can help;
    - inline rename and delete with a confirmation.
- **Routes and nav:** `/ask` and `/ask/:id` added, plus an "Ask" nav link. The header now wraps on narrow screens.
- **Item page:** an "Ask a question about this item" link for Ready items, and "← Back to conversation" when opened from a citation.

**Tests:** `ask.test.tsx` (9) covers:

- the empty state;
- asking with the pending state and navigation;
- citation links, with unknown markers kept as text;
- one-item scope, failure keeping the question, Try again and clearing the scope;
- no retry when the service isn't set up;
- the no-evidence state;
- a follow-up;
- rename and delete with focus on Cancel;
- a missing conversation;
- the item page links.

**Browser run** (Playwright against the real API and worker, test chat provider, Atlas Local): 18 of 18 checks passed. They cover:

- the empty list;
- an answer with citation links and no raw `[S1]` markers;
- the sidebar;
- a follow-up;
- citation to passage and back;
- no evidence with an empty library;
- a scoped answer citing only that item;
- rename and delete;
- another user getting "not found" and finding none of the first user's passages;
- mobile with no overflow.

The first run found the header overflowing at 390 px once "Ask" was added. That's fixed and re-run. The API log held no question text.

Screenshots: `23-ask-empty.png`, `24-ask-answer.png`, `25-ask-no-evidence.png`, `26-ask-mobile.png`.

**Changed files:**

- `apps/web/src/features/ask/{askApi.ts, AnswerText.tsx, AskPage.tsx, ask.test.tsx}` (new)
- `apps/web/src/app/{routes.tsx, AppShell.tsx}`
- `apps/web/src/features/library/DocumentPage.tsx`
- docs: `DECISIONS`, `PHASE5_PLAN`, `PROGRESS`

**Commands run:**

```bash
pnpm format:check && pnpm lint && pnpm typecheck && pnpm --filter @recall/web build   # clean
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test   # 675 passed: shared 67, web 90, server 518
```

**Known issues:**

- **Unrelated questions still reach the model.** Until `SEMANTIC_MIN_SCORE` is calibrated, any non-empty library returns its nearest passages, so the model is still called (see DECISIONS).
- **Only 50 conversations in the list.** The list shows the 50 most recent, with no paging yet.

**Next exact task:**

- **Task 5.6:** Week 5 verification. That covers the `pnpm smoke:chat` script for a real Claude call, a `SEMANTIC_MIN_SCORE` calibration script with real Voyage embeddings, an end-to-end check, and the Week 6 plan.

### 2026-12-25 — Task 5.4: ask endpoint

**Goal:** `POST /ai/ask`, answering from the user's own library with server-validated citations (PHASE5_PLAN flow, D31, D35, D36).

**Done:**

- **New `apps/server/src/modules/conversations/ask.routes.ts`:**
  - auth, then a rate limit of 20 per user per minute;
  - ownership of the conversation and the item (404 otherwise);
  - a 200-message cap, reserved atomically;
  - retrieval through `retrieveContext`, with the last 6 turns as history;
  - no model call when there's no evidence;
  - provider errors mapped to safe messages, with nothing saved;
  - the conversation and both messages saved after a successful answer, with model and usage;
  - logs carry counts and timings only.
- **New `apps/server/src/ai/citations.ts`:** `resolveCitations` keeps only supplied ids, renumbers them `[n]` by first use, strips unknown markers and builds excerpts.
- **Wiring:** `app.ts` gains a `chat` dependency and mounts `/api/ai/ask`. `api.ts` creates the chat provider and initialises the conversation indexes.
- **Shared:** `askRequestSchema`, `askResponseSchema` and the `ANSWER_REFUSED` error code.

**Tests:**

- `test/ask-api.test.ts` (12) covers:
  - auth and validation;
  - a new conversation with saved messages, and no ids or emails sent to the model;
  - a follow-up with history;
  - one-item scope;
  - no-evidence without calling the model;
  - invented ids dropped;
  - no valid citation marked insufficient;
  - three provider errors mapped, with nothing saved;
  - isolation;
  - the message cap;
  - the prompt-injection passage;
  - the rate limit.
- `test/ai/citations.test.ts` (5).
- Shared: `askRequestSchema` (1).

**Changed files:**

- server: `apps/server/src/{ai/citations.ts, modules/conversations/ask.routes.ts}` (new), `apps/server/src/{app.ts, api.ts}`, `apps/server/test/helpers/app.ts`
- tests: `apps/server/test/{ask-api.test.ts, ai/citations.test.ts}` (new)
- shared: `packages/shared/src/{errors.ts, schemas/conversations.ts, schemas/conversations.test.ts}`
- docs: `API_SPEC`, `DECISIONS`, `PHASE5_PLAN`, `PROGRESS`

**Commands run:**

```bash
pnpm format:check && pnpm lint && pnpm typecheck   # clean
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test   # 666 passed: shared 67, web 81, server 518
```

**Known issues:**

- **Not tested with real Claude.** Answers were tested with the test and scripted providers. A real call is checked by `pnpm smoke:chat` in Task 5.6 on your machine.
- **Failed questions aren't kept.** When the answer service is down, the question isn't saved (see DECISIONS).

**Next exact task:**

- **Task 5.5:** the Ask UI. That covers the conversation list, the ask box with whole-library or one-item scope, answers with clickable `[n]` citations that open the passage, a distinct insufficient-evidence state, error states and the mobile layout.

### 2026-12-25 — Task 5.3: retrieval and prompt

**Goal:** build the context for one question from the user's library, and the grounded-answer prompt (AI_SEARCH §9, D32, D33).

**Done:**

- **New `apps/server/src/ai/context.ts`:**
  - `retrieveContext` runs hybrid search (top 8), optionally scoped to one document;
  - `fitToBudget` keeps whole passages in rank order within about 6,000 tokens;
  - passages are labelled S1..Sn with title, type, pages and full text;
  - it reports when meaning search couldn't run.
- **New `apps/server/src/ai/prompt.ts`:**
  - a fixed `SYSTEM_PROMPT`;
  - `formatSources`, which escapes text and attributes;
  - `buildChatInput`, which adds the last 6 turns, alternating and starting with the user, then the sources, the citable ids and the question.
- **Search changes:**
  - `search/service.ts` gains `runSearchWithText`, and `runSearch` is unchanged for `/search`;
  - `search/keyword.ts` and `search/semantic.ts` gain a server-only `documentId` filter;
  - `createSemanticSearch` gains `minScore` (D33).
- **Wiring and config:** `config/env.ts` and `api.ts` add `SEMANTIC_MIN_SCORE` (0–1, unset by default). `.env.example` is updated.
- **Test chat provider:** now reads `<source id>` elements.

**Tests:** 12 new, plus new assertions in existing tests.

- `test/ai/context.test.ts` (11) covers:
  - budget order, edges and the estimate;
  - S1..Sn labels, titles and full text;
  - another user's passages excluded;
  - document scope;
  - no sources when nothing matches;
  - fusion with meaning-search hits;
  - another user's hits from a faulty retriever dropped;
  - every §9 rule present in the prompt;
  - escaping that stops a passage forging `<source id="S9">`;
  - turn shape and history trimming.
- `test/semantic-search.test.ts` (+1 on Atlas Local): the minimum score; and the `documentId` filter, added to the existing filter test.
- `test/env.test.ts`: `SEMANTIC_MIN_SCORE` parsing and bounds.

**Changed files:**

- `apps/server/src/ai/{context.ts, prompt.ts}` (new), `apps/server/src/ai/chat/testProvider.ts`
- `apps/server/src/search/{service,keyword,semantic}.ts`
- `apps/server/src/{config/env.ts, api.ts}`
- tests: `apps/server/test/ai/{context.test.ts (new), chat.test.ts}`, `apps/server/test/{semantic-search,env}.test.ts`
- config: `.env.example`
- docs: `AI_SEARCH`, `DECISIONS`, `PHASE5_PLAN`, `PROGRESS`

**Commands run:**

```bash
pnpm format:check && pnpm lint && pnpm typecheck   # clean, 0 problems, Done
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test   # 648 passed: shared 66, web 81, server 501
```

**Known issues:**

- **`SEMANTIC_MIN_SCORE` isn't calibrated.** It needs real Voyage embeddings; the calibration script ships with Task 5.6.

**Next exact task:**

- **Task 5.4:** `POST /ai/ask`. That covers validation, ownership, the rate limit, retrieval, skipping the model when there's no evidence, the provider call, citation validation and saving, plus the prompt-injection test.

### 2026-12-25 — Task 5.2: chat provider

**Goal:** a provider-agnostic `ChatProvider`, with a Claude adapter that returns structured, schema-checked answers, a deterministic test provider, and validated env vars.

**Done:**

- **New `apps/server/src/ai/chat/`:**
  - `types.ts`: the interface, the answer schema `{ answer, citationIds, insufficientEvidence }`, and `ChatError` with fixed user messages.
  - `anthropic.ts`: one `beta.messages.parse` request with structured output, effort, `fallbacks: "default"`, a timeout and 2 SDK retries. It accepts only `end_turn` with valid output, and maps every error and stop reason (see DECISIONS).
  - `testProvider.ts`: cites the `[S1]`-style labels it is given and reports insufficient evidence when there are none.
  - `index.ts`: `createChatProvider`. Without a key the API still starts, and questions get `CHAT_NOT_CONFIGURED`.
- **`config/env.ts` (API only):**
  - `CHAT_PROVIDER` (`anthropic` or `test`; `test` is refused in production);
  - `CHAT_MODEL` (`claude-opus-5-6`);
  - `CHAT_EFFORT` (`medium`);
  - `CHAT_MAX_OUTPUT_TOKENS` (8000);
  - `CHAT_TIMEOUT_MS` (60000);
  - `ANTHROPIC_API_KEY`.
- **Also:** `.env.example` updated. Not wired into routes yet; that happens in Task 5.4.

**Tests:** 17 new.

- `test/ai/chat.test.ts` (16) covers:
  - the exact wire request (model, max_tokens, `fallbacks`, the beta header, effort, the JSON schema's required keys, and no sampling or thinking fields);
  - the bearer key;
  - the model reported after a fallback;
  - refusal, max_tokens, schema_enforcement_failed and pause_turn are never used;
  - output that doesn't match the schema;
  - HTTP 400, 401, 403, 429 and 529 each mapped, with no upstream text or key in messages;
  - network errors;
  - the unconfigured provider;
  - the factory;
  - the test provider.
- `test/env.test.ts` (+1): validation, and the production refusal of `test`.
- Everything runs on a fake `fetch`, with no network.

**Changed files:**

- `apps/server/src/ai/chat/{types,anthropic,testProvider,index}.ts` (new)
- `apps/server/src/config/env.ts`
- tests: `apps/server/test/ai/chat.test.ts` (new), `apps/server/test/env.test.ts`
- dependencies: `apps/server/package.json` (`@anthropic-ai/sdk` 1.25.0), `pnpm-lock.yaml` (with `pnpm dedupe`)
- config: `.env.example`
- docs: `DECISIONS`, `PHASE5_PLAN`, `PROGRESS`

**Commands run:**

```bash
pnpm --filter @recall/server add @anthropic-ai/sdk@1.25.0
pnpm typecheck      # web failed (jest-dom matchers missing) after the install; fixed with `pnpm dedupe`, then 3 packages: Done
pnpm format:check   # clean
pnpm lint           # 0 problems (after typing an SDK status field)
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test   # shared 66, web 81, server 489: 636/636
```

**Known issues:**

- **No real Claude call yet.** One will happen through `pnpm smoke:chat` (Task 5.6), which needs your key.

**Next exact task:**

- **Task 5.3:** retrieval and context. That covers `ai/context.ts` (hybrid top 8, document scope, a 6,000-token budget, S1..Sn labels) and `ai/prompt.ts` (the AI_SEARCH §9 rules, with passages as untrusted data).

### 2026-12-25 — Task 5.1: conversations

**Goal:** store conversations and messages, with an owner-only conversation API, ready for `POST /ai/ask` in Task 5.4.

**Done:**

- **New `packages/shared/src/schemas/conversations.ts`:**
  - citation, message, conversation summary and detail schemas;
  - the list query and rename input;
  - limits (title 120, question 2,000, 200 messages per conversation);
  - `titleFromQuestion`.
- **New `apps/server/src/modules/conversations/conversation.model.ts`:** `Conversation` and `Message` models with indexes, plus mappers that never expose `userId`, `model` or `usage`.
- **New `conversation.routes.ts`:**
  - list (paged, filtered by document);
  - read with messages;
  - rename;
  - delete (messages first).
  - Every query filters on the session's `userId`. Mounted at `/api/ai/conversations`.
- **`scripts/dbIndexes.ts`:** creates the new indexes.
- **Docs:** DATABASE §5 and API_SPEC §6.1 ("as implemented"), and the approval record in DECISIONS.

**Tests:** 17 new.

- `test/conversations-api.test.ts` (12) covers:
  - sign-in required;
  - list order, paging and the document filter;
  - query validation;
  - detail with ordered messages and citations;
  - no internal fields in responses;
  - the same 404 for another user's, missing and malformed ids;
  - messages planted under another user aren't returned;
  - rename with validation, including another user's conversation;
  - the Origin check;
  - delete cascades to its own messages only.
- `packages/shared/src/schemas/conversations.test.ts` (5).

**Changed files:**

- `packages/shared/src/{index.ts, schemas/conversations.ts (new), schemas/conversations.test.ts (new)}`
- `apps/server/src/{app.ts, scripts/dbIndexes.ts, modules/conversations/conversation.model.ts (new), modules/conversations/conversation.routes.ts (new)}`
- `apps/server/test/conversations-api.test.ts` (new)
- docs: `API_SPEC`, `DATABASE`, `DECISIONS`, `PHASE5_PLAN`, `PROGRESS`

**Commands run:**

```bash
pnpm format:check   # clean
pnpm lint           # 0 problems (after typing two test helpers and replacing Mongoose's deprecated `new: true`)
pnpm typecheck      # 3 packages: Done
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
# shared 66, web 81, server 472: 619/619. The first run failed in 7 server files because Redis
# and Docker had stopped overnight; I restarted them and re-ran the whole suite.
```

**Known issues:** none.

**Next exact task:**

- **Task 5.2:** the chat provider. That's the `ChatProvider` interface, the Anthropic adapter with structured output, the test provider, and the env vars.

### 2026-12-24 — Task 4.7: Week 4 checkpoint and Week 5 plan

**Goal:** check every Week 4 exit criterion on a fresh clone, measure search latency, and propose Week 5.

**Done:**

- **Fresh clone of `main` at `cef428f`:** format, lint and typecheck clean; tests 602/602 (shared 61, web 81, server 460); both builds succeed.
- **Browser run on that clone:** 14 of 14 checks passed. They cover ingestion, the three modes, filters, the passage view, the empty state, isolation between users and the mobile layout.
- **Latency sample:** 200 notes and 355 chunks, 17 queries per mode, using test embeddings.
  - keyword: server p50 17.2 ms, p95 21.5 ms
  - semantic: p50 10.1 ms, p95 13.1 ms
  - hybrid: p50 16.7 ms, p95 19.9 ms
  - Wall-clock times and the limits of the sample are in PHASE4_PLAN.
- **`docs/PHASE5_PLAN.md`:** grounded answers with citations, tasks 5.1–5.6, and decisions D30–D36. These include the chat model and its cost per question (from list prices), the citation format, the context budget, and a minimum similarity score for meaning search.

**Changed files:** `docs/PHASE4_PLAN.md` (status and checkpoint), `docs/PHASE5_PLAN.md` (new), `docs/DECISIONS.md`, `docs/PROGRESS.md`. No code changes.

**Commands run:**

```bash
git clone … && pnpm install --frozen-lockfile
pnpm format:check && pnpm lint && pnpm typecheck
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test   # 602/602
pnpm build
# API, worker and web from the clone with EMBEDDING_PROVIDER=test, then the Playwright checks (14/14) and the latency script
```

**Known issues:**

- **D33:** unrelated passages in meaning search (see PHASE5_PLAN).
- **Not yet checked on your machine:** the real Voyage embeddings and fetching public websites (from Week 3).

**Next exact task:**

- **Task 5.1:** the conversation and message models and the conversation API, once PHASE5_PLAN is approved.

### 2026-12-24 — Task 4.6: search UI

**Goal:** a `/search` page with a query box, a mode switch, filters, result cards and the passage view at `/library/:id?chunk=…`, with loading, empty, error and degraded states.

**Done:**

- **New `apps/web/src/features/search/`:**
  - `searchApi.ts`: URL ↔ request parsing with the shared schemas, so invalid values are dropped. `useSearch` keeps the previous results while loading and doesn't retry 400, 401, 403, 404, 429 or 503. `usePassage` fetches the passage.
  - `Highlighted.tsx` renders snippet offsets as `<mark>` over plain text, ignoring bad ranges. Also the page labels.
  - `SearchPage.tsx` covers:
    - the search and tag fields;
    - the Hybrid, Keyword and Meaning radio group (hybrid by default);
    - the Type and Collection filters (all of it in the URL);
    - result cards with title, type, pages, "Matched by keyword #n, meaning #m" and the highlighted snippet;
    - the count and measured time;
    - states: idle, loading, empty with suggestions, error with Try again, rate-limited (shown, not retried), semantic 503 with "Search by keyword instead", "keyword matches only" with the server's reason, and the capped-candidates note.
  - `MatchedPassage.tsx` appears on the item page when `?chunk=` is a valid id. It's focused and scrolled into view, and explains when the passage no longer exists.
- **Item page:** "Back to search results" returns to the exact search the user came from (router state, `/search` paths only).
- **Navigation and styles:** a "Search" link in the main nav, and a `--color-highlight` token.

**Tests:** `apps/web/src/features/search/search.test.tsx` (14 new) covers:

- URL parsing;
- no search without a query;
- the full search, with highlights, the URL and the request body;
- mode and filter changes reaching the API;
- the empty, degraded, 503-with-keyword-fallback, 429-without-retry and loading states;
- snippet HTML is never rendered;
- opening a result focuses the passage, and the back link returns;
- a stale passage shows a 404 message;
- a malformed chunk id is ignored, with no request made;
- the nav link.

**Browser run** (Playwright against the real API, worker, Atlas Local and Redis, with `EMBEDDING_PROVIDER=test`). These all passed:

- 4 items (3 notes and a PDF) reached Ready;
- the hybrid top result is the right note, with highlights, both ranks and no degraded notice;
- opening it focuses the passage, and the back link restores the search;
- keyword mode only matches passages that contain the word;
- the type filter shows the PDF with "Pages 1–3";
- semantic mode returns results;
- the empty state shows;
- a second user sees none of the first user's passages;
- no horizontal overflow at 390 px.

Screenshots: `screenshots/19-search-hybrid.png`, `20-matched-passage.png`, `21-search-empty.png`, `22-search-mobile.png`.

**Changed files:**

- `apps/web/src/features/search/{searchApi.ts, Highlighted.tsx, SearchPage.tsx, MatchedPassage.tsx, search.test.tsx}` (new)
- `apps/web/src/{app/routes.tsx, app/AppShell.tsx, features/library/DocumentPage.tsx, styles/index.css, test/setup.ts}`
- docs: `PROGRESS`, `PHASE4_PLAN`

**Commands run:**

```bash
pnpm format:check   # clean
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
pnpm --filter @recall/web test   # 81/81 (67 existing + 14 new)
# Server code is unchanged since Task 4.5's full run (588/588), so I didn't re-run the server suite.
```

**Known issues:**

- **Unrelated passages in hybrid results.** Meaning search always returns the nearest passages, even when none are really related. With a small library, hybrid results can include them below the real matches (the screenshot shows "Sourdough" for "rank fusion"; test embeddings make this worse than real ones would). A minimum similarity for the semantic list would fix this. I didn't add one without your say, because the threshold depends on the model; it's proposed for the Week 4 check.
- **Radio switch lag.** The mode radio button switches one frame after the URL updates (React Router's transition). I saw no flicker by eye. The browser script waits for the URL instead.

**Next exact task:**

- **Task 4.7:** Week 4 verification on a fresh clone, a measured latency sample, and the Week 5 plan for approval.

### 2026-12-24 — Task 4.5: search API

**Goal:** `POST /search` with keyword, semantic and hybrid modes, filters, honest degradation (D27), rate limiting and timings. Also `GET /documents/:id/chunks/:chunkId` for the passage view.

**Done:**

- **New `packages/shared/src/schemas/search.ts`:** request, result, response and passage schemas. The shared `ERROR_CODES` gains `SERVICE_UNAVAILABLE`.
- **New `apps/server/src/search/service.ts`:**
  - `runSearch` handles each mode, with hybrid running both retrievers concurrently into `fuseRrf`;
  - degraded hybrid output, and `SearchUnavailableError` for semantic mode;
  - hydration loads chunks and titles again by `userId`, drops anything no longer live, then applies the per-document cap and builds snippets;
  - timings and a log line without the query text.
- **New `apps/server/src/modules/search/search.routes.ts`:** validation, auth, 60 per user per minute, and mapping 503.
- **`document.routes.ts`:** new `GET /:id/chunks/:chunkId`.
- **Wiring:** `app.ts` and `api.ts` connect `createSemanticSearch` to the configured embedding provider. A missing key degrades semantic search and doesn't stop the API. The test helper uses the real semantic search, which reports "unsupported" on mongodb-memory-server.
- **Docs:** API_SPEC §5 "As implemented" and §9.

**Tests:** `apps/server/test/search-api.test.ts` (22 new).

- **Access:** auth required, and 9 validation cases including an unknown `userId` field.
- **Keyword mode:** ranking, titles, highlighted snippets and timings; filters and `topK`; another user's library is never searched.
- **When semantic search is unavailable:** `semantic` mode answers 503 with the reason, and `hybrid` returns keyword results marked degraded.
- **Hybrid fusion:** RRF order and ranks with an injected semantic retriever.
- **Defence in depth:** a retriever that returns another user's chunk shows nothing.
- **Per-document cap:** 3 per document.
- **Logging:** the log never contains the query text.
- **Rate limit:** 60 then 429, counted per user.
- **Passage endpoint:** 200 for your own; the same 404 for another user's, the wrong document, a bad id, a missing chunk or a retired chunk.

**Changed files:**

- `packages/shared/src/{errors.ts, index.ts, schemas/search.ts (new)}`
- `apps/server/src/{app.ts, api.ts, search/service.ts (new), modules/search/search.routes.ts (new), modules/documents/document.routes.ts}`
- tests: `test/helpers/app.ts`, `test/search-api.test.ts` (new)
- docs: `API_SPEC`, `DECISIONS`, `PHASE4_PLAN`, `PROGRESS`

**Commands run:**

```bash
pnpm format:check   # clean
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                    # shared 61, web 67, server 460: 588/588 passed
                    # Lint then flagged one `any` in a test assertion; after typing it, that file was re-run: 22/22
```

**Known issues:**

- **No real-Atlas hybrid test yet.** Fusion is tested with an injected retriever, and the real `$vectorSearch` path is covered by Task 4.4's tests. Task 4.7's browser run uses Atlas Local end to end.

**Next exact task:**

- **Task 4.6:** search UI. That's the `/search` page with a mode switch, filters and result cards with highlights; the passage view at `/library/:id?chunk=…`; and loading, empty, error and degraded states.

### 2026-12-24 — Task 4.4: semantic retrieval

**Goal:** vector search over the user's live chunks with filters, a query-vector cache (D26), and clear reasons when it can't run (D27).

**Done:**

- **New `search/semantic.ts`:**
  - `createSemanticSearch({ embeddings, cache, connection })` returns `semanticSearch(userId, query, { filters, limit })`, which gives `{ hits: [{ chunkId, documentId, score }], cachedQueryVector }`.
  - `vectorFilter` scopes to the user, `live` and `embeddingModel`, plus type, tags (one `$eq` each) and collection.
  - `SemanticUnavailableError` carries a reason (`unsupported`, `missing`, `outdated` or `building`) and a user-safe message.
- **New `search/queryCache.ts`:** `QueryVectorCache` is an LRU with 500 entries and a 1-hour TTL, keyed by model and normalised query, storing frozen copies.
- **`db/vectorIndex.ts`:**
  - `embeddingModel` is added as a filter field;
  - `vectorIndexState()` reports the index state;
  - `isVectorSearchUnsupported` is exported.
- **Docs:** AI_SEARCH "As implemented" notes, DATABASE and DECISIONS.

**Tests:**

- **`test/semantic-search.test.ts` (10 new, against Atlas Local):**
  - nearest-first results with scores;
  - another user's identical vector, a retired version and another model's vector are never returned;
  - type, all-tags and collection filters, and the limit;
  - cache reuse with no second embedding call;
  - an empty query makes no call;
  - a missing key is passed on;
  - errors for an outdated index (wrong dimensions), a missing index, and plain MongoDB;
  - `vectorFilter` shape.
- **`test/query-cache.test.ts` (5 new):** LRU order, TTL, model separation and whitespace, frozen copies, validation.
- **`test/vector-index.test.ts`:** the definition includes `embeddingModel`.

**Changed files:**

- `apps/server/src/{db/vectorIndex.ts, search/semantic.ts (new), search/queryCache.ts (new)}`
- tests: `semantic-search.test.ts` (new), `query-cache.test.ts` (new), `vector-index.test.ts`
- docs: `AI_SEARCH`, `DATABASE`, `DECISIONS`, `PHASE4_PLAN`, `PROGRESS`

**Commands run:**

```bash
pnpm format:check   # clean
pnpm lint           # 0 problems (one type-only import auto-fixed)
pnpm typecheck      # 3 packages: Done
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                    # shared 61, web 67, server 438: 566/566 passed
                    # The first typecheck flagged a test helper type (exactOptionalPropertyTypes);
                    # after the fix, that file was re-run: 10/10
```

**Known issues:**

- **Run `pnpm db:indexes` again after this lands** (the new `embeddingModel` filter field). It recreates the vector index, and chunks don't change.
- **Semantic quality with real Voyage embeddings is still unverified** (it needs the user's key), so the tests use fixed vectors.

**Next exact task:**

- **Task 4.5:** `POST /search`. That's shared Zod schemas, keyword, semantic and hybrid modes using `fuseRrf` and `capPerDocument`, snippets, the degraded hybrid response (D27), a rate limit, timings, and `GET /documents/:id/chunks/:chunkId`.

### 2026-12-24 — Task 4.3: keyword retrieval from MongoDB

**Goal:** BM25 over the user's real stored chunks, with filters, and only ever live versions of their own items (D21, D24).

**Done:**

- **Chunks gain `live`** (default `false`).
  - The worker hands it over right after the swap: old version off, then new version on, with tags and collections copied in the same update.
  - The index `{ userId, live, "terms.t" }` replaces `{ userId, "terms.t" }`.
  - The vector index gains a `live` filter field.
- **New `modules/chunks/liveFlags.ts`:** `repairLiveFlags()` backfills and repairs flags from each document's `indexedVersion`, and turns off orphans.
- **`pnpm db:indexes`:**
  - `syncIndexes` for chunks drops the old index;
  - it then runs `repairLiveFlags`;
  - the vector index is recreated with `live`.
- **New `search/keyword.ts`:**
  - `chunkFilter(userId, filters)`, shared by every mode: `live: true`, any of the types, all of the tags, one collection;
  - `keywordSearch(userId, query, { filters, limit, maxCandidates = 5000 })`;
  - document frequency is counted over the user's whole live library, with `N` and `avgdl` from `CorpusStats`;
  - candidates project only the query terms, scored with `rankBm25`;
  - it returns `{ hits, terms, capped, candidates }`.

**Tests:**

- **`test/keyword-search.test.ts` (7 new; real worker on real notes):**
  - ranking and matched terms;
  - user isolation, including that another user's library doesn't change scores;
  - non-live chunks ignored;
  - type, tag (all), collection filters, with IDF unchanged by filters;
  - the candidate cap is reported;
  - empty or stop-word queries and an empty library;
  - operator-looking query text treated as words.
- **`test/ingestion-pipeline.test.ts` (+2):** exactly one version live, with handover at the swap; `repairLiveFlags` (missing flags, stray versions, orphans) is idempotent.
- **`test/vector-index.test.ts`:** the definition now includes `live`.

**Changed files:**

- `apps/server/src/{modules/chunks/{chunk.model,liveFlags (new)}.ts, worker/ingestionProcessor.ts, db/vectorIndex.ts, scripts/dbIndexes.ts, search/keyword.ts (new)}`
- tests: `keyword-search.test.ts` (new), `ingestion-pipeline.test.ts`, `vector-index.test.ts`
- docs: `DATABASE`, `DECISIONS`, `PHASE4_PLAN`, `PROGRESS`

**Commands run:**

```bash
pnpm format:check   # clean
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                    # shared 61, web 67, server 423: 551/551 passed
# Atlas Local, a database with the old index and a chunk with no live flag:
MONGODB_URI=mongodb://127.0.0.1:27017/recall-idx43?directConnection=true REDIS_URL=redis://127.0.0.1:6379 pnpm db:indexes
                    # dropped ["userId_1_terms.t_1"]; created userId_1_live_1_terms.t_1;
                    # vector index filter paths now include "live"
```

**Known issues:**

- **Existing environments must run `pnpm db:indexes` once** after this lands, to get the new indexes and backfill the flags.

**Next exact task:**

- **Task 4.4:** semantic retrieval. That's `embedQuery`, then `$vectorSearch` with `chunkFilter`, an in-process query-vector LRU (D26), and clear outcomes when vector search or the key is missing (D27).

### 2026-12-24 — Task 4.2: RRF fusion and snippets

**Goal:** combine keyword and semantic rankings (D25), and build safe highlighted snippets (D28).

**Done:**

- **`apps/server/src/search/rrf.ts`:** `fuseRrf` (`k = 60`, chunk-id dedupe, deterministic ties, `ranks` per list), plus `capPerDocument` (at most 3 per document) for all modes.
- **`apps/server/src/search/snippet.ts`:** `buildSnippet(text, matchedTerms, maxChars = 240)`, which returns `{ text, highlights, truncatedStart, truncatedEnd }`.
- **`ingestion/text/tokenize.ts`:** now exports `WORD_PATTERN` and `normalizeWord`. Snippets map tokens back to positions with the same normalisation as `tokenize`, and a test checks that the two agree.
- **`docs/AI_SEARCH.md`:** "As implemented" notes for RRF and snippets.

**Tests:** `apps/server/test/rrf-snippet.test.ts` (21 new).

- **RRF:**
  - the exact formula;
  - one list, both lists, different ranks;
  - empty lists and no lists;
  - ties, duplicates within a list, and the effect of `k`;
  - the per-document cap, then the limit;
  - invalid options.
- **Snippets:**
  - short text;
  - matches at the start, middle and end, with no cut words;
  - the window with the most distinct terms wins;
  - case, apostrophes and stop words handled like the index;
  - no partial-word highlights;
  - no matches;
  - emoji and surrogate pairs;
  - markup returned as plain text;
  - invalid width.

**Changed files:**

- `apps/server/src/search/{rrf,snippet}.ts` (new), `apps/server/src/ingestion/text/{tokenize,index}.ts`
- `apps/server/test/rrf-snippet.test.ts` (new)
- docs: `AI_SEARCH`, `PHASE4_PLAN`, `PROGRESS`

**Commands run:**

```bash
pnpm format:check   # clean
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                    # shared 61, web 67, server 414: 542/542 passed
                    # The first lint and typecheck run flagged String#isWellFormed (ES2024) in a test;
                    # it was replaced by a regex check and that file re-run: 21/21
```

**Known issues:**

- None. (PR #24, which this was built on, has merged.)

**Next exact task:**

- **Task 4.3:** keyword retrieval from MongoDB. That means the `live` flag on chunks (D24), the candidate and document-frequency queries with filters, and a 5,000-candidate cap.

### 2026-12-24 — Task 4.1: BM25 core

**Goal:** hand-written, tested BM25 ranking and top-K selection (AI_SEARCH §5 and §8, D23).

**Done:**

- **`apps/server/src/search/bm25.ts`:**
  - `queryTerms` (shared tokeniser, de-duplicated), `bm25Idf` (Lucene form, clamped), `termFrequency` (binary search over the stored sorted terms) and `scoreChunk`;
  - `rankBm25`, which returns `{ id, score, matchedTerms }`, highest score first, with ties broken by id;
  - parameter validation, and `DEFAULT_BM25_PARAMS` (`k1` 1.2, `b` 0.75).
- **`apps/server/src/search/topK.ts`:** a generic bounded min-heap, `O(n log k)`.
- **`docs/AI_SEARCH.md`:** "As implemented" notes (parameters, tokenisation, edge cases, complexity).
- **Docs:** approval of D23–D29 recorded in `DECISIONS.md` and `PHASE4_PLAN.md`.

**Tests:** `apps/server/test/bm25.test.ts` (20 new).

- **The AI_SEARCH list:**
  - term-frequency saturation;
  - length normalisation, including `b = 0`;
  - rare beats common;
  - empty query, stop words only, and empty corpus.
- **Formula checks:**
  - the exact formula for one term;
  - IDF never negative and clamped;
  - `k1 = 0` ignores counts;
  - no division by zero without length data.
- **Ranking behaviour:**
  - repeated query words counted once;
  - tokeniser parity (case, accents, apostrophes);
  - `k` cap and deterministic ties;
  - invalid parameters rejected.
- **`topK`:** 50 random runs checked against a full sort, plus edge cases, generators and invalid `k`.

**Changed files:**

- `apps/server/src/search/{bm25,topK}.ts` (new)
- `apps/server/test/bm25.test.ts` (new)
- docs: `AI_SEARCH`, `DECISIONS`, `PHASE4_PLAN`, `PROGRESS`

**Commands run:**

```bash
pnpm format:check   # clean
pnpm lint           # 0 problems (the first run flagged 3 heap helpers with an unused type parameter; they became closures)
pnpm typecheck      # 3 packages: Done
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                    # shared 61, web 67, server 393: 521/521 passed (after restarting the workspace Redis and Docker)
```

**Known issues:** none. BM25 isn't wired to the database yet; that's Task 4.3.

**Next exact task:**

- **Task 4.2:** `search/rrf.ts` (RRF `k = 60`, dedupe by chunk id, at most 3 per document) and `search/snippet.ts` (a window around the best match, with highlight offsets).

### 2026-12-24 — Task 3.8: Week 3 verification and Week 4 plan

**Goal:** prove the Week 3 exit criteria on a fresh clone, and propose Week 4.

**Done:**

- **Fresh clone of `main` (`40e775d`):** every check passes, and the browser run and direct MongoDB checks pass. Details are in `PHASE3_PLAN.md` §3.8.
- **New `pnpm smoke:embeddings`** (`apps/server/src/scripts/embeddingSmoke.ts`):
  - embeds three fixed sentences (never user data) with the configured provider;
  - prints only the model, dimensions, time and two similarity scores;
  - fails if the dimensions are wrong, or if Voyage scores the unrelated sentence higher.
- **New `docs/PHASE4_PLAN.md`:** Week 4 search, with tasks 4.1–4.7 and decisions D23–D29.

**Commands run:**

```bash
git clone … && pnpm install --frozen-lockfile
pnpm format:check   # clean
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                    # shared 61, web 67, server 373: 501/501 passed
                    # The first run failed because the workspace's Redis, Docker and Atlas Local had stopped;
                    # it passed after restarting them, with no code changes.
pnpm build && ./scripts/check-server-dist.sh   # both entrypoints load
pnpm db:indexes     # 6 models' indexes; vector index "created"
pnpm smoke:embeddings   # test provider: OK. No key: exits 1 with "Search indexing isn't set up…"
```

**Known issues:**

- **Real Voyage embeddings and real public websites aren't verified yet.** Both need the user's machine. Steps:
  1. `docker compose up -d`.
  2. Put `VOYAGE_API_KEY` in `.env`.
  3. Run `pnpm db:indexes`, then `pnpm smoke:embeddings`.
  4. Run `pnpm dev:server`, `pnpm dev:worker` and `pnpm dev:web`.
  5. Add 2 articles and 2 PDFs, and confirm they reach Ready.
- **The workspace's services stop periodically**, so CI is the reliable signal.

**Next exact task:**

- **After approval of D23–D29:** Task 4.1, BM25 core (`apps/server/src/search/bm25.ts`) with unit tests.

### 2026-12-24 — Task 3.7: processing status in the UI

**Goal:** the library shows real processing progress without a manual refresh, explains failures, and lets the user retry when that can help.

**Done:**

- **Polling:** `documentsApi.ts` polls every 3s (`PROCESSING_POLL_MS`), only while items are queued or processing. That covers the list, the detail page and the dashboard tiles.
- **Status text:** `status.tsx` adds stage text for `processing` (extracting, chunking, embedding, indexing) and an `indexedSummary` line ("12 pages · 34 passages") for ready items, from server counts only. The notice now says statuses update by themselves.
- **Retry:** new `RetryProcessing.tsx` and `useReprocessDocument`. Retry appears on failed rows in the list and on the detail page, and shows the server's error (for example, the rate limit).
- **Retry rules:** `@recall/shared` adds `UNRETRYABLE_FAILURE_CODES` and `canRetryProcessing`. The API reprocess endpoint now refuses those failures with 409.
- **Detail page:** shows the canonical link when it differs from the saved one. Status changes are announced through a polite live region.
- **Header:** `AppShell` now wraps on narrow screens (it had an 8px overflow at 390px).

**Tests:**

- **`apps/web/src/features/library/processing.test.tsx` (9 new):**
  - stage text and unknown-stage fallback;
  - counts only for ready items;
  - the detail page goes queued → extracting → embedding → ready on its own, then stops polling;
  - the library doesn't poll when everything is finished, and does poll while something is processing;
  - Retry sends one request and shows the item as queued;
  - a refused retry shows the server's reason;
  - no Retry for a password-protected PDF;
  - Retry appears on list rows.
- **Shared (+1):** `canRetryProcessing`.
- **Server (+1):** the reprocess endpoint refuses unretryable failures. The existing reprocess tests now use a retryable code.

**Browser check:** I ran the real API, worker (test embedding provider), web dev server, Atlas Local and Redis, with headless Chromium. I removed the temporary `.env` and database afterwards.

- **Live update:** with the worker stopped, the upload showed Queued. After starting the worker, the row turned Ready in 3s without a page reload.
- **Retry:** a password-protected PDF showed its reason and no Retry. An unreachable link failed after its 5 queue attempts (76s), the list updated by itself, and Retry moved it straight to "Reading the content…".
- **Polling stops:** 0 document requests in 8s once everything had settled.
- **Ready detail:** showed "Indexed: 12 pages · 1 passage".
- **Mobile:** no horizontal overflow at 390px or 320px.
- **Screenshots:** `13-library-queued`, `14-library-ready`, `15-library-failed-retry`, `16-document-failed-retry`, `17-document-ready` and `18-library-mobile`.

**Changed files:**

- `apps/web/src/{app/AppShell.tsx, features/library/{status.tsx, documentsApi.ts, DocumentPage.tsx, LibraryPage.tsx, RetryProcessing.tsx (new), processing.test.tsx (new)}}`
- `packages/shared/src/schemas/{documents.ts, documents.test.ts}`
- `apps/server/src/modules/documents/document.routes.ts`, `apps/server/test/documents-library.test.ts`
- docs: `API_SPEC`, `DECISIONS`, `PHASE3_PLAN`, `PROGRESS`

**Commands run:**

```bash
pnpm format:check   # clean
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
pnpm build && ./scripts/check-server-dist.sh   # both entrypoints load
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                    # on top of Task 3.6: shared 61, web 67, server 373 = 501/501 passed
```

**Known issues:**

- **Stacked branch:** this branch is built on Task 3.6, so merge PR #21 first.
- **No live stage on the dashboard:** its recent list doesn't poll, but its Queued and Processing tiles do.

**Next exact task:**

- **Task 3.8:** Week 3 verification. That's a fresh clone, browser checks of the sample items, a real-site check, and a Voyage smoke test with the user's key. Then the Week 4 plan for approval.

### 2026-12-24 — Task 3.6: indexes, corpus stats and filter copies

**Goal:**

- A queryable vector index.
- BM25 corpus statistics.
- Chunk filter fields that stay correct after edits.

**Done:**

- **`db/vectorIndex.ts`:** `ensureVectorIndex(connection, dimensions)` creates, leaves unchanged, or drops and recreates `chunk_embedding`, then waits until it's queryable. Plain MongoDB gets a clear unsupported error.
- **`scripts/dbIndexes.ts` and `pnpm db:indexes`:** all Mongoose indexes plus the vector index.
- **`modules/chunks/corpusStats.ts`:** the `CorpusStats` model, `applyCorpusDelta`, `getCorpusStats` and `recomputeCorpusStats`.
- **Worker:** the swap now returns the "before" image. It applies the stats delta, and copies current tags and collections onto the new chunks. `Document.indexedLength` is new.
- **Routes:** PATCH copies tags and collections to chunks, collection delete pulls it from chunks, and document delete subtracts its stats.
- **CI:** an Atlas Local service container and `TEST_ATLAS_URI`.
- **README:** `pnpm db:indexes` and the test infrastructure note.

**Tests:**

- **`test/vector-index.test.ts` (4 tests), against Atlas Local:**
  - the definition;
  - create, then unchanged, then a dimension change recreating the index;
  - a real `$vectorSearch` with user and type pre-filters (Bob never sees Ada's chunks);
  - plain MongoDB gives an unsupported error.
- **`test/ingestion-pipeline.test.ts` (+4):**
  - stats are added for the owner only;
  - reprocessing replaces counts instead of adding to them;
  - the recompute repairs drift and ignores abandoned versions;
  - edits made during processing are copied to the chunks.
- **`test/documents-library.test.ts` (+3):** PATCH copies to chunks, collection delete pulls from chunks, and delete subtracts stats.

**Changed files:**

- `apps/server/src/{db/vectorIndex.ts, scripts/dbIndexes.ts, modules/chunks/corpusStats.ts, modules/documents/{document.model,document.routes}.ts, modules/collections/collection.routes.ts, worker/ingestionProcessor.ts}`
- `apps/server/package.json`, root `package.json` (`db:indexes`), `.github/workflows/ci.yml`, `README.md`
- tests: `vector-index.test.ts` (new), `ingestion-pipeline.test.ts`, `documents-library.test.ts`
- docs: `DATABASE`, `DECISIONS`, `PHASE3_PLAN`, `PROGRESS`

**Commands run:**

```bash
pnpm format:check   # clean
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
pnpm build && ./scripts/check-server-dist.sh   # both entrypoints load
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                    # shared 60, web 58, server 372: 490/490 passed
MONGODB_URI=mongodb://127.0.0.1:27017/recall-smoke?directConnection=true REDIS_URL=redis://127.0.0.1:6379 pnpm db:indexes
                    # 6 models' indexes ready; vector index "created" (1024 dims); second run "unchanged"
```

**Known issues:**

- `pnpm db:indexes` loads the worker env, so it also needs `REDIS_URL` set, even though it doesn't use Redis.
- Corpus stats can drift by one document's counts if the worker crashes between the swap and the stats update. `recomputeCorpusStats` repairs it. It isn't scheduled; it can be added to a maintenance job if drift is ever seen.

**Next exact task:**

- Task 3.7: real processing UI. That means stage text, polling while items are queued or processing, failure reasons with a Retry button, and page and chunk counts.

### 2026-12-24 — Task 3.5: ingestion pipeline and retry

**Goal:**

- The worker turns queued PDFs, links and notes into searchable chunks, safely under retries and concurrent edits.
- Users can retry failed items.

**Done:**

- **`modules/chunks/chunk.model.ts`:** the `Chunk` model, with versioned unique index, BM25 terms index and tenant index. `Document` gained `indexedVersion`, `chunkCount`, `embeddingModel` and `canonicalUrl`. The shared summary schema has `chunkCount` and `canonicalUrl`, and `PROCESSING_STAGES` is new.
- **`worker/ingestionProcessor.ts`:**
  - extract (note, PDF from storage, URL) → chunk → embed → write version → conditional swap → delete other versions;
  - real stage updates;
  - retryable vs permanent failures, with safe user-facing reasons;
  - stale, deleted and foreign jobs skipped, and their own chunks cleaned up.
- **`worker.ts`:** wires storage, embeddings, chunk settings and the page limit, and logs the embedding provider and model at startup.
- **`POST /documents/:id/reprocess`:** failed items only, a conditional version bump, the queue-down fallback, and 30 per user per hour.
- **Rate limiter:** `perUser` option and custom message.
- **Delete route:** uses `ChunkModel`, and `CHUNKS_COLLECTION` was removed.
- **Env:** new `CHUNK_*` and `PDF_MAX_PAGES` (validated), also in `.env.example`.
- **Web copy:** the library notice no longer says extraction isn't built, which would be false once this merges. It now says items are processed in the background, to refresh for the latest status, and that search comes next. Live status updates come in Task 3.7.

**Tests:**

- **`test/ingestion-pipeline.test.ts` (17 tests):**
  - a note becomes overlapping, embedded chunks with BM25 terms;
  - PDF page ranges, and the PDF's title replaces only a server-chosen title;
  - a URL gets its canonical link and title;
  - **versions:** the old version stays live while v1 is built, then is replaced;
  - a crashed re-run doesn't duplicate chunks;
  - an edit during processing discards the work, and a delete during processing leaves no chunks;
  - stale, deleted, finished and foreign jobs are skipped;
  - a scanned PDF and a metadata-IP link fail permanently;
  - a busy embedding service is retried, then fails on the last attempt;
  - no key gives `EMBEDDINGS_NOT_CONFIGURED`;
  - unexpected errors give a generic reason that never leaks internals;
  - success on a later attempt.
- **`test/ingestion.test.ts`:** the worker end-to-end test now runs the real pipeline through Redis and BullMQ.
- **`test/documents-library.test.ts`, 6 reprocess tests:** retry queues v1, 409 when not failed, a double click starts one version, 404 for another user, queue down, and the per-user rate limit.

**Changed files:**

- `apps/server/src/{modules/chunks/chunk.model.ts, modules/documents/{document.model,document.routes,document.service}.ts, worker/ingestionProcessor.ts, worker.ts, middleware/rateLimit.ts, app.ts, config/env.ts}`
- `packages/shared/src/schemas/documents.ts` and `.env.example`
- tests: `ingestion-pipeline.test.ts` (new), `ingestion.test.ts`, `documents-library.test.ts`, `env.test.ts`
- docs: `API_SPEC`, `DATABASE`, `DECISIONS`, `PHASE3_PLAN`, `PROGRESS`

**Commands run:**

```bash
pnpm format:check   # clean
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
pnpm build && ./scripts/check-server-dist.sh   # both entrypoints load
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
  # shared 60, web 58, server 361: 479/479 passed
  # (one web test asserted the old notice copy; it was updated and the web suite re-run: 58/58)
  # The first full run had storage.test.ts skipped because the dev container's S3 test server
  # had stopped. After a restart, 32/32 passed.
```

**Known issues:**

- Tags and collections edited after processing aren't copied to chunks yet. That's Task 3.6, together with the vector index and corpus stats.
- The UI still shows the Week 2 status copy. Real stages and the Retry button come in Task 3.7.
- pdf.js work for one document can't be interrupted. A pathological PDF holds one worker slot until BullMQ's stalled-job check.

**Next exact task:**

- Task 3.6: vector index script (`pnpm db:indexes`), per-user BM25 corpus stats, and copying tag and collection edits to chunks.

### 2026-12-24 — Task 3.4: embedding provider

**Goal:**

- A provider-agnostic embedding interface with a production Voyage adapter (D16), and a test provider for CI (D19).

**Done (`apps/server/src/ai/embeddings/`):**

- `types.ts`: the `EmbeddingProvider` interface (`embedDocuments`, `embedQuery`, `model`, `dimensions`), and `EmbeddingError` with 5 codes, each marked retryable or not.
- `voyage.ts`: the Voyage adapter over `fetch`:
  - batching (128 inputs or about 100k tokens);
  - retries with full-jitter backoff and `Retry-After`;
  - a 30 s request timeout;
  - response validation (shape, indices, dimensions);
  - no logging of keys, text or provider bodies.
- `testProvider.ts`: deterministic feature-hashing vectors, refused in production.
- `index.ts`: `createEmbeddingProvider(env)`. With no key, it returns a provider that fails with `EMBEDDINGS_NOT_CONFIGURED`.
- New env vars in `config/env.ts` and `.env.example`: `EMBEDDING_PROVIDER`, `EMBEDDING_MODEL`, `EMBEDDING_DIMENSIONS`, `VOYAGE_API_KEY` and `VOYAGE_BASE_URL`, used by both the API and the worker.
- The provider isn't wired into the worker yet. That's Task 3.5.

**Tests:**

- `test/ai/embeddings.test.ts` (26 tests), run against a local fake Voyage server. They cover:
  - the request shape and auth header;
  - order preserved when the server replies out of order;
  - batching, and retries on 503, 429 and 500 with exact backoff delays;
  - `Retry-After`, giving up after the retry limit, and network drops and timeouts;
  - no retry on 400, 401 or 403;
  - 4 malformed responses;
  - logs and errors checked for the key and the text;
  - the test provider's determinism and similarity;
  - env defaults, refusing `test` in production, and validation messages that never include values.
- `test/env.test.ts`: the default-env snapshots now include the embedding defaults.

**Changed files:**

- `apps/server/src/ai/embeddings/*`, `apps/server/src/config/env.ts` and `.env.example`
- `apps/server/test/ai/embeddings.test.ts` and `apps/server/test/env.test.ts`
- `docs/{PHASE3_PLAN,DECISIONS,PROGRESS}.md`

**Commands run:**

```bash
pnpm format:check   # clean
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
pnpm build && ./scripts/check-server-dist.sh   # both entrypoints load
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                    # shared 60, web 58, server 343: 461/461 passed
                    # (the first run had 2 env snapshot failures, which were expected; fixed and re-run)
```

**Known issues:**

- Not yet called against the real Voyage API. That needs the user's key, and the dev container can't reach the host.
- A real-key smoke test is planned for Task 3.8, on the user's machine.

**Next exact task:**

- Task 3.5: the real ingestion processor (extract, chunk, embed, versioned chunk writes and swap), plus `POST /documents/:id/reprocess`.

### 2026-12-24 — Task 3.3: safe URL fetching and HTML extraction

**Goal:**

- Fetch saved links without exposing internal networks (SSRF).
- Extract a page's main text, title and canonical URL.

**Done:**

- `apps/server/src/ingestion/url/addressPolicy.ts`: `isPublicAddress`, using ipaddr.js range `unicast` only, with IPv4-mapped IPv6 unwrapped.
- `apps/server/src/ingestion/url/fetchUrl.ts`:
  - an undici `Agent` whose DNS lookup checks and pins addresses;
  - redirects followed by hand (at most 5), each one re-checked;
  - a 10 s overall deadline, a 5 MB cap, and HTML or PDF only;
  - error codes mapped as retryable or permanent.
- `apps/server/src/ingestion/url/html.ts`: Readability + linkedom extraction, text with paragraph breaks, title, canonical URL, and charset decoding.
- `apps/server/src/ingestion/extractors/url.ts`: `extractUrl` (HTML, or PDF through `extractPdf`).
- 8 new `URL_*` codes in `ingestion/errors.ts`.
- **CI fix, merged with PR #17:** `test/globalSetup.ts` downloads the test MongoDB binary once before the parallel test files. On cold CI caches they had raced on mongodb-memory-server's lock file ("Cannot unlock file"). CI on `ecd6716` is green.

**Tests:**

- `test/ingestion/url.test.ts` (66 tests) covers:
  - 23 refused and 5 allowed addresses;
  - literal private IPs, including `0x7f.1` and `[::ffff:7f00:1]`, refused without connecting;
  - private DNS answers, other schemes, ports and credentials;
  - a redirect to a private host or IP, or to `file:`, refused before the second request;
  - **DNS rebinding:** the first lookup is public and the second private, and it's blocked with `/second` never requested;
  - mixed DNS answers;
  - redirect limits;
  - the size cap by header and by stream;
  - a slow server timing out as retryable;
  - content types and HTTP status mapping;
  - article extraction without nav, footer or script;
  - title, canonical URL and charset handling;
  - linked PDFs, JavaScript-only pages and the character limit.

**Changed files:**

- `apps/server/package.json` (@mozilla/readability 0.6.0, linkedom 0.18.15, ipaddr.js 2.5.0, undici 8.14.1) and `pnpm-lock.yaml`
- `apps/server/src/ingestion/{errors.ts, url/*, extractors/{url,index}.ts}`
- `apps/server/test/ingestion/url.test.ts`
- `docs/{PHASE3_PLAN,DECISIONS,PROGRESS}.md`

**Commands run:**

```bash
pnpm format:check   # clean
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
pnpm build && ./scripts/check-server-dist.sh   # both entrypoints load
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                    # shared 60, web 58, server 317: 435/435 passed
```

**Known issues:**

- Not yet run against real public websites, because the dev container's network blocks them. That check is planned for Task 3.8.
- No per-domain politeness or robots.txt handling. Each fetch is one user-initiated save, so it's like a browser visit.

**Next exact task:**

- Task 3.4: the embedding provider interface, a Voyage adapter (batching, retries, `Retry-After`), and the test provider.

### 2026-12-24 — Task 3.2: PDF and note extractors

**Goal:**

- Turn stored PDFs and note text into cleaned text with page data.
- Return safe, specific errors for every way that can fail.

**Done:**

- `apps/server/src/ingestion/errors.ts`: `IngestionError`, with these codes:
  - `PDF_ENCRYPTED`
  - `PDF_UNREADABLE`
  - `PDF_TOO_MANY_PAGES`
  - `NO_TEXT_FOUND`
  - `TEXT_TOO_LONG`
- `apps/server/src/ingestion/extractors/`:
  - `extractPdf` (unpdf): per-page text, page count, `pageStarts`, and a filtered metadata title.
  - `extractNote`.
  - Shared limits: 500 pages and 2 M characters.
- `apps/server/src/lib/streams.ts`: `readToBuffer` with a byte cap, which Task 3.5 uses to read stored uploads.
- `scripts/generate-pdf-fixtures.py` and 6 committed fixtures in `apps/server/test/fixtures/pdf/`: three pages, a blank middle page, no text, encrypted, corrupt, and twelve pages.
- PHASE3_PLAN status set to approved.

**Tests:**

- `test/ingestion/extractors.test.ts` (14 tests) covers:
  - page mapping, including a blank page;
  - title filtering;
  - the caller's buffer being left untouched;
  - all five error codes, with parser text never in the user message;
  - the page and character limits;
  - the note extractor;
  - the stream cap.

**Changed files:**

- `apps/server/package.json` (unpdf 3.1.0) and `pnpm-lock.yaml`
- `apps/server/src/ingestion/{errors.ts, extractors/*}` and `apps/server/src/lib/streams.ts`
- `apps/server/test/ingestion/extractors.test.ts` and `apps/server/test/fixtures/pdf/*`
- `scripts/generate-pdf-fixtures.py`
- `docs/{PHASE3_PLAN,DECISIONS,PROGRESS}.md`

**Commands run:**

```bash
python3 scripts/generate-pdf-fixtures.py   # 6 fixtures written
pnpm format:check   # clean
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
pnpm build && ./scripts/check-server-dist.sh   # both entrypoints load
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                    # shared 60, web 58, server 251: 369/369 passed
```

**Known issues:**

- A malicious PDF could still keep pdf.js busy for a long time. Task 3.5 bounds this with the job's lock and timeout.

**Next exact task:**

- Task 3.3: SSRF-safe URL fetching and HTML extraction (Readability + linkedom).

### 2026-12-24 — Task 3.1: text cleaning, chunking and tokenising

**Goal:**

- Build the pure text functions the ingestion pipeline needs, with tests.
- No I/O and no new dependencies.

**Done (`apps/server/src/ingestion/text/`):**

- `cleanText`: NFKC; one line-ending style; removes control, zero-width and soft-hyphen characters; collapses spaces; one blank line between paragraphs.
- `joinPages` and `pageAt`: join PDF pages and map any offset back to its 1-based page, including empty pages.
- `chunkText`: paragraph, then line, sentence, clause and word boundaries. Target, overlap and maximum are configurable, with D20 defaults of 1,600, 200 and 2,400 characters. Every chunk satisfies `text === source.slice(startOffset, endOffset)`, and PDF chunks carry `pageStart` and `pageEnd`.
- `tokenize` and `termFrequencies`: the BM25 tokeniser (D21) shared by chunks and, in Week 4, queries.

**Tests:**

- `test/ingestion/{clean,chunk,tokenize}.test.ts`, 39 tests in all.
- They include an invariant check over 40 seeded random texts with two option sets:
  - offsets map back exactly;
  - no chunk is over the maximum;
  - no text is skipped;
  - progress is always made;
  - first and last offsets cover the text.
- They also check page-range correctness, average chunk length near the target, and option validation.

**Changed files:**

- `apps/server/src/ingestion/text/{clean,chunk,tokenize,index}.ts`
- `apps/server/test/ingestion/{clean,chunk,tokenize}.test.ts`
- `docs/DECISIONS.md`, `docs/PROGRESS.md`

**Commands run:**

```bash
pnpm format:check   # clean
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                    # shared 60, web 58, server 237: 355/355 passed
```

**Known issues:**

- No stemming.
- Weak keyword tokens for scripts without spaces.
- PDF line-break hyphenation is kept as is.
- All three are recorded in DECISIONS.md.

**Next exact task:**

- Task 3.2, PDF and note extractors. It needs D17 (unpdf) approved.

### 2026-12-24 — Task 2.8: Week 2 verification and checkpoint

**Goal:**

- Prove the Week 2 exit criteria on a fresh clone and plan Week 3.

**Done:**

- Fresh clone of `main` at `1dddb29`.
- Every exit criterion in `PHASE2_PLAN.md` ticked with its evidence.
- Secret scan of the full git history.
- `docs/PHASE3_PLAN.md` written: extraction, chunking, embeddings, and decisions D16–D22.

**Commands run (fresh clone):**

```bash
pnpm install --frozen-lockfile   # ok
pnpm format:check                # clean
pnpm lint                        # 0 problems
pnpm typecheck                   # 3 packages: Done
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                                 # shared 60, web 58, server 198: 316/316 passed
                                 # (the first run had 32 storage tests skipped because the dev container's
                                 #  S3 test server had stopped; restarting it gave 198/198)
pnpm build && ./scripts/check-server-dist.sh   # both entrypoints load
git log -p --all | grep -E "AKIA…|sk-…|ghp_…|PRIVATE KEY|credentialed mongodb+srv/redis URLs|xox…"   # no matches
```

Browser verification (Playwright, built API and worker from the fresh clone, Vite, Atlas Local, Redis, `MAX_UPLOAD_MB=1`): 8 of 8 checks passed.

1. PDF, URL and note listed at once as Queued.
2. A 2 MB PDF got 413.
3. A random-bytes `.pdf` got 415.
4. A `.txt` was refused before upload.
5. The second user's library doesn't list the first user's items.
6. The second user sees "Item not found" for the first user's item.
7. The second user gets 404/404/404 on GET/PATCH/DELETE of the first user's note.
8. The second user gets 404/404/404 on the first user's collection, and 400 when using it on create.

The worker logged 3 × "Ingestion job recorded". MongoDB shows all three with `processingStage: awaiting-extraction`, and exactly 1 file is stored.

**Known issues:**

- No per-user rate limit on document writes yet (Week 5 hardening).
- The dev container's Docker daemon stops from time to time. This affects only this environment, and CI is unaffected.

**Next exact task:**

- After approval of `PHASE3_PLAN.md` (D16–D22): Task 3.1, text primitives (`cleanText`, `chunkText`, `tokenize`) with tests.

### 2026-12-22 — Task 2.7 part B: document detail, editing, delete, collections page

**Goal:**

- Second half of the library UI from `PHASE2_PLAN.md` §2.7.

**Implemented:**

- `/library/:id`: metadata, source link, honest status, a details form (optimistic, rolls back on error), a note-text form (re-queues processing), delete with inline confirmation and focus management, and a not-found state.
- `/collections`: list with counts linking to the filtered library, create (duplicate-name error), inline rename (optimistic with rollback), and delete with confirmation that explains items are kept. Empty, loading and error states.
- Library and dashboard items now link to the detail page. The duplicate-URL error links to the saved copy. There's a "Deleted …" confirmation. "Collections" was added to the main navigation.

**Files changed:**

- New: `apps/web/src/features/library/{DocumentPage.tsx,detail.test.tsx}`, `apps/web/src/features/collections/CollectionsPage.tsx`
- Changed: `apps/web/src/features/library/{documentsApi.ts,LibraryPage.tsx,AddPage.tsx}`, `apps/web/src/features/dashboard/DashboardPage.tsx`, `apps/web/src/app/{routes,AppShell}.tsx`, `apps/web/src/components/ui/Button.tsx` (ref), `apps/web/src/test/renderApp.tsx` (async fake responses)
- Docs: `DECISIONS.md`, `PROGRESS.md`

**Commands run:**

```bash
pnpm format:check   # clean
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                    # shared 60, web 58, server 198: 316/316 passed
pnpm build && ./scripts/check-server-dist.sh
```

Playwright run against the real API and worker: create two collections, then a duplicate name (409 shown) → note filed in Papers → open the detail page, retitle, add a description and add it to Books → "Changes saved." → rename Books to Papers (409 shown, rolled back) → delete Books with confirmation → delete the note → library empty. Screenshots `11-document-detail.png` and `12-collections.png`.

**Tests / checks:**

- 12 new component tests: detail rendering, not-found, optimistic edit kept on success, optimistic edit rolled back with message, note-text save, delete confirm with cancel and focus return then delete and redirect, duplicate URL linking to the saved copy; collections list, counts and links, empty state, create plus duplicate, optimistic rename rollback, delete confirmation.

**Known issues:**

- None new. Week 2 exit criteria are checked in Task 2.8.

**Next exact task:**

- Task 2.8, verification and checkpoint: fresh clone, full checks, a browser journey across every Week 2 exit criterion, a secret scan, the Week 2 checklist in `PHASE2_PLAN.md`, and a Week 3 (extraction, chunking, embeddings) plan for approval.

### 2026-12-22 — Task 2.7 part A: dashboard, library list, add page

**Goal:**

- First half of the library UI from `PHASE2_PLAN.md` §2.7.

**Implemented:**

- Dashboard: real counts per status, the 5 most recent items, and Add actions.
- Library page: search, tag, type, status, collection and sort filters kept in the URL; pagination; status badges with honest copy; the one-time processing notice; first-run and filtered empty states; error with retry.
- Add page: note, web page and PDF forms validated with the shared schemas. Server field errors are mapped onto the form. A duplicate URL shows the server's message. PDF upload pre-checks, shows progress and puts the server's 413/415 on the file field. On success it returns to the library with a confirmation.
- Main navigation (Dashboard, Library). New `TextArea`, `Select`, `SuccessAlert`, `InfoNote` and a `danger` button variant. Success colour tokens.
- `apiRequest` errors now carry `details`, and `uploadRequest` (XHR with progress) was added. `DEFAULT_MAX_UPLOAD_MB` moved to shared and the server default uses it.

**Files changed:**

- New: `apps/web/src/features/library/{documentsApi.ts,status.tsx,formFields.tsx,LibraryPage.tsx,AddPage.tsx,library.test.tsx}`, `apps/web/src/components/ui/{TextArea,Select}.tsx`
- Changed: `apps/web/src/{lib/api.ts,app/routes.tsx,app/AppShell.tsx,features/dashboard/DashboardPage.tsx,components/ui/{Alert,Button}.tsx,styles/index.css,features/auth/auth.test.tsx}`, `packages/shared/src/schemas/documents.ts`, `apps/server/src/config/env.ts`
- Docs: `DECISIONS.md`, `PROGRESS.md`

**Commands run:**

```bash
pnpm format:check   # clean
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                    # shared 60, web 46, server 198: 304/304 passed
pnpm build && ./scripts/check-server-dist.sh
```

Browser check with Playwright against the built API and worker plus the Vite dev server (real MongoDB and Redis): sign up → empty dashboard → write a note → save a URL → duplicate URL shows 409 message → upload a PDF → disguised PDF rejected on the file field → library lists 3 queued items → type filter updates the URL to `?type=pdf` and shows 1 item → dashboard counts 3/0/0/0. The only console errors were the expected 401 (pre-login session check), 409 and 415 responses. Screenshots are in `/mnt/project-files/recall/screenshots/05–10`.

**Tests / checks:**

- 17 new component tests: URL filter parsing; list rendering with honest status text and a single notice; filter, sort and search building the API query and resetting the page; pagination; both empty states; error with retry; note client validation with focus; server field-error mapping; normalised note submit and confirmation; URL scheme validation; duplicate URL; PDF pre-checks; pre-check blocking upload; multipart field order, progress, and redirect; server 415 shown on the file field; dashboard counts and links.

**Known issues:**

- Items aren't clickable until part B adds the detail page.
- The PDF pre-check uses the default 25 MB. If the server is configured lower, the server's 413 message is shown instead.

**Next exact task:**

- Task 2.7 part B: document detail page (metadata, note text, tag and collection editing with optimistic update and rollback, delete with confirmation), linking list items and the duplicate-URL message to it, and the collections page (list with counts, create, rename, delete with confirmation).

### 2026-12-22 — Task 2.6: collections

**Goal:**

- Collections CRUD from `PHASE2_PLAN.md` §2.6.

**Implemented:**

- `POST/GET/GET:id/PATCH/DELETE /api/collections`. Names are unique per user ignoring case (409). `documentCount` covers the caller's documents only. Deleting a collection removes membership, never documents. There's a 500-per-user cap.

**Files changed:**

- New: `apps/server/src/modules/collections/collection.routes.ts`, `apps/server/test/collections.test.ts`
- Changed: `apps/server/src/app.ts`, `packages/shared/src/schemas/collections.ts` (`COLLECTIONS_PER_USER_MAX`, `CollectionWithCount`)
- Docs: `API_SPEC.md` §4.1, `DECISIONS.md`, `PROGRESS.md`

**Commands run:**

```bash
pnpm format:check   # clean
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                    # shared 60, web 29, server 198: 287/287 passed
pnpm build && ./scripts/check-server-dist.sh   # both entrypoints load
```

**Tests / checks:**

- 20 new tests: create with normalisation, duplicate names ignoring case (409) while another user can reuse a name, 5 invalid bodies, the per-user cap, 401/403, a name-sorted list with per-user counts and no foreign items, empty list, detail count, an identical 404 for foreign, missing and malformed ids, rename and clearing fields, case-only rename allowed vs a clash (409), empty and unknown updates, foreign PATCH (404, unchanged), delete keeping documents while pulling membership, foreign DELETE (404, nothing changed), foreign Origin.

**Known issues:**

- See DECISIONS (2026-12-22, Task 2.6) on the non-transactional delete.

**Next exact task:**

- Task 2.7, library UI: library page (list, filters, search, sort, pagination, status badges with the honest "waiting for processing" text), add-item dialog (note, URL, PDF upload with progress and errors), document detail and edit, delete confirmation, collections management. Loading, empty, error and success states, plus component tests.

### 2026-12-22 — Task 2.5: list, view, edit and delete items

**Goal:**

- The library endpoints from `PHASE2_PLAN.md` §2.5, isolated per user.

**Implemented:**

- `GET /api/documents`: type, status, tag and collection filters, escaped metadata search `q`, case-insensitive title sort, stable pagination with `total`.
- `GET /api/documents/:id`: includes note text.
- `PATCH /api/documents/:id`: metadata edits. New note text bumps `activeVersion`, resets status to `queued` and re-enqueues. A typed title clears `autoTitle`.
- `DELETE /api/documents/:id`: removes the document and its chunks, and queues a `storage-cleanup` job, with an inline delete if the queue is down.
- The worker now also runs the storage-cleanup queue.
- New CI step that loads the built server entrypoints under plain Node.

**Files changed:**

- New: `apps/server/src/queue/storageCleanup.ts`, `apps/server/test/documents-library.test.ts`, `scripts/check-server-dist.sh`
- Changed: `apps/server/src/modules/documents/{document.routes,document.service}.ts`, `apps/server/src/{api,worker}.ts`, `apps/server/test/{helpers/app,documents-create.test}.ts`, `.github/workflows/ci.yml`
- Docs: `API_SPEC.md` §3.2, `DECISIONS.md`, `PROGRESS.md`

**Commands run:**

```bash
pnpm format:check   # clean
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                    # Redis :6379 and moto :9000; shared 60, web 29, server 178: 267/267 passed
pnpm build && ./scripts/check-server-dist.sh   # both entrypoints load
```

Manual smoke test of the built API and worker against Atlas Local and Redis: upload → listed with `type=pdf` → `DELETE` 204 → the worker logged "Deleted stored file…" and the file was gone from disk. The first smoke run crashed on startup (`connection` isn't a named ESM export of mongoose), although all tests had passed. It's fixed, and the new CI step now guards against it.

**Tests / checks:**

- 29 new tests:
  - List: empty state, isolation, newest-first, no note text, pagination without gaps or repeats, every filter, a foreign collection matching nothing, literal regex characters, case-insensitive title sort, 6 invalid queries, 401.
  - Detail: note text, and an identical 404 for foreign, missing and malformed ids.
  - Patch: metadata only (no re-queue), clearing the description, `autoTitle` cleared by a typed title, new text → version 1 + a new job, unchanged text → no bump, rejected bodies, a foreign collection, a foreign document (404, unchanged), foreign Origin.
  - Delete: chunks scoped to the document, a cleanup job then the processor removing the file, inline fallback, a foreign document (404, nothing deleted), foreign Origin.
  - Cleanup processor: refuses another user's key and malformed payloads; idempotent.

**Known issues:**

- Still no per-user rate limit on writes (Week 5).
- `q` is a regex scan over the user's documents; fine for an MVP library, revisit if lists get large.

**Next exact task:**

- Task 2.6, collections: `POST/GET/GET:id/PATCH/DELETE /api/collections`, names unique per user ignoring case (409), deleting a collection removes membership only, and isolation tests.

### 2026-12-22 — Task 2.4: add notes, links and PDFs

**Goal:**

- The three create endpoints from `PHASE2_PLAN.md` §2.4, each creating a queued document and enqueuing ingestion.

**Implemented:**

- `POST /api/documents/notes`, `POST /api/documents/url` (409 + `existingDocumentId` on duplicate, D14), `POST /api/documents/upload` (busboy streaming, `%PDF-` check, size limit, cleanup on every failure path, D13).
- Owned-collection check shared by all three (a foreign id looks exactly like a missing one).
- Enqueue with a 5 s deadline; on failure the document is marked `failed` / `QUEUE_UNAVAILABLE`.
- `Document.autoTitle`, and an optional `details` map on error bodies.
- The API process now builds storage and the ingestion queue, and closes the queue on shutdown.

**Files changed:**

- New: `apps/server/src/modules/documents/{document.routes,document.service,upload}.ts`, `apps/server/test/documents-create.test.ts`
- Changed: `apps/server/src/{app,api}.ts`, `src/queue/ingestion.ts`, `src/lib/{errors,http}.ts`, `src/modules/documents/document.model.ts`, `test/helpers/app.ts`, `apps/server/package.json` (busboy 1.6.0, @types/busboy 1.5.5), `packages/shared/src/{types/api,schemas/documents}.ts`
- Docs: `API_SPEC.md` §3.1, `DATABASE.md`, `DECISIONS.md`, `PROGRESS.md`

**Commands run:**

```bash
pnpm format:check   # clean
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                    # Redis :6379 and moto :9000 running; shared 60, web 29, server 149: 238/238 passed
pnpm build          # server and web build
```

Manual smoke test of the built processes against real MongoDB (Atlas Local) and Redis: signup → `curl -F file=@s.pdf` upload → 201 and the file landed under `users/<id>/<uuid>.pdf`; URL save → 201; the worker picked up both jobs and recorded `processingStage: awaiting-extraction`.

**Tests / checks:**

- 33 new tests: note/URL/PDF happy paths with the job actually in BullMQ; validation errors; 401 and foreign-Origin 403 (nothing stored); own vs foreign vs missing collections; queue rejection and a real unreachable-Redis timeout → `QUEUE_UNAVAILABLE`; URL normalisation, auto-title, per-user duplicate 409, bad schemes and credentials; upload exactly at the limit (201) and one byte over (413); declared-size precheck (413); disguised, wrong-extension, empty and too-short files (415); no file, two files, wrong part name, unknown field, repeated title, too many tags (400); and no orphaned file after a collection or database failure.

**Known issues:**

- No per-user rate limit on create/upload yet (Week 5 hardening).
- Documents stay `queued` with `awaiting-extraction` until Week 3 (D15).
- There's no retry for a `QUEUE_UNAVAILABLE` document yet; reprocessing arrives with Week 3.

**Next exact task:**

- Task 2.5, library read/update/delete: `GET /documents` (filters, sort, pagination), `GET /documents/:id`, `PATCH /documents/:id` (note text change bumps `activeVersion` and re-queues), `DELETE /documents/:id` with storage cleanup, and cross-user isolation tests on every route.

### 2026-12-22 — Task 2.3: private file storage

**Goal:**

- A safe place to put uploaded PDFs, swappable between local disk (dev) and R2 (production).

**Implemented:**

- `src/storage/storage.ts`: `StorageProvider` interface, error types, `newObjectKey`, strict key pattern, streaming `ByteLimit`.
- `src/storage/localDisk.ts`: atomic temp-and-rename writes, `0600` files, in-root path check, idempotent delete.
- `src/storage/s3.ts`: streaming upload via `@aws-sdk/lib-storage`, abort and cleanup on failure, 404 mapped to not-found or `false`.
- `src/storage/index.ts`: `createStorage(env)`.
- Env: `STORAGE_DRIVER`, `STORAGE_LOCAL_DIR`, `S3_*`, and `MAX_UPLOAD_MB` (API), with validation (S3 required in production, every S3 setting required when used).
- An S3-compatible test server (moto) in Docker Compose and CI.

**Files changed:**

- `apps/server/src/storage/{storage,localDisk,s3,index}.ts`, `apps/server/src/config/env.ts`
- `apps/server/test/{storage.test.ts, env.test.ts}`, `apps/server/package.json` (@aws-sdk/client-s3 and lib-storage 3.1195.0)
- Root: `pnpm-lock.yaml`, `docker-compose.yml`, `.github/workflows/ci.yml`, `.env.example`, `README.md`, `docs/DECISIONS.md`, `docs/PROGRESS.md`

**Commands run:**

```bash
pnpm format:check   # clean
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                    # with local Redis :6379 and moto :9000; shared 60, web 29, server 116: 205/205 passed
# (A first run failed 1 Redis-dependent test because the dev container's redis-server had stopped;
#  the helper's "Redis is not reachable…" message pointed straight at it. After restarting Redis everything passed.)
```

**Tests / checks:**

- 32 new storage tests: a shared contract run against both adapters (round trip and size, over-limit leaves nothing, source failure leaves nothing, not-found, idempotent delete, 6 hostile keys refused by every operation); S3 multipart abort over the limit and a large in-limit upload; local `0600` permissions and no `.partial` leftovers; key generation; storage env rules.

**Known issues:**

- Not wired to any endpoint yet (Task 2.4 uses it for PDF upload).
- R2-specific behaviour is verified at deployment; tests use an S3-compatible server.

**Next exact task:**

- Task 2.4, create endpoints: `POST /documents/notes`, `POST /documents/url` (409 on duplicate, D14), `POST /documents/upload` (busboy streaming, `%PDF-` magic bytes, size limit, cleanup on failure, D13). Each creates a `queued` document and enqueues ingestion; an enqueue failure marks the document `failed` with `QUEUE_UNAVAILABLE`.

### 2026-12-21 — Task 2.2: Redis, ingestion queue and worker

**Goal:**

- Real background-job plumbing: a queue the API can enqueue to and a separately runnable worker that consumes it safely, without faking progress.

**Implemented:**

- Redis in `docker-compose.yml` (redis:8-alpine, persistence off) and as a CI service container.
- Env: `REDIS_URL` (both processes), `WORKER_CONCURRENCY` (worker). The worker has its own smaller env schema.
- `src/queue/redis.ts` (connection factory, `isRedisReady`) and `src/queue/ingestion.ts` (queue factory, job schema, deduped job ids, retry policy, `enqueueIngestion`).
- `src/worker/ingestionProcessor.ts`: ownership-scoped load, stale/not-queued skips, a conditional update to `processingStage: "awaiting-extraction"`, and `UnrecoverableError` for bad payloads.
- `src/worker.ts` entrypoint with graceful shutdown (waits for in-flight jobs, 30 s cap). Scripts: `pnpm dev:worker`, `start:worker`; tsup builds `dist/worker.js`.
- Auth rate limiter on a Redis store; `/api/ready` checks MongoDB and Redis.

**Files changed:**

- `apps/server/src/{api.ts, app.ts, worker.ts}`, `src/config/env.ts`, `src/lib/logger.ts`, `src/middleware/rateLimit.ts`, `src/modules/auth/auth.routes.ts`
- `apps/server/src/queue/{redis,ingestion}.ts`, `src/worker/ingestionProcessor.ts`
- `apps/server/test/{ingestion.test.ts, auth.test.ts, env.test.ts, helpers/app.ts, helpers/redis.ts}`
- `apps/server/{package.json, tsup.config.ts}` (bullmq 6.9.0, ioredis 6.2.0, rate-limit-redis 6.0.2)
- Root: `package.json`, `pnpm-lock.yaml`, `docker-compose.yml`, `.env.example`, `.github/workflows/ci.yml`, `README.md`, `docs/DECISIONS.md`, `docs/PROGRESS.md`

**Commands run:**

```bash
pnpm format:check   # clean
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test   # with local Redis on :6379
                    # shared 60, server 84, web 29: 173/173 passed
pnpm build          # dist/api.js + dist/worker.js + web
# Manual: built worker against Docker MongoDB + local Redis
#   created a note, enqueued it (plus a duplicate claiming another owner, which collapsed by job id)
#   -> "Ingestion job recorded"; document: status queued, stage awaiting-extraction
#   SIGTERM -> "Shutting down worker" -> "Worker stopped"
# Manual: built API /api/ready -> 200 with Redis up, 503 with REDIS_URL pointing at a closed port
```

**Tests / checks:**

- 14 new server tests: enqueue dedupe per version, retry options, malformed payload rejected before Redis; processor records the stage, ignores another owner's document, skips stale versions, deleted and non-queued documents, and fails malformed jobs permanently; a real Worker consumes a real job end to end; `isRedisReady` live/closed; Redis-backed rate limit shared by two app instances; env tests for `REDIS_URL` and the worker env.

**Known issues:**

- Nothing enqueues jobs from the API yet (Task 2.4 adds the create endpoints).
- The dev container's Docker daemon occasionally stops; local Redis was run directly with `redis-server` for these tests.

**Next exact task:**

- Task 2.3, storage provider: `StorageProvider` interface, `LocalDiskStorage` (generated keys under `users/<userId>/`, outside any web root) and an S3-compatible adapter for R2 (D10), selected by `STORAGE_DRIVER`, with round-trip and key-safety tests.

### 2026-12-21 — Task 2.1: document and collection schemas and models

**Goal:**

- The shared contracts and database models every Week 2 endpoint and screen builds on.

**Implemented:**

- `packages/shared`: document types and statuses; title, description, tag(s), collection-id, source-URL and note schemas; `createNoteSchema`, `createUrlDocumentSchema`, `updateDocumentSchema`, `listDocumentsQuerySchema`; `documentSummarySchema`, `documentDetailSchema`, `paginatedSchema`; collection create, update and public schemas.
- `apps/server`: `DocumentModel` (with `activeVersion`, `noteText` hidden by default, `processingError {code,message}`, userId-first indexes, case-insensitive title index, unique URL per user) and `CollectionModel` (name unique per user, case-insensitive), plus allow-list mappers.
- API startup also waits for the Document and Collection indexes.

**Files changed:**

- `packages/shared/src/schemas/{documents,collections}.ts` (+ tests), `packages/shared/src/index.ts`, `packages/shared/tsconfig.json`
- `apps/server/src/modules/documents/document.model.ts`, `apps/server/src/modules/collections/collection.model.ts`, `apps/server/src/api.ts`, `apps/server/test/library-models.test.ts`
- `docs/DATABASE.md`, `docs/DECISIONS.md`, `docs/PROGRESS.md`

**Commands run:**

```bash
pnpm format:check   # clean
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                    # shared 60, server 70, web 29: 159/159 passed
pnpm build          # server + web OK
```

**Tests / checks:**

- 33 new shared tests (tag normalisation and limits, URL rules incl. credentials, schemes and fragments, note cap, strict create/update, list query defaults/coercion/rejections, strict public shapes) and 11 model tests (defaults, enum validation, URL uniqueness per user and not across users or types, hidden note text, case-insensitive sort and names, index coverage, mapper output passes the strict schemas without internal fields).
- Bug caught by the tests and fixed: a URL refinement threw on an unparseable input instead of reporting an error (the same Zod behaviour seen in Task 1.3).

**Known issues:**

- None new. No endpoints use these yet (Tasks 2.4–2.6).

**Next exact task:**

- Task 2.2, Redis + BullMQ: add Redis to Docker Compose and CI, an `ingestion` queue with deduped job ids, a separately runnable `worker.ts` that verifies ownership and records `awaiting-extraction` without faking progress (D15), the auth rate limiter on a Redis store, and `/api/ready` checking Redis.

### 2026-12-19 — Task 1.6: Phase 1 verification and checkpoint

**Goal:**

- Prove Phase 1 works from a clean checkout of `main`, align docs with code, and plan Week 2.

**Implemented:**

- No application code changes.
- `PHASE1_PLAN.md`: status set to implemented; exit criteria ticked with evidence; differences noted.
- `ARCHITECTURE.md` §8: auth env vars now match the code (no JWT/session secret needed).
- New `docs/PHASE2_PLAN.md` (Week 2 proposal, decisions D10, D11, D13–D15).

**Files changed:**

- `docs/PHASE1_PLAN.md`, `docs/PHASE2_PLAN.md` (new), `docs/ARCHITECTURE.md`, `docs/PROGRESS.md`, `README.md`

**Commands run (fresh clone of `main` at d9a0e26 in /tmp/verify):**

```bash
pnpm install --frozen-lockfile   # ok
pnpm format:check                # All matched files use Prettier code style!
pnpm lint                        # 0 problems
pnpm typecheck                   # 3 packages: Done
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                                 # shared 27, web 29, server 59: 115/115 passed
pnpm build                       # server ESM build + web build OK
git ls-files / git grep secret scan
                                 # only .env.example tracked; one hit is a fake URI inside a test asserting it is NOT leaked
pnpm dev:server + pnpm dev:web + headless Chrome journey script
                                 # all 12 checks passed (same list as Task 1.5)
```

**Tests / checks:**

- All of the above passed. Observed along the way: when MongoDB was down, the API refused to start and the web app showed "We couldn't check your session" with a retry, not a broken login form. That's the intended behaviour.

**Known issues:**

- Carried forward: no visual references yet (D5); `vercel.json` deferred to Week 6; no automated browser tests in CI; rate limiter is in-memory until Redis (Week 2).

**Next exact task:**

- After `PHASE2_PLAN.md` is approved: Task 2.1, shared document/collection schemas and Mongoose models (with `activeVersion`, no `extractedText`), with schema edge-case and index tests.

### 2026-12-19 — Task 1.5: web foundation and auth UI

**Goal:**

- A React app where a user can sign up, sign in, stay signed in across refreshes, see a protected dashboard, and sign out.

**Implemented:**

- Vite 8 + React 19 + Tailwind 4 + React Router 8 + TanStack Query 5 scaffold, with design tokens in one `@theme` block.
- `apiRequest` client: same-origin, Zod-validated success data, typed `ApiClientError` (envelope codes plus `NETWORK_ERROR`), never shows non-envelope bodies.
- Auth hooks: `useCurrentUser` (401 → null), `useLogin`, `useSignup`, `useLogout` (clears the cache).
- Pages: Sign in, Create account, Dashboard (honest empty state, no controls for unbuilt features), Not found.
- Guards: `RequireAuth` (loading state, retry on failure, redirect with safe `next`), `RedirectIfAuthenticated`.
- App shell: skip link, header with email and Sign out, responsive layout.
- Accessible forms: labels, hints, `aria-invalid`/`aria-describedby`, alert region, focus on the first invalid field, busy buttons.
- Vite dev proxy `/api` → API with Origin preserved; root `pnpm dev:web`.

**Files changed:**

- `apps/web/{index.html, package.json, tsconfig.json, vite.config.ts, vitest.config.ts}`
- `apps/web/src/main.tsx`, `src/app/{AppShell,NotFoundPage,routes}.tsx`, `src/app/queryClient.ts`
- `apps/web/src/features/auth/{authApi.ts, useFormErrors.ts, AuthLayout.tsx, LoginPage.tsx, SignupPage.tsx, RouteGuards.tsx, auth.test.tsx}`
- `apps/web/src/features/dashboard/DashboardPage.tsx`
- `apps/web/src/components/ui/{Alert,Button,FullPageStatus,TextField}.tsx`
- `apps/web/src/lib/{api.ts, api.test.ts, safeRedirect.ts, safeRedirect.test.ts}`, `src/test/{setup.ts, renderApp.tsx}`, `src/styles/index.css`
- Removed `apps/web/src/workspace.test.ts`. Root: `package.json`, `pnpm-lock.yaml`, `README.md`, `docs/DECISIONS.md`, `docs/PROGRESS.md`

**Commands run:**

```bash
pnpm format:check   # clean
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                    # shared 27, server 59, web 29: all passed
pnpm build          # server + web build OK (web JS 447 kB, 137 kB gzip)
# Manual browser run (headless Chrome via Playwright script, dev servers + Docker MongoDB):
#  1 / signed out -> /login               7 /?view=recent signed out -> /login?next=%2F%3Fview%3Drecent
#  2 empty signup focuses Name            8 wrong password -> alert "Incorrect email or password."
#  3 signup -> dashboard                  9 login -> back to /?view=recent
#  4 cookie HttpOnly, SameSite=Lax; JS cannot read it
#  5 refresh keeps session               10 /login while signed in -> /
#  6 sign out -> /login                  11 first Tab stop is "Skip to content"
# 12 375 px wide: no horizontal overflow
```

**Tests / checks:**

- 29 web tests: API client (success, envelope errors, non-envelope bodies hidden, bad shapes rejected, network errors); safe redirects (10 hostile inputs); protected routes (redirect with next, dashboard, retry on failure, signed-in redirect); sign-in (client validation + focus + aria, server error alert, normalised payload, return to next, external next ignored); sign-up (hint, 409 message, short password blocked); sign-out.
- Screenshots: `recall/screenshots/` in the project files (login, signup errors, dashboard, mobile login).

**Known issues:**

- No visual design references yet (D5); the UI uses neutral tokens.
- `vercel.json` rewrite is deferred to deployment (needs the real API host).
- No automated browser end-to-end tests in CI yet.

**Next exact task:**

- Task 1.6, Phase 1 verification and checkpoint: run every check on `main` after merge, repeat the manual journey, scan for secrets, confirm docs match the code, tick the Phase 1 exit criteria in `PHASE1_PLAN.md`, then propose the Week 2 plan (documents, collections, storage, BullMQ worker skeleton) for approval.

### 2026-12-19 — Task 1.4: authentication API

**Goal:**

- Signup, login, logout and current-user endpoints with secure sessions, CSRF protection and rate limits.

**Implemented:**

- `User` model (unique normalised email, `passwordHash` excluded by default) and `toPublicUser` allow-list.
- `Session` model (`tokenHash` unique, `userId` index, TTL index on `expiresAt`).
- argon2id hashing with rehash-on-login and dummy verification for unknown emails.
- Session service: random 32-byte token, SHA-256 at rest, expiry check on lookup, safe handling of malformed or non-string cookies.
- `POST /api/auth/signup` (201), `POST /api/auth/login`, `POST /api/auth/logout` (idempotent), `GET /api/auth/me`.
- `requireAuth` middleware (`req.auth`), `originCheck` CSRF middleware on all `/api` mutations, per-IP auth rate limiter (429 `RATE_LIMITED`).
- Env: `SESSION_TTL_DAYS`, `COOKIE_SECURE` (must be true in production), `AUTH_RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_WINDOW_MINUTES`.
- API startup waits for User/Session indexes before listening.

**Files changed:**

- `apps/server/src/modules/auth/{auth.routes,cookies,password,session.model,session.service,user.model}.ts`
- `apps/server/src/middleware/{originCheck,rateLimit,requireAuth}.ts`, `src/types/express.d.ts`
- `apps/server/src/{app.ts, api.ts, config/env.ts}`, `apps/server/package.json` (argon2 0.45.3, express-rate-limit 8.7.6)
- `apps/server/test/{auth.test.ts, env.test.ts, helpers/app.ts}`
- Root: `eslint.config.js`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `README.md`, `docs/DECISIONS.md`, `docs/PROGRESS.md`

**Commands run:**

```bash
pnpm format:check   # clean
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                    # shared 27, web 1, server 59: all passed
pnpm build          # success
# Manual against Docker MongoDB (built API on :4100):
#   signup 201 -> me 200 -> logout 200 -> me 401 -> login (upper-case email) 200
#   POST with Origin https://evil.test -> 403 FORBIDDEN
#   stored hash: $argon2id$v=19$m=19456,t=2,p=1$…; session indexes: tokenHash, userId, expiresAt
#   API log contains no "password"/"argon" strings
```

**Tests / checks:**

- 28 new auth tests: signup (public fields only, argon2id at rest, cookie flags incl. Secure toggle, token hashed at rest, case-insensitive duplicate 409, validation 400, extra fields rejected); login (normalised email, identical 401s, no cookie on failure, session rotation); me (valid, missing, malformed, unknown, injected-object cookie, expired, orphaned session); logout (session deleted, cookie cleared, old cookie rejected, idempotent); CSRF (foreign Origin, foreign Referer, neither, same-origin Referer, safe methods); rate limit 429 with Retry-After; index checks. Plus env tests for the new variables.

**Known issues:**

- Rate limiting is per IP and in-memory (single process). Redis store comes in Week 2; per-account lockout is a possible follow-up.
- No password reset or email verification (deferred, D11).

**Next exact task:**

- Task 1.5, web foundation and auth UI: Vite/React/Tailwind/Router/TanStack Query scaffold, API client, login/signup pages, protected routes, app shell, honest empty dashboard, Vite `/api` proxy and `vercel.json` rewrite. Needs UI references for visual direction (D5); a neutral shell is built if none are supplied.

### 2026-12-19 — Task 1.3: server foundation

**Goal:**

- A runnable, tested Express API skeleton: validated config, security middleware, logging, error envelope, MongoDB, health/readiness.

**Implemented:**

- `loadEnv()`: Zod-validated env (NODE_ENV, PORT, CLIENT_ORIGIN list, MONGODB_URI, LOG_LEVEL, TRUST_PROXY). It fails fast, naming the variable but never printing its value, and requires https origins in production.
- `createApp()` factory: helmet, exact-origin CORS with credentials, 100 kb JSON limit, cookie-parser, `trust proxy`, no `x-powered-by`.
- pino logger with redaction; pino-http request logs (id, method, path, status, duration; no bodies or query strings); `X-Request-Id` on every response.
- `AppError`, `sendSuccess`/`sendError`, `parseInput()`; error handler maps AppError, malformed JSON (400), oversized body (413) and unknown errors (generic 500, logged with request id); 404 handler.
- MongoDB connect/disconnect, `isMongoReady()` ping with timeout, `sanitizeFilter` and `strictQuery` on.
- `GET /api/health` (liveness) and `GET /api/ready` (MongoDB ping, 503 when down).
- `api.ts` entrypoint with graceful SIGTERM/SIGINT shutdown (10 s cap) and unhandled-rejection handling.
- Scripts: `pnpm dev:server` (tsx watch + pino-pretty, loads root `.env`), `pnpm build` (tsup), `start`. CI now also runs `pnpm build`.

**Files changed:**

- `apps/server/src/{api.ts, app.ts}`, `src/config/env.ts`, `src/db/mongo.ts`, `src/lib/{errors,http,logger}.ts`, `src/middleware/{errorHandler,requestLogger}.ts`, `src/modules/health/health.routes.ts`
- `apps/server/test/{app,env,logger,mongo}.test.ts`, `test/helpers/{app,mongo}.ts` (removed `test/workspace.test.ts` smoke test)
- `apps/server/{package.json, tsconfig.json, tsup.config.ts, vitest.config.ts}`
- Root: `package.json`, `pnpm-workspace.yaml` (`onlyBuiltDependencies`), `pnpm-lock.yaml`, `eslint.config.js` (test-file override), `.env.example`, `.github/workflows/ci.yml`, `README.md`, `docs/DECISIONS.md`, `docs/PROGRESS.md`

**Commands run:**

```bash
pnpm format:check   # All matched files use Prettier code style!
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
MONGOMS_SYSTEM_BINARY=/opt/mongo-bin/mongod pnpm test
                    # shared 27, web 1, server 31: all passed
pnpm build          # ESM build success
# Manual: built API against Docker MongoDB on :4100
curl /api/health    # 200 {"success":true,"data":{"status":"ok"}} + X-Request-Id
curl /api/ready     # 200 {"success":true,"data":{"status":"ready"}}
curl /api/nope      # 404 NOT_FOUND envelope
kill -TERM          # "Shutting down" -> "MongoDB disconnected" -> "Shutdown complete"
MONGODB_URI=postgres://u:hunter2@x node dist/api.js
                    # exit 1; names CLIENT_ORIGIN and MONGODB_URI; value not printed
pnpm dev:server     # starts, /api/ready 200, pretty logs
```

**Tests / checks:**

- 59 tests in total, all passing. Server coverage: env validation (defaults, missing, malformed origins, prod https, secrets not echoed), health/ready (200/503, no detail leak), request IDs, security headers, CORS allow/deny, 404/400/413/500 envelopes, AppError pass-through, `parseInput` field errors, log redaction, Mongo readiness lifecycle, operator-injection rejection.
- Bug found by tests and fixed: a malformed `CLIENT_ORIGIN` crashed validation (`new URL` threw) instead of reporting an error.

**Known issues:**

- `mongodb-memory-server` can't download `mongod` in the Claude dev container (host blocked), so tests there use `MONGOMS_SYSTEM_BINARY` with the binary copied from the Atlas Local image. CI and normal machines download it automatically.
- Rate limiting and auth arrive in Task 1.4.

**Next exact task:**

- Task 1.4, authentication API: User and Session models, argon2id, signup/login/logout/me, `requireAuth`, Origin-check CSRF, auth rate limits. Acceptance and tests as in `docs/PHASE1_PLAN.md` §4.

### 2026-12-19 — Task 1.2: shared auth schemas and API types

**Goal:**

- Shared, tested validation for auth and the API envelope, used by both server and web.

**Implemented:**

- `signupSchema` (name trimmed 1–100; email trimmed, lower-cased, max 254; password 12–128, never trimmed; unknown keys rejected).
- `loginSchema` (no min-length policy check so policy changes don't lock users out; max 128 bounds hashing cost).
- `publicUserSchema` (strict: `id`, `name`, `email`, `createdAt`; any extra field such as `passwordHash` fails).
- `objectIdSchema`, `emailSchema`; `ApiSuccess`/`ApiFailure`/`ApiResponse` types and `apiFailureSchema`; `toFieldErrors` helper.
- Dependency: `zod@4.6.7` in `packages/shared`.

**Files changed:**

- `packages/shared/src/{index.ts, validation.ts, validation.test.ts}`
- `packages/shared/src/schemas/{auth.ts, auth.test.ts, common.ts, common.test.ts}`
- `packages/shared/src/types/{api.ts, api.test.ts}`
- `packages/shared/package.json`, `pnpm-lock.yaml`, `docs/PROGRESS.md`

**Commands run:**

```bash
pnpm format:check   # All matched files use Prettier code style!
pnpm lint           # 0 problems
pnpm typecheck      # 3 packages: Done
pnpm test           # shared 27 passed (5 files), web 1 passed, server 1 passed
```

**Tests / checks:**

- 29 tests in total, all passing. PR #1 CI: `check` succeeded.

**Known issues:**

- None open (PR #2 was retargeted to `main` and merged).

**Next exact task:**

- Task 1.3, server foundation: Zod env config, `createApp()`, helmet/CORS/cookie-parser/body limits, request IDs and pino logging with redaction, error envelope and 404 handler, `/api/health` and `/api/ready`. Acceptance and tests as in `docs/PHASE1_PLAN.md` §4.

### 2026-12-19 — Task 1.1: repository bootstrap and tooling

**Goal:**

- Workspace, strict TypeScript, lint/format, CI, env template, local MongoDB.

**Implemented:**

- pnpm workspace with `apps/web`, `apps/server`, `packages/shared` (skeletons only).
- `tsconfig.base.json` (strict, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`).
- ESLint flat config with type-aware `strictTypeChecked`, React Hooks rules for web, Prettier.
- `packages/shared`: `ErrorCode` list from API_SPEC §9 and `isErrorCode` guard, with tests.
- Smoke tests in web and server proving the shared package resolves (to be replaced in Tasks 1.3/1.5).
- `.gitignore`, `.env.example`, `.nvmrc`, `.editorconfig`, `docker-compose.yml` (MongoDB Atlas Local), GitHub Actions CI.
- `docs/DECISIONS.md`; README setup section; deviation note in `ARCHITECTURE.md`.

**Files changed:**

- `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `tsconfig.base.json`, `eslint.config.js`, `.prettierrc`, `.prettierignore`, `.editorconfig`, `.nvmrc`, `.gitignore`, `.env.example`, `docker-compose.yml`, `.github/workflows/ci.yml`
- `packages/shared/{package.json,tsconfig.json,src/index.ts,src/errors.ts,src/errors.test.ts}`
- `apps/server/{package.json,tsconfig.json,test/workspace.test.ts}`, `apps/web/{package.json,tsconfig.json,src/workspace.test.ts}`
- `README.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/PROGRESS.md`; all docs reformatted by Prettier (whitespace only)

**Commands run:**

```bash
pnpm install          # ok (pnpm 10.34.10, Node 22.23.5 in the dev container)
pnpm format:check     # All matched files use Prettier code style!
pnpm lint             # 0 problems; also confirmed it fails on a deliberate `any`
pnpm typecheck        # 3 packages: Done
pnpm test             # shared 2 passed, web 1 passed, server 1 passed
docker compose up -d  # mongodb healthy
# Ad-hoc check: created a vectorSearch index on atlas-local and ran $vectorSearch: returned scored results
```

**Tests / checks:**

- 4 tests, all passing. CI workflow not yet executed (repo not on GitHub yet).

**Known issues:**

- GitHub account not linked, so the private repo and first PR are not created yet. Code exists only in the dev container and can be lost after 30 days.
- TypeScript pinned to 6.0.3 because typescript-eslint does not support 7.x yet.

**Next exact task:**

- Task 1.2, shared package schemas: `signupSchema`, `loginSchema`, `publicUserSchema`, API envelope types, with tests for valid input, bad email, password length bounds, and email normalisation.

### 2026-12-19 — Specification review and Phase 1 plan

**Goal:**

- Read all specs, identify gaps, propose repo structure and an exact Phase 1 plan. No coding.

**Implemented:**

- No application code. Planning document only.

**Files changed:**

- Added `docs/PHASE1_PLAN.md` (understanding, 25 gaps/risks, repo structure, Phase 1 tasks 1.1–1.6, decisions D1–D12).
- Updated `docs/PROGRESS.md` (this entry).

**Commands run:**

```bash
# Read-only inspection of the documentation set. No build, lint or test commands exist yet.
```

**Tests / checks:**

- None: there is no code to test yet.

**Known issues:**

- No repository or Git remote exists yet; only docs are present in the project folder.
- Highest-impact spec gaps: cross-site cookies in production, missing BM25 storage design, chunk filters vs schema, reprocessing vs unique chunk index, `extractedText` size limit. See `PHASE1_PLAN.md` §2.

**Next exact task:**

- After D1–D7 are approved: Task 1.1, repository bootstrap and tooling. Acceptance: `pnpm install`, `pnpm lint`, `pnpm typecheck`, `pnpm test` pass on a clean clone; CI runs the same; `.env.example` present; local MongoDB starts via Docker Compose.

## Handoff instructions

At the end of each Claude session, update this file with:

- What is genuinely complete.
- Exact files changed.
- Commands actually run and their results.
- Current bugs and blockers.
- The next small task with acceptance criteria.

Do not mark a feature complete merely because code was generated. It must be integrated and tested.
