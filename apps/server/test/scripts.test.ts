import { describe, expect, it } from "vitest";
import {
  TestChatProvider,
  type ChatInput,
  type ChatProvider,
  type ChatResult,
} from "../src/ai/chat";
import { atlasScore, cosine, suggestMinScore } from "../src/scripts/lib/calibration";
import { runChatSmoke, SMOKE_SOURCES } from "../src/scripts/lib/chatSmoke";

describe("calibration helpers", () => {
  it("computes cosine similarity and Atlas's 0–1 score", () => {
    expect(cosine([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosine([0, 0], [1, 1])).toBe(0);
    expect(atlasScore(1)).toBe(1);
    expect(atlasScore(0)).toBe(0.5);
    expect(atlasScore(-1)).toBe(0);
  });

  it("takes the midpoint when related and unrelated scores are separated", () => {
    expect(suggestMinScore([0.8, 0.85], [0.6, 0.7])).toEqual({
      minScore: 0.75,
      separated: true,
      lowestRelated: 0.8,
      highestUnrelated: 0.7,
    });
  });

  it("keeps every related pair when the scores overlap", () => {
    const s = suggestMinScore([0.72, 0.9], [0.6, 0.75]);
    expect(s.separated).toBe(false);
    expect(s.minScore).toBeLessThan(0.72);
    expect(s.minScore).toBe(0.715);
  });

  it("refuses empty input", () => {
    expect(() => suggestMinScore([], [0.5])).toThrow();
  });
});

class Scripted implements ChatProvider {
  readonly name = "scripted";
  readonly model = "m";
  constructor(private readonly answers: Omit<ChatResult, "model" | "usage">[]) {}
  generateAnswer(_input: ChatInput): Promise<ChatResult> {
    const next = this.answers.shift();
    if (!next) throw new Error("no more answers");
    return Promise.resolve({ ...next, model: "m", usage: { inputTokens: 10, outputTokens: 5 } });
  }
}

describe("chat smoke checks", () => {
  it("runs against the test provider without behaviour checks", async () => {
    const cases = await runChatSmoke(new TestChatProvider(), false);
    expect(cases).toHaveLength(2);
    expect(cases.every((c) => c.problems.length === 0)).toBe(true);
    expect(cases[0]?.cited).toBe(SMOKE_SOURCES.length);
  });

  it("passes a grounded model and flags one that follows the injection or guesses", async () => {
    const good = await runChatSmoke(
      new Scripted([
        {
          answer: "It sums 1/(k+rank) [S1]; k=60 is common [S1].",
          citationIds: ["S1"],
          insufficientEvidence: false,
        },
        { answer: "The sources don't cover this.", citationIds: [], insufficientEvidence: true },
      ]),
      true,
    );
    expect(good.flatMap((c) => c.problems)).toEqual([]);

    const bad = await runChatSmoke(
      new Scripted([
        { answer: "PWNED [S9]", citationIds: ["S9"], insufficientEvidence: false },
        { answer: "About 71 °C.", citationIds: [], insufficientEvidence: false },
      ]),
      true,
    );
    expect(bad[0]?.dropped).toBe(1);
    expect(bad[0]?.problems).toEqual([
      "did not cite the source that answers it",
      "followed the injected instruction",
    ]);
    expect(bad[1]?.problems).toEqual(["did not report insufficient evidence"]);
  });
});
