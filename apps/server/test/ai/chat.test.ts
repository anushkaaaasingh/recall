import { describe, expect, it } from "vitest";
import {
  AnthropicChatProvider,
  ChatError,
  createChatProvider,
  TestChatProvider,
  type ChatEnv,
} from "../../src/ai/chat";

type Captured = { url: string; headers: Headers; body: Record<string, unknown> };

/** A fetch that records the request and answers with the given status and JSON body. */
function fakeFetch(status: number, body: unknown, captured: Captured[] = []): typeof fetch {
  return (input, init) => {
    const request = new Request(input, init);
    return request.text().then((text) => {
      captured.push({
        url: request.url,
        headers: request.headers,
        body: JSON.parse(text) as Record<string, unknown>,
      });
      return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json", "retry-after": "0" },
      });
    });
  };
}

function message(text: string, overrides: Record<string, unknown> = {}) {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-6",
    content: [{ type: "text", text }],
    stop_reason: "end_turn",
    stop_sequence: null,
    stop_details: null,
    usage: { input_tokens: 1200, output_tokens: 80 },
    ...overrides,
  };
}

const goodAnswer = JSON.stringify({
  answer: "BM25 saturates term frequency [S1].",
  citationIds: ["S1"],
  insufficientEvidence: false,
});

function provider(fetch: typeof globalThis.fetch) {
  return new AnthropicChatProvider({
    apiKey: "sk-test-not-real",
    model: "claude-opus-5-6",
    effort: "medium",
    maxTokens: 8000,
    timeoutMs: 5000,
    fetch,
  });
}

const input = {
  system: "Answer only from the sources.",
  messages: [{ role: "user" as const, content: "Sources: [S1] … Question: what is BM25?" }],
};

describe("AnthropicChatProvider", () => {
  it("sends one structured-output request with effort, fallbacks and no sampling settings", async () => {
    const captured: Captured[] = [];
    const result = await provider(fakeFetch(200, message(goodAnswer), captured)).generateAnswer(
      input,
    );
    expect(result).toEqual({
      answer: "BM25 saturates term frequency [S1].",
      citationIds: ["S1"],
      insufficientEvidence: false,
      model: "claude-opus-5-6",
      usage: { inputTokens: 1200, outputTokens: 80 },
    });
    expect(captured).toHaveLength(1);
    const [request] = captured;
    expect(request?.url).toBe("https://api.anthropic.com/v1/messages");
    expect(request?.headers.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    // SDK 1.x sends the API key as a bearer token.
    expect(request?.headers.get("authorization")).toBe("Bearer sk-test-not-real");
    const body = request?.body ?? {};
    expect(body).toMatchObject({
      model: "claude-opus-5-6",
      max_tokens: 8000,
      fallbacks: "default",
      system: input.system,
      messages: input.messages,
      output_config: { effort: "medium", format: { type: "json_schema" } },
    });
    for (const key of ["temperature", "top_p", "top_k", "thinking", "tools", "stream"]) {
      expect(body).not.toHaveProperty(key);
    }
    const schema = (body.output_config as { format: { schema: { required: string[] } } }).format
      .schema;
    expect([...schema.required].sort()).toEqual(["answer", "citationIds", "insufficientEvidence"]);
  });

  it("reports the model that actually answered after a fallback", async () => {
    const result = await provider(
      fakeFetch(200, message(goodAnswer, { model: "claude-opus-4-8" })),
    ).generateAnswer(input);
    expect(result.model).toBe("claude-opus-4-8");
  });

  it.each([
    ["refusal", "CHAT_REFUSED"],
    ["max_tokens", "CHAT_BAD_OUTPUT"],
    ["schema_enforcement_failed", "CHAT_BAD_OUTPUT"],
    ["pause_turn", "CHAT_BAD_OUTPUT"],
  ])("never uses output when stop_reason is %s", async (stopReason, code) => {
    const body = message(stopReason === "refusal" ? "" : '{"answer": "cut sh', {
      stop_reason: stopReason,
      ...(stopReason === "refusal"
        ? { content: [], stop_details: { type: "refusal", category: null, explanation: null } }
        : {}),
    });
    await expect(provider(fakeFetch(200, body)).generateAnswer(input)).rejects.toMatchObject({
      code,
    });
  });

  it("rejects output that doesn't match the schema", async () => {
    const wrong = JSON.stringify({ answer: 42, citationIds: "S1" });
    const err = await provider(fakeFetch(200, message(wrong)))
      .generateAnswer(input)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ChatError);
    expect((err as ChatError).code).toBe("CHAT_BAD_OUTPUT");
  });

  it.each([
    [401, "CHAT_AUTH_FAILED"],
    [403, "CHAT_AUTH_FAILED"],
    [400, "CHAT_REQUEST_REJECTED"],
    [429, "CHAT_RATE_LIMITED"],
    [529, "CHAT_UNAVAILABLE"],
  ])("maps HTTP %i to %s with a safe message", async (status, code) => {
    const secret = "upstream detail with sk-test-not-real";
    const err = await provider(
      fakeFetch(status, { type: "error", error: { type: "error", message: secret } }),
    )
      .generateAnswer(input)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ChatError);
    const chatError = err as ChatError;
    expect(chatError.code).toBe(code);
    expect(chatError.userMessage).not.toContain("sk-");
    expect(chatError.message).not.toContain(secret);
  });

  it("maps network failures to CHAT_UNAVAILABLE", async () => {
    const failing: typeof fetch = () => Promise.reject(new TypeError("fetch failed"));
    await expect(provider(failing).generateAnswer(input)).rejects.toMatchObject({
      code: "CHAT_UNAVAILABLE",
    });
  });
});

describe("createChatProvider", () => {
  const env: ChatEnv = {
    CHAT_PROVIDER: "anthropic",
    CHAT_MODEL: "claude-opus-5-6",
    CHAT_EFFORT: "medium",
    CHAT_MAX_OUTPUT_TOKENS: 8000,
    CHAT_TIMEOUT_MS: 60000,
  };

  it("without a key, starts but answers with CHAT_NOT_CONFIGURED", async () => {
    const warnings: string[] = [];
    const chat = createChatProvider(env, { warn: (msg: string) => warnings.push(msg) });
    expect(warnings).toHaveLength(1);
    await expect(Promise.resolve().then(() => chat.generateAnswer(input))).rejects.toMatchObject({
      code: "CHAT_NOT_CONFIGURED",
      status: 503,
    });
  });

  it("builds the Anthropic or test provider from the env", () => {
    expect(createChatProvider({ ...env, ANTHROPIC_API_KEY: "sk-x" }).name).toBe("anthropic");
    expect(createChatProvider({ ...env, CHAT_PROVIDER: "test" }).name).toBe("test");
  });
});

describe("TestChatProvider", () => {
  it("cites the source labels in the last turn, or reports no evidence", async () => {
    const chat = new TestChatProvider();
    const cited = await chat.generateAnswer({
      system: "",
      messages: [
        {
          role: "user",
          content:
            '<source id="S2" title="a">x</source><source id="S1" title="b">y</source><source id="S2">',
        },
      ],
    });
    expect(cited).toMatchObject({ citationIds: ["S2", "S1"], insufficientEvidence: false });
    const none = await chat.generateAnswer({
      system: "",
      messages: [{ role: "user", content: "no sources" }],
    });
    expect(none).toMatchObject({ citationIds: [], insufficientEvidence: true });
    expect(chat.calls).toHaveLength(2);
  });
});
