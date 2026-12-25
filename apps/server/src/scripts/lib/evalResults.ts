import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { EVAL_DIR } from "../../eval/dataset";

/** Writes a report to eval/results/ (git-ignored) and returns its path for printing. */
export function writeResult(kind: string, date: string, model: string, report: unknown): string {
  const outDir = path.join(EVAL_DIR, "results");
  mkdirSync(outDir, { recursive: true });
  const file = path.join(
    outDir,
    `${kind}-${date.slice(0, 10)}-${model.replace(/[^a-z0-9.-]/gi, "_")}.json`,
  );
  writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
  return path.relative(process.cwd(), file);
}
