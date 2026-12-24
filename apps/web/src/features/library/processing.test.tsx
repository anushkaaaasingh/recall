import type { DocumentDetail } from "@recall/shared";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeApi, json, renderApp, user, type FakeRoute } from "../../test/renderApp";
import { PROCESSING_POLL_MS } from "./documentsApi";
import { indexedSummary, statusDetail } from "./status";

const ok = (data: unknown) => json(200, { success: true, data });
const fail = (status: number, code: string, message: string) =>
  json(status, { success: false, error: { code, message } });

const ID = "64b7f0c2a1b2c3d4e5f60718";
function item(overrides: Partial<DocumentDetail> = {}): DocumentDetail {
  return {
    id: ID,
    type: "pdf",
    status: "queued",
    title: "Attention paper",
    tags: [],
    collectionIds: [],
    createdAt: "2026-12-20T10:00:00.000Z",
    updatedAt: "2026-12-20T10:00:00.000Z",
    ...overrides,
  };
}

function api(handler: FakeRoute) {
  return fakeApi((req) => {
    if (req.path === "/auth/me") return ok({ user });
    if (req.path === "/collections") return ok({ items: [] });
    return handler(req);
  });
}

const detailGets = (calls: { method: string; path: string }[]) =>
  calls.filter((c) => c.method === "GET" && c.path === `/documents/${ID}`).length;
const listGets = (calls: { method: string; path: string }[]) =>
  calls.filter((c) => c.method === "GET" && c.path.startsWith("/documents?")).length;

async function waitOnePoll() {
  await act(() => vi.advanceTimersByTimeAsync(PROCESSING_POLL_MS + 50));
}

describe("status helpers", () => {
  it("names the worker's real stage and falls back for unknown ones", () => {
    expect(statusDetail({ status: "processing", processingStage: "embedding" })).toBe(
      "Preparing it for search…",
    );
    expect(statusDetail({ status: "processing", processingStage: "something-new" })).toBe(
      "Processing…",
    );
    expect(statusDetail({ status: "processing" })).toBe("Processing…");
    expect(statusDetail({ status: "ready" })).toBeNull();
  });

  it("only reports counts the server sent, and only for ready items", () => {
    expect(indexedSummary({ status: "ready", pageCount: 12, chunkCount: 1 })).toBe(
      "12 pages · 1 passage",
    );
    expect(indexedSummary({ status: "ready", chunkCount: 3 })).toBe("3 passages");
    expect(indexedSummary({ status: "ready" })).toBeNull();
    expect(indexedSummary({ status: "processing", chunkCount: 3 })).toBeNull();
  });
});

describe("live processing status", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("follows an item from queued through its stages to ready, then stops checking", async () => {
    const states = [
      item(),
      item({ status: "processing", processingStage: "extracting" }),
      item({ status: "processing", processingStage: "embedding" }),
      item({ status: "ready", pageCount: 12, chunkCount: 34 }),
    ];
    let n = 0;
    const calls = api((req) => {
      if (req.path === `/documents/${ID}`) {
        const state = states[Math.min(n, states.length - 1)];
        n += 1;
        return ok({ document: state });
      }
      return ok({ items: [], page: 1, limit: 20, total: 0 });
    });
    renderApp(`/library/${ID}`);
    expect(await screen.findByText("Saved. Waiting for processing.")).toBeInTheDocument();
    expect(screen.getByText(/Statuses on this page update by themselves/)).toBeInTheDocument();

    await waitOnePoll();
    expect(await screen.findByText("Reading the content…")).toBeInTheDocument();
    await waitOnePoll();
    expect(await screen.findByText("Preparing it for search…")).toBeInTheDocument();
    await waitOnePoll();
    expect(await screen.findByText("Indexed: 12 pages · 34 passages")).toBeInTheDocument();
    expect(screen.getByText("Ready")).toBeInTheDocument();
    expect(screen.queryByText(/Statuses on this page update by themselves/)).toBeNull();

    const settled = detailGets(calls);
    await waitOnePoll();
    await waitOnePoll();
    expect(detailGets(calls)).toBe(settled);
  });

  it("does not poll the library when every item is finished", async () => {
    const calls = api(() =>
      ok({
        items: [
          item({ status: "ready", chunkCount: 2 }),
          item({
            id: "64b7f0c2a1b2c3d4e5f60719",
            status: "failed",
            processingError: { code: "PDF_ENCRYPTED", message: "This PDF is password-protected." },
          }),
        ],
        page: 1,
        limit: 20,
        total: 2,
      }),
    );
    renderApp("/library");
    expect(await screen.findByText(/2 passages/)).toBeInTheDocument();
    const before = listGets(calls);
    await waitOnePoll();
    await waitOnePoll();
    expect(listGets(calls)).toBe(before);
    expect(screen.queryByText(/Statuses on this page update by themselves/)).toBeNull();
  });

  it("polls the library while something is processing", async () => {
    let n = 0;
    const calls = api(() => {
      n += 1;
      const doc =
        n === 1
          ? item({ status: "processing", processingStage: "chunking" })
          : item({ status: "ready", chunkCount: 5 });
      return ok({ items: [doc], page: 1, limit: 20, total: 1 });
    });
    renderApp("/library");
    expect(await screen.findByText("Splitting it into passages…")).toBeInTheDocument();
    await waitOnePoll();
    expect(await screen.findByText(/5 passages/)).toBeInTheDocument();
    expect(listGets(calls)).toBeGreaterThanOrEqual(2);
  });
});

