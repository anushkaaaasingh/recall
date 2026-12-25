import type { Citation } from "@recall/shared";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { AnswerText } from "./AnswerText";

const citation: Citation = {
  index: 1,
  chunkId: "64b7f0c2a1b2c3d4e5f60799",
  documentId: "64b7f0c2a1b2c3d4e5f60718",
  title: "ctmc notes",
  pageStart: 1,
  pageEnd: 1,
  excerpt: "Local balance implies global balance.",
};

function renderAnswer(content: string) {
  return render(
    <MemoryRouter>
      <AnswerText content={content} citations={[citation]} backTo="/ask" />
    </MemoryRouter>,
  );
}

describe("AnswerText", () => {
  it("repairs literal \\n breaks and renders TeX with KaTeX", () => {
    const { container } = renderAnswer(
      "Intro.\\n\\nSum over $i \\neq j$ gives $\\pi_j \\nu_j$ [1].\\n\\n$$\\pi_i = (1-\\rho)\\rho^i$$",
    );
    const paragraphs = container.querySelectorAll("p");
    expect(paragraphs).toHaveLength(3);
    expect(paragraphs[0]?.textContent).toBe("Intro.");
    expect(container.querySelectorAll(".katex")).toHaveLength(3);
    expect(container.querySelectorAll(".katex-display")).toHaveLength(1);
    expect(container.textContent).not.toContain("$");
    expect(screen.getByRole("link", { name: /Source 1: ctmc notes/ })).toBeInTheDocument();
  });

  it("refuses TeX that would add links or markup", () => {
    const { container } = renderAnswer("See $\\href{javascript:alert(1)}{x}$ and $<b>hi</b>$.");
    expect(container.querySelector("a[href^='javascript']")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
  });

  it("leaves prices as text", () => {
    renderAnswer("It costs $5 and $10.");
    expect(screen.getByText("It costs $5 and $10.")).toBeInTheDocument();
  });
});
