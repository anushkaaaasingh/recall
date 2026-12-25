import { describe, expect, it } from "vitest";
import { normalizeAnswerText, splitMath } from "./answerText";

describe("normalizeAnswerText", () => {
  it("turns literal backslash-n paragraph breaks into real ones", () => {
    expect(normalizeAnswerText("First [1].\\n\\nSecond.")).toBe("First [1].\n\nSecond.");
    expect(normalizeAnswerText("Line one\\nLine two")).toBe("Line one\nLine two");
  });

  it("keeps LaTeX commands that start with \\n", () => {
    const tex = "$\\nu_j = \\sum_{i \\neq j} q_{ji}$ and $\\nabla f$";
    expect(normalizeAnswerText(tex)).toBe(tex);
  });

  it("handles a break right before a LaTeX command", () => {
    expect(normalizeAnswerText("a.\\n\\n$\\nu$")).toBe("a.\n\n$\\nu$");
  });

  it("leaves normal text alone", () => {
    expect(normalizeAnswerText("Plain answer.\n\nNext [2].")).toBe("Plain answer.\n\nNext [2].");
  });
});

describe("splitMath", () => {
  it("finds inline and display maths", () => {
    expect(splitMath("rate $\\rho = \\lambda/\\mu < 1$ so $$\\pi_i = (1-\\rho)\\rho^i$$.")).toEqual(
      [
        { kind: "text", value: "rate " },
        { kind: "math", value: "\\rho = \\lambda/\\mu < 1", display: false },
        { kind: "text", value: " so " },
        { kind: "math", value: "\\pi_i = (1-\\rho)\\rho^i", display: true },
        { kind: "text", value: "." },
      ],
    );
  });

  it("supports \\( \\) and \\[ \\]", () => {
    expect(splitMath("\\(x^2\\) and \\[y\\]").map((s) => s.kind)).toEqual(["math", "text", "math"]);
  });

  it("does not treat prices as maths", () => {
    expect(splitMath("costs $5 and $10 today")).toEqual([
      { kind: "text", value: "costs $5 and $10 today" },
    ]);
  });

  it("returns plain text unchanged", () => {
    expect(splitMath("no maths here [1]")).toEqual([{ kind: "text", value: "no maths here [1]" }]);
  });
});