describe("retrying a failed item", () => {
  const failed = item({
    status: "failed",
    processingError: { code: "URL_FETCH_FAILED", message: "We couldn't reach that page." },
  });

  it("sends the retry, shows the item as queued, and offers no retry for other states", async () => {
    let retried = false;
    const calls = api((req) => {
      if (req.method === "POST" && req.path === `/documents/${ID}/reprocess`) {
        retried = true;
        return ok({ document: item() });
      }
      if (req.path === `/documents/${ID}`) return ok({ document: retried ? item() : failed });
      return ok({ items: [], page: 1, limit: 20, total: 0 });
    });
    renderApp(`/library/${ID}`);
    expect(await screen.findByText("We couldn't reach that page.")).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "Retry processing “Attention paper”" }),
    );
    expect(await screen.findByText("Saved. Waiting for processing.")).toBeInTheDocument();
    expect(calls.filter((c) => c.path === `/documents/${ID}/reprocess`)).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /Retry processing/ })).toBeNull();
  });

  it("shows the server's reason when a retry is refused", async () => {
    api((req) => {
      if (req.method === "POST")
        return fail(429, "RATE_LIMITED", "Too many retries. Please wait a while and try again.");
      if (req.path === `/documents/${ID}`) return ok({ document: failed });
      return ok({ items: [], page: 1, limit: 20, total: 0 });
    });
    renderApp(`/library/${ID}`);
    await userEvent.click(
      await screen.findByRole("button", { name: "Retry processing “Attention paper”" }),
    );
    expect(
      await screen.findByText("Too many retries. Please wait a while and try again."),
    ).toBeInTheDocument();
    expect(screen.getByText("Failed")).toBeInTheDocument();
  });

  it("offers no retry when retrying can't help, and keeps the reason", async () => {
    api((req) => {
      if (req.path === `/documents/${ID}`)
        return ok({
          document: item({
            status: "failed",
            processingError: {
              code: "PDF_ENCRYPTED",
              message: "This PDF is password-protected. Remove the password and upload it again.",
            },
          }),
        });
      return ok({ items: [], page: 1, limit: 20, total: 0 });
    });
    renderApp(`/library/${ID}`);
    expect(await screen.findByText(/This PDF is password-protected/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Retry processing/ })).toBeNull();
  });

  it("offers retry on failed rows in the library list", async () => {
    api((req) => {
      if (req.method === "POST") return ok({ document: item() });
      return ok({ items: [failed], page: 1, limit: 20, total: 1 });
    });
    renderApp("/library");
    const list = await screen.findByRole("list", { name: "" });
    expect(
      within(list).getByRole("button", { name: "Retry processing “Attention paper”" }),
    ).toBeInTheDocument();
  });
});
