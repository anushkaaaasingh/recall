/**
 * Checks before `pnpm start:local` (local-only setup, decided 2026-12-25). Each failure says
 * exactly what to do. Network calls go only to the configured Ollama URL on this computer.
 */
import { z } from "zod";

export type CheckResult = { name: string; ok: boolean; detail: string; fix?: string };

const tagsSchema = z.object({ models: z.array(z.object({ name: z.string() })) });

/** Ollama lists `embeddinggemma:latest`; `.env` usually says `embeddinggemma`. */
export function hasModel(installed: readonly string[], wanted: string): boolean {
  const norm = (name: string) => (name.includes(":") ? name : `${name}:latest`);
  return installed.some((name) => norm(name) === norm(wanted));
}

export type OllamaNeeds = { url: string; models: string[] };

/** Which Ollama models the configuration needs, if any. */
export function ollamaNeeds(env: {
  EMBEDDING_PROVIDER: string;
  EMBEDDING_MODEL: string;
  CHAT_PROVIDER: string;
  CHAT_MODEL: string;
  OLLAMA_URL: string;
}): OllamaNeeds | null {
  const models = [
    ...(env.EMBEDDING_PROVIDER === "ollama" ? [env.EMBEDDING_MODEL] : []),
    ...(env.CHAT_PROVIDER === "ollama" ? [env.CHAT_MODEL] : []),
  ];
  return models.length > 0 ? { url: env.OLLAMA_URL, models } : null;
}

export async function checkOllama(
  needs: OllamaNeeds,
  fetchImpl: typeof fetch = fetch,
): Promise<CheckResult[]> {
  let installed: string[];
  try {
    const res = await fetchImpl(new URL("/api/tags", needs.url), {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`HTTP ${String(res.status)}`);
    installed = tagsSchema.parse(await res.json()).models.map((m) => m.name);
  } catch {
    return [
      {
        name: "Ollama",
        ok: false,
        detail: `not reachable at ${needs.url}`,
        fix: "Install it from https://ollama.com/download and open it (or run `ollama serve`).",
      },
    ];
  }
  return [
    { name: "Ollama", ok: true, detail: `running at ${needs.url}` },
    ...needs.models.map((model) =>
      hasModel(installed, model)
        ? { name: `Model ${model}`, ok: true, detail: "installed" }
        : {
            name: `Model ${model}`,
            ok: false,
            detail: "not installed",
            fix: `Run \`ollama pull ${model}\`.`,
          },
    ),
  ];
}

export function formatChecks(results: readonly CheckResult[]): string {
  return results
    .map(
      (r) =>
        `${r.ok ? "✓" : "✗"} ${r.name}: ${r.detail}${r.ok || !r.fix ? "" : `\n    → ${r.fix}`}`,
    )
    .join("\n");
}
