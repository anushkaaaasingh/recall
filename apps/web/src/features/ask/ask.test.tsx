import type {
  AskResponse,
  ConversationDetail,
  ConversationSummary,
  DocumentDetail,
  Message,
} from "@recall/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeApi, json, renderApp, user, type FakeRoute } from "../../test/renderApp";

const ok = (data: unknown, status = 200) => json(status, { success: true, data });
const fail = (status: number, code: string, message: string, details?: Record<string, string>) =>
  json(status, { success: false, error: { code, message, ...(details ? { details } : {}) } });

const CONV = "64b7f0c2a1b2c3d4e5f60001";
const DOC = "64b7f0c2a1b2c3d4e5f60718";
const CHUNK = "64b7f0c2a1b2c3d4e5f60799";
const T = "2026-12-25T10:00:00.000Z";

const summary = (overrides: Partial<ConversationSummary> = {}): ConversationSummary => ({
  id: CONV,
  title: "How does BM25 work?",
  messageCount: 2,
  createdAt: T,
  updatedAt: T,
  ...overrides,
});
const question = (content: string, id = "64b7f0c2a1b2c3d4e5f61001"): Message => ({
  id,
  role: "user",
  content,
  citations: [],
  createdAt: T,
});
const answer = (overrides: Partial<Message> = {}): Message => ({
  id: "64b7f0c2a1b2c3d4e5f61002",
  role: "assistant",
  content: "BM25 normalises by document length [1]. An unknown marker [7] stays text.",
  citations: [
    {
      index: 1,
      chunkId: CHUNK,
      documentId: DOC,
      title: "Ranking notes",
      pageStart: 3,
      pageEnd: 4,
      excerpt: "BM25 normalises term frequency by length.",
    },
  ],
  insufficientEvidence: false,
  createdAt: T,
  ...overrides,
});
const doc: DocumentDetail = {
  id: DOC,
  type: "pdf",
  status: "ready",
  title: "Ranking notes",
  tags: [],
  collectionIds: [],
  createdAt: T,
  updatedAt: T,
};

function api(handler: FakeRoute, conversations: ConversationSummary[] = []) {
  return fakeApi(async (req) => {
    if (req.path === "/auth/me") return ok({ user });
    if (req.path.startsWith("/ai/conversations?")) {
      return ok({ items: conversations, page: 1, limit: 50, total: conversations.length });
    }
    if (req.path === `/documents/${DOC}`) return ok({ document: doc });
    if (req.path === "/collections") return ok({ items: [] });
    return handler(req);
  });
}

const detail = (
  messages: Message[],
  overrides: Partial<ConversationSummary> = {},
): ConversationDetail => ({
  conversation: summary({ messageCount: messages.length, ...overrides }),
  messages,
});

