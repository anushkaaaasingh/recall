import { describe, expect, it } from "vitest";
import { checkOllama, formatChecks, hasModel, ollamaNeeds } from "../src/scripts/lib/preflight";

const env = {
  EMBEDDING_PROVIDER: "ollama",
  EMBEDDING_MODEL: "embeddinggemma",
  CHAT_PROVIDER: "ollama",
  CHAT_MODEL: "gemma4:e4b",
  OLLAMA_URL: "http://127.0.0.1:11434",
};

const tags =
  (names: string[]): typeof fetch =>
  () =>
    Promise.resolve(Response.json({ models: names.map((name) => ({ name })) }));

const needs = { url: env.OLLAMA_URL, models: ["embeddinggemma", "gemma4:e4b"] };

describe("start:local preflight", () => {
  it("matches model names with or without the :latest tag", () => {
    expect(hasModel(["embeddinggemma:latest"], "embeddinggemma")).toBe(true);
    expect(hasModel(["gemma4:e4b"], "gemma4:e4b")).toBe(true);
    expect(hasModel(["gemma4:latest"], "gemma4:e4b")).toBe(false);
    expect(hasModel([], "embeddinggemma")).toBe(false);
  });

  it("needs Ollama only for providers set to ollama", () => {
    expect(ollamaNeeds(env)).toEqual({
      url: env.OLLAMA_URL,
      models: ["embeddinggemma", "gemma4:e4b"],
    });
    expect(ollamaNeeds({ ...env, CHAT_PROVIDER: "anthropic" })?.models).toEqual(["embeddinggemma"]);
    expect(ollamaNeeds({ ...env, EMBEDDING_PROVIDER: "voyage", CHAT_PROVIDER: "test" })).toBeNull();
  });

  it("passes when Ollama runs with both models installed", async () => {
    const results = await checkOllama(needs, tags(["embeddinggemma:latest", "gemma4:e4b"]));
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results).toHaveLength(3);
  });

  it("says which model to pull", async () => {
    const results = await checkOllama(needs, tags(["embeddinggemma:latest"]));
    const missing = results.filter((r) => !r.ok);
    expect(missing).toEqual([
      expect.objectContaining({ name: "Model gemma4:e4b", fix: "Run `ollama pull gemma4:e4b`." }),
    ]);
    expect(formatChecks(results)).toContain(
      "✗ Model gemma4:e4b: not installed\n    → Run `ollama pull gemma4:e4b`.",
    );
  });

  it("says how to start Ollama when it isn't reachable", async () => {
    const down: typeof fetch = () => Promise.reject(new TypeError("fetch failed"));
    const [result] = await checkOllama(needs, down);
    expect(result).toMatchObject({ name: "Ollama", ok: false });
    expect(result?.fix).toMatch(/ollama\.com\/download/);
    const bad: typeof fetch = () => Promise.resolve(new Response("nope", { status: 500 }));
    expect((await checkOllama(needs, bad))[0]?.ok).toBe(false);
  });
});
