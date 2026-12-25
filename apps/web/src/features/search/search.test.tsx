import type { DocumentDetail, SearchResponse, SearchResult } from "@recall/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeApi, json, renderApp, user, type FakeRoute } from "../../test/renderApp";
import { readSearchParams, toSearchRequest } from "./searchApi";

const ok = (data: unknown, status = 200) => json(status, { success: true, data });
const fail = (status: number, code: string, message: string) =>
  json(status, { success: false, error: { code, message } });

const DOC = "64b7f0c2a1b2c3d4e5f60718";
const CHUNK = "64b7f0c2a1b2c3d4e5f60799";
const COLLECTION = "64b7f0c2a1b2c3d4e5f60700";

function result(overrides: Partial<SearchResult> = {}): SearchResult {
  return {
    chunkId: CHUNK,
    documentId: DOC,
    title: "Fusion notes",
    type: "pdf",
    chunkIndex: 2,
    pageStart: 3,
    pageEnd: 4,
    snippet: {
      text: "Reciprocal rank fusion merges rankings.",
      highlights: [
        [11, 15],
        [16, 22],
      ],
      truncatedStart: true,
      truncatedEnd: false,
    },
    score: 0.032,
    ranks: { keyword: 1, semantic: 2 },
    ...overrides,
  };
}

function response(
  results: SearchResult[],
  meta: Partial<SearchResponse["meta"]> = {},
): SearchResponse {
  return {
    results,
    meta: {
      mode: "hybrid",
      degraded: [],
      candidatesCapped: false,
      timingsMs: { total: 42 },
      ...meta,
    },
  };
}

const doc: DocumentDetail = {
  id: DOC,
  type: "pdf",
  status: "ready",
  title: "Fusion notes",
  tags: [],
  collectionIds: [],
  createdAt: "2026-12-20T10:00:00.000Z",
  updatedAt: "2026-12-20T10:00:00.000Z",
};

/** Signed in, one collection, and the given search handler. */
function api(onSearch: FakeRoute, extra?: FakeRoute) {
  return fakeApi(async (req) => {
    if (req.path === "/auth/me") return ok({ user });
    if (req.path === "/collections") {
      return ok({
        items: [
          {
            id: COLLECTION,
            name: "Research",
            documentCount: 1,
            createdAt: doc.createdAt,
            updatedAt: doc.updatedAt,
          },
        ],
      });
    }
    if (req.path === "/search") return onSearch(req);
    const handled = await extra?.(req);
    return handled ?? fail(404, "NOT_FOUND", "Not found.");
  });
}

describe("search URL handling", () => {
  it("reads valid params, drops invalid ones and builds the API request", () => {
    const params = readSearchParams(
      new URLSearchParams("q=+rank+fusion+&mode=fuzzy&type=pdf&tag=ML&collectionId=nope"),
    );
    expect(params).toEqual({ q: "rank fusion", mode: "hybrid", type: "pdf", tag: "ml" });
    expect(toSearchRequest(params)).toEqual({
      query: "rank fusion",
      mode: "hybrid",
      filters: { type: ["pdf"], tags: ["ml"] },
      topK: 10,
    });
    expect(toSearchRequest(readSearchParams(new URLSearchParams("mode=keyword")))).toBeUndefined();
  });
});