describe("Ask page", () => {
  it("shows the empty state and lists no conversations", async () => {
    api(() => fail(404, "NOT_FOUND", "Not found."));
    renderApp("/ask");
    expect(await screen.findByRole("heading", { name: "Ask your library" })).toBeInTheDocument();
    expect(await screen.findByText("No conversations yet.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask" })).toBeDisabled();
  });

  it("loads older conversations a page at a time with Show more", async () => {
    const make = (n: number) =>
      summary({ id: n.toString(16).padStart(24, "0"), title: `Conversation ${String(n)}` });
    const pages = [Array.from({ length: 50 }, (_, i) => make(i + 1)), [make(51)]];
    fakeApi((req) => {
      if (req.path === "/auth/me") return ok({ user });
      if (req.path.startsWith("/ai/conversations?")) {
        const page = Number(new URLSearchParams(req.path.split("?")[1]).get("page"));
        return ok({ items: pages[page - 1] ?? [], page, limit: 50, total: 51 });
      }
      return fail(404, "NOT_FOUND", "Not found.");
    });
    renderApp("/ask");
    expect(await screen.findByText("Conversation 50")).toBeInTheDocument();
    expect(screen.queryByText("Conversation 51")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByText("Conversation 51")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
  });

  it("asks a question, shows the pending state, then opens the conversation", async () => {
    let release: (() => void) | undefined;
    const response: AskResponse = {
      conversation: summary(),
      question: question("How does BM25 work?"),
      answer: answer(),
    };
    const calls = api(async (req) => {
      if (req.method === "POST" && req.path === "/ai/ask") {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return ok(response, 201);
      }
      if (req.path === `/ai/conversations/${CONV}`)
        return ok(detail([response.question, response.answer]));
      return fail(404, "NOT_FOUND", "Not found.");
    });
    const { router } = renderApp("/ask");
    const box = await screen.findByLabelText("Your question");
    await userEvent.type(box, "How does BM25 work?{Enter}");

    expect(await screen.findByText(/Finding passages in your library/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Answering…" })).toBeDisabled();
    release?.();

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/ask/${CONV}`);
    });
    expect(calls.find((c) => c.path === "/ai/ask")?.body).toEqual({
      question: "How does BM25 work?",
    });
    const article = await screen.findByRole("article");
    // [1] is a link to the cited passage; [7] has no citation, so it stays text.
    const marker = within(article).getByRole("link", {
      name: "Source 1: Ranking notes, Pages 3–4",
    });
    expect(marker).toHaveAttribute("href", `/library/${DOC}?chunk=${CHUNK}`);
    expect(article).toHaveTextContent("An unknown marker [7] stays text.");
    const sources = within(article).getByRole("region", { name: "Sources" });
    expect(
      within(sources).getByText("BM25 normalises term frequency by length."),
    ).toBeInTheDocument();
  });

  it("asks about one item from the URL and can switch back to the whole library", async () => {
    const calls = api((req) => {
      if (req.path === "/ai/ask")
        return fail(503, "SERVICE_UNAVAILABLE", "The answer service is unavailable right now.", {
          reason: "CHAT_UNAVAILABLE",
        });
      return fail(404, "NOT_FOUND", "Not found.");
    });
    const { router } = renderApp(`/ask?documentId=${DOC}`);
    expect(await screen.findByRole("link", { name: "Ranking notes" })).toBeInTheDocument();
    await userEvent.type(await screen.findByLabelText("Your question"), "What is on page 3?");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    await waitFor(() => {
      expect(calls.find((c) => c.path === "/ai/ask")?.body).toEqual({
        question: "What is on page 3?",
        documentId: DOC,
      });
    });
    // A failure keeps the question so it can be sent again.
    expect(await screen.findByRole("alert")).toHaveTextContent("unavailable right now");
    expect(screen.getByLabelText("Your question")).toHaveValue("What is on page 3?");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(calls.filter((c) => c.path === "/ai/ask")).toHaveLength(2);
    });

    await userEvent.click(
      screen.getByRole("button", { name: "Ask about the whole library instead" }),
    );
    expect(router.state.location.search).toBe("");
  });

  it("offers no retry when the answer service isn't set up", async () => {
    api((req) => {
      if (req.path === "/ai/ask") {
        return fail(
          503,
          "SERVICE_UNAVAILABLE",
          "Answering questions isn't set up on this server yet.",
          { reason: "CHAT_NOT_CONFIGURED" },
        );
      }
      return fail(404, "NOT_FOUND", "Not found.");
    });
    renderApp("/ask");
    await userEvent.type(await screen.findByLabelText("Your question"), "Anything?{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("isn't set up");
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("shows 'not enough evidence' differently from an answer", async () => {
    api((req) => {
      if (req.path === `/ai/conversations/${CONV}`) {
        return ok(
          detail([
            question("quantum chromodynamics"),
            answer({
              content: "I couldn't find anything in your library about this.",
              citations: [],
              insufficientEvidence: true,
            }),
          ]),
        );
      }
      return fail(404, "NOT_FOUND", "Not found.");
    });
    renderApp(`/ask/${CONV}`);
    const article = await screen.findByRole("article");
    expect(
      within(article).getByRole("heading", { name: "Not enough evidence in your library" }),
    ).toBeVisible();
    expect(within(article).queryByRole("region", { name: "Sources" })).not.toBeInTheDocument();
    expect(within(article).queryByRole("link")).not.toBeInTheDocument();
  });

  it("continues a conversation and appends the new turn", async () => {
    const first = [question("What is BM25?"), answer()];
    const followUp: AskResponse = {
      conversation: summary({ messageCount: 4 }),
      question: question("And length?", "64b7f0c2a1b2c3d4e5f61003"),
      answer: answer({
        id: "64b7f0c2a1b2c3d4e5f61004",
        content: "Longer documents score lower [1].",
      }),
    };
    const calls = api(
      (req) => {
        if (req.path === `/ai/conversations/${CONV}`) return ok(detail(first));
        if (req.path === "/ai/ask") return ok(followUp);
        return fail(404, "NOT_FOUND", "Not found.");
      },
      [summary()],
    );
    renderApp(`/ask/${CONV}`);
    await userEvent.type(await screen.findByLabelText("Ask a follow-up"), "And length?{Enter}");
    expect(await screen.findByText(/Longer documents score lower/)).toBeInTheDocument();
    expect(calls.find((c) => c.path === "/ai/ask")?.body).toEqual({
      conversationId: CONV,
      question: "And length?",
    });
    expect(screen.getAllByRole("article")).toHaveLength(2);
    expect(screen.getByLabelText("Ask a follow-up")).toHaveValue("");
  });

  it("renames and deletes a conversation with an inline confirmation", async () => {
    const calls = api(
      (req) => {
        if (req.method === "PATCH") return ok({ conversation: summary({ title: "BM25 basics" }) });
        if (req.method === "DELETE") return new Response(null, { status: 204 });
        if (req.path === `/ai/conversations/${CONV}`) return ok(detail([question("Q"), answer()]));
        return fail(404, "NOT_FOUND", "Not found.");
      },
      [summary()],
    );
    const { router } = renderApp(`/ask/${CONV}`);
    await userEvent.click(await screen.findByRole("button", { name: "Rename" }));
    const field = screen.getByLabelText("Conversation name");
    await userEvent.clear(field);
    await userEvent.type(field, "BM25 basics{Enter}");
    expect(
      await screen.findByRole("heading", { level: 1, name: "BM25 basics" }),
    ).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ title: "BM25 basics" });

    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/ask");
    });
  });

  it("says when a conversation doesn't exist", async () => {
    api(() => fail(404, "NOT_FOUND", "Conversation not found."));
    renderApp(`/ask/${CONV}`);
    expect(
      await screen.findByRole("heading", { name: "Conversation not found" }),
    ).toBeInTheDocument();
  });
});

describe("Item page", () => {
  it("links to asking about a ready item, and back from a cited passage", async () => {
    api((req) => {
      if (req.path === `/documents/${DOC}/chunks/${CHUNK}`) {
        return ok({
          chunk: {
            id: CHUNK,
            documentId: DOC,
            chunkIndex: 0,
            text: "Passage text.",
            pageStart: 3,
            pageEnd: 4,
          },
        });
      }
      return fail(404, "NOT_FOUND", "Not found.");
    });
    const { router } = renderApp(`/library/${DOC}`);
    const link = await screen.findByRole("link", { name: "Ask a question about this item" });
    expect(link).toHaveAttribute("href", `/ask?documentId=${DOC}`);
    await router.navigate(`/library/${DOC}?chunk=${CHUNK}`, { state: { backTo: `/ask/${CONV}` } });
    expect(await screen.findByRole("link", { name: "← Back to conversation" })).toHaveAttribute(
      "href",
      `/ask/${CONV}`,
    );
  });
});
