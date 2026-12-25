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
