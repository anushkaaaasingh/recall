# Evaluation set

Used by the Week 6 evaluation scripts (PHASE6_PLAN Tasks 6.2 and 6.3).

- **`corpus/`:** 27 documents adapted from MDN Web Docs (CC BY-SA 2.5; see `corpus/ATTRIBUTION.md`).
  - 18 are notes (`.txt`), 7 are web pages (`.html`) and 2 are PDFs (`.pdf`). Each PDF has a `.pdf.txt` copy of its text for review.
  - `manifest.json` gives each document's id, item type, title and source.
- **`queries.json`:** 40 questions.
  - 32 are answerable (`q01`–`q32`). Each names its relevant passages by document id and an exact anchor phrase.
  - 8 have no answer in the corpus (`u01`–`u08`). They test that Recall says so instead of guessing.

**Rebuild the corpus:** download the pages listed in `scripts/build-eval-corpus.py` at the pinned commit, then run `python3 -I scripts/build-eval-corpus.py <download dir>`. The output is deterministic.

**Checks:** `apps/server/test/eval-dataset.test.ts` checks that:

- the files validate against their schemas;
- every anchor appears exactly once in its document, as extracted by the worker's own extractors;
- every anchor sits whole inside at least one chunk.

**Limits:**

- **Small set.** With 40 questions, the metrics are rough. Report the sample size next to every number.
- **Same author.** The questions and labels were written by the same assistant that built Recall. Anchors were chosen from the text before any retrieval was run.

## Measuring search quality

```bash
# In .env: EVAL_MONGODB_URI (a separate database, see .env.example) and your embedding settings.
docker compose up -d mongodb        # Atlas Local, so meaning search runs
pnpm eval:retrieval
```

- **What it does:** indexes the corpus for a throwaway evaluation user through the real worker pipeline (web pages are served from a local server), then runs the 40 questions in keyword, meaning and hybrid mode, top 10. Definitions are in `docs/AI_SEARCH.md` §10.
- **Output:** a table on the console and the full report, with per-question ranks, in `eval/results/` (not committed).
- **Cost with Voyage:** the corpus is about 65,000 tokens plus 40 short queries, a fraction of a cent at list prices, and inside the free allowance.
- **Safety:** it refuses to run when `EVAL_MONGODB_URI` equals `MONGODB_URI`, and only deletes data belonging to its own fixed evaluation user.
- **Test embeddings:** with `EMBEDDING_PROVIDER=test` the run still works, but it prints a note that the meaning and hybrid numbers don't measure real meaning search, and it suggests no `SEMANTIC_MIN_SCORE`.

## Measuring answers

```bash
pnpm eval:answers --dry-run   # free: the test chat provider, checks the harness only
pnpm eval:answers             # your configured model: shows the estimated cost, then asks
```

- **What it does:** indexes the corpus like `eval:retrieval`, then puts every question through the same answer logic as `POST /api/ai/ask` (`answerQuestion` in `apps/server/src/ai/answer.ts`).
- **Answerable questions:** how many are answered rather than reported as insufficient evidence, how often a labelled passage was in the context, citation precision (cited passages that are labelled) and citation recall (labels whose passage was cited).
- **Unanswerable questions:** how many are correctly reported as insufficient evidence.
- **Usage:** real token counts from the provider and cost at list prices (`apps/server/src/eval/pricing.ts`). Output tokens include thinking.
- **Cost (D39):** before a paid run it builds every real prompt, prints the estimated input tokens and a cost range, and asks. Without a terminal to answer, it cancels; `--yes` skips the question. With Claude Opus 5.6 at effort medium, the estimate on this corpus is $1.40 with short answers, up to $7.00 if every answer used the 8,000-token cap.
- **Privacy:** it prints and saves scores, ids and counts, never answer text.

**Reading the citation numbers:** labels mark one passage per fact. A citation of another passage that also supports the claim counts as not relevant, so citation precision is a lower bound. Check the questions listed under "Answered with no labelled citation" by hand before drawing conclusions.