describe("search page", () => {
  it("shows a prompt and does not search until there is a query", async () => {
    const calls = api(() => ok(response([])));
    renderApp("/search");
    expect(await screen.findByText(/Search the text of everything/)).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Hybrid" })).toBeChecked();
    expect(calls.some((c) => c.path === "/search")).toBe(false);
  });

  it("searches, shows result cards with highlights, and puts the search in the URL", async () => {
    const calls = api(() => ok(response([result()])));
    const { router } = renderApp("/search");
    await userEvent.type(await screen.findByLabelText("Search your library"), "rank fusion");
    await userEvent.click(screen.getByRole("button", { name: "Search" }));

    const card = (await screen.findByRole("link", { name: "Fusion notes" })).closest("article");
    if (!card) throw new Error("no card");
    expect(
      within(card).getByText(/PDF · Pages 3–4 · Matched by keyword #1, meaning #2/),
    ).toBeInTheDocument();
    const marks = card.querySelectorAll("mark");
    expect([...marks].map((m) => m.textContent)).toEqual(["rank", "fusion"]);
    expect(card).toHaveTextContent("… Reciprocal rank fusion merges rankings.");
    expect(screen.getByText(/1 passage · 42 ms/)).toBeInTheDocument();
    expect(router.state.location.search).toBe("?q=rank+fusion");
    expect(calls.find((c) => c.path === "/search")?.body).toEqual({
      query: "rank fusion",
      mode: "hybrid",
      filters: {},
      topK: 10,
    });
  });

  it("sends the mode and filters, and keeps them in the URL", async () => {
    const calls = api(() => ok(response([])));
    const { router } = renderApp("/search?q=fusion");
    await screen.findByText(/No passages matched/);
    await userEvent.click(screen.getByRole("radio", { name: "Keyword" }));
    await userEvent.selectOptions(screen.getByLabelText("Type"), "Note");
    await waitFor(() => {
      expect(screen.getByLabelText("Collection")).toBeEnabled();
    });
    await userEvent.selectOptions(screen.getByLabelText("Collection"), "Research");
    await waitFor(() => {
      expect(calls.filter((c) => c.path === "/search").at(-1)?.body).toEqual({
        query: "fusion",
        mode: "keyword",
        filters: { type: ["note"], collectionId: COLLECTION },
        topK: 10,
      });
    });
    expect(new URLSearchParams(router.state.location.search).get("mode")).toBe("keyword");
  });

  it("shows an empty state with suggestions", async () => {
    api(() => ok(response([])));
    renderApp("/search?q=nothing");
    expect(await screen.findByText(/No passages matched/)).toBeInTheDocument();
    expect(screen.getByText(/Try different words/)).toBeInTheDocument();
  });

  it("says when results are keyword matches only", async () => {
    api(() =>
      ok(
        response([result({ ranks: { keyword: 1 } })], {
          degraded: ["semantic"],
          degradedReason: "Meaning search needs MongoDB Atlas Vector Search.",
        }),
      ),
    );
    renderApp("/search?q=fusion");
    expect(
      await screen.findByText(/Showing keyword matches only. Meaning search needs MongoDB Atlas/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Matched by keyword #1$/)).toBeInTheDocument();
  });

  it("offers keyword search when meaning search is unavailable", async () => {
    const calls = api((req) =>
      (req.body as { mode: string }).mode === "semantic"
        ? fail(503, "SERVICE_UNAVAILABLE", "Meaning search isn't set up yet.")
        : ok(response([result()], { mode: "keyword" })),
    );
    renderApp("/search?q=fusion&mode=semantic");
    expect(await screen.findByRole("alert")).toHaveTextContent("Meaning search isn't set up yet.");
    await userEvent.click(screen.getByRole("button", { name: "Search by keyword instead" }));
    expect(await screen.findByRole("link", { name: "Fusion notes" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Keyword" })).toBeChecked();
    // 503 is not retried automatically.
    expect(
      calls.filter((c) => (c.body as { mode?: string } | undefined)?.mode === "semantic"),
    ).toHaveLength(1);
  });

  it("shows the rate-limit message without retrying", async () => {
    const calls = api(() =>
      fail(429, "RATE_LIMITED", "Too many searches. Please wait a moment and try again."),
    );
    renderApp("/search?q=fusion");
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many searches.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(calls.filter((c) => c.path === "/search")).toHaveLength(1);
  });

  it("shows a loading state while searching", async () => {
    let release: (r: Response) => void = () => undefined;
    api(() => new Promise<Response>((r) => (release = r)));
    renderApp("/search?q=fusion");
    expect(await screen.findByText("Searching…")).toBeInTheDocument();
    release(ok(response([result()])));
    expect(await screen.findByRole("link", { name: "Fusion notes" })).toBeInTheDocument();
  });

  it("never renders snippet text as HTML", async () => {
    api(() =>
      ok(
        response([
          result({
            snippet: {
              text: '<img src=x onerror="alert(1)"> fusion',
              highlights: [
                [31, 37],
                [100, 120],
              ],
              truncatedStart: false,
              truncatedEnd: false,
            },
          }),
        ]),
      ),
    );
    renderApp("/search?q=fusion");
    const card = (await screen.findByRole("link", { name: "Fusion notes" })).closest("article");
    expect(card?.querySelector("img")).toBeNull();
    expect(card).toHaveTextContent('<img src=x onerror="alert(1)"> fusion');
    expect([...(card?.querySelectorAll("mark") ?? [])].map((m) => m.textContent)).toEqual([
      "fusion",
    ]);
  });
});

describe("opening a result", () => {
  const passageRoutes: FakeRoute = (req) => {
    if (req.path === `/documents/${DOC}`) return ok({ document: doc });
    if (req.path === `/documents/${DOC}/chunks/${CHUNK}`) {
      return ok({
        chunk: {
          id: CHUNK,
          documentId: DOC,
          chunkIndex: 2,
          text: "The matched passage text.",
          pageStart: 3,
        },
      });
    }
    return fail(404, "NOT_FOUND", "Passage not found.");
  };

  it("opens the item with the matched passage focused, and links back to the results", async () => {
    api(() => ok(response([result()])), passageRoutes);
    const { router } = renderApp("/search?q=fusion");
    await userEvent.click(await screen.findByRole("link", { name: "Fusion notes" }));
    expect(router.state.location.pathname).toBe(`/library/${DOC}`);
    expect(router.state.location.search).toBe(`?chunk=${CHUNK}`);

    const passage = await screen.findByRole("region", { name: "Matched passage" });
    expect(await within(passage).findByText("The matched passage text.")).toBeInTheDocument();
    expect(within(passage).getByText("Page 3 · Passage 3")).toBeInTheDocument();
    const original = within(passage).getByRole("link", {
      name: /Open the original PDF\s*at page 3/,
    });
    expect(original).toHaveAttribute("href", `/api/documents/${DOC}/file#page=3`);
    expect(original).toHaveAttribute("rel", "noopener noreferrer");
    await waitFor(() => {
      expect(passage).toHaveFocus();
    });

    await userEvent.click(screen.getByRole("link", { name: "← Back to search results" }));
    expect(router.state.location.search).toBe("?q=fusion");
    expect(await screen.findByRole("link", { name: "Fusion notes" })).toBeInTheDocument();
  });

  it("explains when the passage no longer exists", async () => {
    api(() => ok(response([])), passageRoutes);
    renderApp(`/library/${DOC}?chunk=64b7f0c2a1b2c3d4e5f60000`);
    const passage = await screen.findByRole("region", { name: "Matched passage" });
    expect(
      await within(passage).findByText(/This passage is no longer available/),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "← Back to library" })).toBeInTheDocument();
  });

  it("ignores a malformed chunk id", async () => {
    const calls = api(() => ok(response([])), passageRoutes);
    renderApp(`/library/${DOC}?chunk=../../auth/me`);
    expect(await screen.findByRole("heading", { name: "Fusion notes" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Matched passage" })).toBeNull();
    expect(calls.some((c) => c.path.includes("/chunks/"))).toBe(false);
  });
});

describe("navigation", () => {
  it("has a Search link in the main navigation", async () => {
    api(() => ok(response([])));
    renderApp("/search");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Search" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
});
