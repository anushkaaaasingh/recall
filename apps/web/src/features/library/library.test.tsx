import type { DocumentSummary } from "@recall/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { fakeApi, json, renderApp, user, type FakeRoute } from "../../test/renderApp";
import { precheckPdf } from "./AddPage";
import { readFilters } from "./LibraryPage";

const ok = (data: unknown) => json(200, { success: true, data });

function doc(overrides: Partial<DocumentSummary> = {}): DocumentSummary {
  return {
    id: "64b7f0c2a1b2c3d4e5f60718",
    type: "note",
    status: "queued",
    title: "A note",
    tags: [],
    collectionIds: [],
    processingStage: "awaiting-extraction",
    createdAt: "2026-12-20T10:00:00.000Z",
    updatedAt: "2026-12-20T10:00:00.000Z",
    ...overrides,
  };
}

const page = (items: DocumentSummary[], total = items.length, pageNo = 1) =>
  ok({ items, page: pageNo, limit: 20, total });

const papers = {
  id: "64b7f0c2a1b2c3d4e5f60799",
  name: "Papers",
  documentCount: 1,
  createdAt: "2026-12-20T10:00:00.000Z",
  updatedAt: "2026-12-20T10:00:00.000Z",
};

/** Signed in, one collection, and whatever the test says for everything else. */
function api(handler: FakeRoute) {
  return fakeApi((req) => {
    if (req.path === "/auth/me") return ok({ user });
    if (req.path === "/collections") return ok({ items: [papers] });
    return handler(req);
  });
}

const listCalls = (calls: { method: string; path: string }[]) =>
  calls.filter((c) => c.method === "GET" && c.path.startsWith("/documents")).map((c) => c.path);

describe("readFilters", () => {
  it("keeps valid URL filters and drops invalid ones instead of sending them", () => {
    const filters = readFilters(
      new URLSearchParams("type=pdf&status=bogus&tag=ML&page=0&sortBy=title&evil=1"),
    );
    expect(filters).toEqual({ type: "pdf", tag: "ml", sortBy: "title" });
  });
});

describe("library page", () => {
  it("lists items with honest status text and the one-time processing notice", async () => {
    api(() =>
      page([
        doc({ title: "Queued note" }),
        doc({
          id: "64b7f0c2a1b2c3d4e5f60719",
          type: "pdf",
          title: "Broken",
          status: "failed",
          sizeBytes: 2048,
          processingError: { code: "QUEUE_UNAVAILABLE", message: "We couldn't queue this item." },
        }),
      ]),
    );
    renderApp("/library");
    const list = await screen.findByRole("list", { name: "" });
    expect(within(list).getByText("Queued note")).toBeInTheDocument();
    expect(within(list).getByText("Saved. Waiting for processing.")).toBeInTheDocument();
    expect(within(list).getByText("We couldn't queue this item.")).toBeInTheDocument();
    expect(within(list).getByText("Failed")).toBeInTheDocument();
    expect(
      screen.getAllByText(/Recall reads and indexes new items in the background/),
    ).toHaveLength(1);
  });

  it("turns filter changes into the API query and starts again from page 1", async () => {
    const calls = api(() => page([doc()], 45));
    const { router } = renderApp("/library?page=2");
    await screen.findByText("A note");

    await userEvent.selectOptions(screen.getByLabelText("Type"), "pdf");
    await waitFor(() => {
      expect(router.state.location.search).toBe("?type=pdf");
    });
    await userEvent.selectOptions(screen.getByLabelText("Collection"), "Papers");
    await userEvent.selectOptions(screen.getByLabelText("Sort"), "Title A–Z");
    await userEvent.type(screen.getByLabelText("Search titles and descriptions"), "c++");
    await userEvent.click(screen.getByRole("button", { name: "Search" }));

    const lastQuery = () =>
      Object.fromEntries(new URLSearchParams((listCalls(calls).at(-1) ?? "").split("?")[1]));
    await waitFor(() => {
      expect(lastQuery()).toEqual({
        type: "pdf",
        collectionId: papers.id,
        sortBy: "title",
        sortOrder: "asc",
        q: "c++",
        limit: "20",
      });
    });
    expect(listCalls(calls)[0]).toBe("/documents?page=2&limit=20");
  });

  it("paginates with Previous and Next", async () => {
    const calls = api(({ path }) =>
      path.includes("page=2") ? page([doc({ title: "Second page" })], 25, 2) : page([doc()], 25),
    );
    renderApp("/library");
    await screen.findByText("Page 1 of 2");
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Second page")).toBeInTheDocument();
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
    expect(listCalls(calls)).toContain("/documents?page=2&limit=20");
  });

  it("shows a first-run empty state with a real Add action", async () => {
    api(() => page([]));
    renderApp("/library");
    expect(
      await screen.findByRole("heading", { name: "Your library is empty" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add your first item" })).toHaveAttribute(
      "href",
      "/library/add",
    );
  });

  it("explains a filtered empty result and can clear the filters", async () => {
    api(() => page([]));
    const { router } = renderApp("/library?tag=missing");
    expect(
      await screen.findByRole("heading", { name: "Nothing matches these filters" }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => {
      expect(router.state.location.search).toBe("");
    });
  });

  it("shows a safe error with a retry", async () => {
    let attempts = 0;
    api(() => {
      attempts += 1;
      return attempts === 1
        ? json(500, {
            success: false,
            error: { code: "INTERNAL_ERROR", message: "Something went wrong. Please try again." },
          })
        : page([doc()]);
    });
    renderApp("/library");
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("A note")).toBeInTheDocument();
  });
});

describe("add a note", () => {
  it("validates on the client with the shared schema and sends nothing", async () => {
    const calls = api(() => page([]));
    renderApp("/library/add?type=note");
    await userEvent.click(await screen.findByRole("button", { name: "Save note" }));
    expect(screen.getByLabelText("Title")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Title")).toHaveFocus();
    expect(screen.getByLabelText("Note text")).toHaveAccessibleDescription(
      "Note text is required.",
    );
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });

  it("maps server field errors onto the form", async () => {
    api(({ method }) =>
      method === "POST"
        ? json(400, {
            success: false,
            error: {
              code: "VALIDATION_ERROR",
              message: "The request is invalid.",
              fieldErrors: { collectionIds: ["One or more collections don't exist."] },
            },
          })
        : page([]),
    );
    renderApp("/library/add?type=note");
    await userEvent.type(await screen.findByLabelText("Title"), "T");
    await userEvent.type(screen.getByLabelText("Note text"), "Body");
    await userEvent.click(screen.getByRole("checkbox", { name: "Papers" }));
    await userEvent.click(screen.getByRole("button", { name: "Save note" }));
    expect(await screen.findByText("One or more collections don't exist.")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("The request is invalid.");
  });

  it("saves, sends normalised input and returns to the library with a confirmation", async () => {
    const calls = api(({ method }) =>
      method === "POST"
        ? json(201, {
            success: true,
            data: { document: { ...doc({ title: "Reading" }), noteText: "Body" } },
          })
        : page([doc({ title: "Reading" })]),
    );
    const { router } = renderApp("/library/add?type=note");
    await userEvent.type(await screen.findByLabelText("Title"), "  Reading ");
    await userEvent.type(screen.getByLabelText("Note text"), "Body");
    await userEvent.type(screen.getByLabelText("Tags (optional)"), "ML, ml , papers");
    await userEvent.click(screen.getByRole("checkbox", { name: "Papers" }));
    await userEvent.click(screen.getByRole("button", { name: "Save note" }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/library");
    });
    expect(await screen.findByText("Saved “Reading”.")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      title: "Reading",
      text: "Body",
      tags: ["ml", "papers"],
      collectionIds: [papers.id],
    });
  });
});

describe("save a web page", () => {
  it("rejects a non-http address before sending", async () => {
    const calls = api(() => page([]));
    renderApp("/library/add?type=url");
    await userEvent.type(await screen.findByLabelText("Web address"), "ftp://example.com");
    await userEvent.click(screen.getByRole("button", { name: "Save web page" }));
    expect(screen.getByLabelText("Web address")).toHaveAccessibleDescription(
      "Enter a full http:// or https:// URL.",
    );
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });

  it("explains a duplicate", async () => {
    api(({ method }) =>
      method === "POST"
        ? json(409, {
            success: false,
            error: {
              code: "CONFLICT",
              message: "You've already saved this URL.",
              details: { existingDocumentId: "64b7f0c2a1b2c3d4e5f60718" },
            },
          })
        : page([]),
    );
    renderApp("/library/add?type=url");
    await userEvent.type(await screen.findByLabelText("Web address"), "https://example.com");
    await userEvent.click(screen.getByRole("button", { name: "Save web page" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("You've already saved this URL.");
  });
});

/** Minimal XMLHttpRequest double: records the request and lets the test answer it. */
class FakeXhr {
  static last: FakeXhr | undefined;
  upload = new EventTarget();
  private listeners = new EventTarget();
  status = 0;
  responseText = "";
  responseType = "";
  withCredentials = false;
  method = "";
  url = "";
  body: FormData | undefined;
  headers: Record<string, string> = {};
  constructor() {
    FakeXhr.last = this;
  }
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  addEventListener(type: string, fn: EventListener) {
    this.listeners.addEventListener(type, fn);
  }
  send(body: FormData) {
    this.body = body;
  }
  abort() {
    this.listeners.dispatchEvent(new Event("abort"));
  }
  progress(loaded: number, total: number) {
    const event = Object.assign(new Event("progress"), { lengthComputable: true, loaded, total });
    this.upload.dispatchEvent(event);
  }
  respond(status: number, body: unknown) {
    this.status = status;
    this.responseText = JSON.stringify(body);
    this.listeners.dispatchEvent(new Event("load"));
  }
}

const pdfFile = (name = "Report.pdf", size = 10) =>
  new File([new Uint8Array(size).fill(0x25)], name, { type: "application/pdf" });

describe("upload a PDF", () => {
  it("pre-checks name, emptiness and size without uploading", () => {
    expect(precheckPdf(new File([], ""))).toBe("Choose a PDF file to upload.");
    expect(precheckPdf(pdfFile("notes.txt"))).toBe("Only PDF files can be uploaded.");
    expect(precheckPdf(pdfFile("empty.pdf", 0))).toBe("This file is empty.");
    const huge = pdfFile("huge.pdf");
    Object.defineProperty(huge, "size", { value: 26 * 1024 * 1024 });
    expect(precheckPdf(huge)).toBe("PDFs can be at most 25 MB.");
    expect(precheckPdf(pdfFile())).toBeNull();
  });

  it("shows a pre-check error on the file field and sends nothing", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    FakeXhr.last = undefined;
    api(() => page([]));
    renderApp("/library/add?type=pdf");
    await userEvent.upload(await screen.findByLabelText("PDF file"), pdfFile("notes.txt"), {
      applyAccept: false,
    });
    expect(screen.getByLabelText("PDF file")).toHaveAccessibleDescription(
      "Only PDF files can be uploaded.",
    );
    await userEvent.click(screen.getByRole("button", { name: "Upload PDF" }));
    expect(FakeXhr.last).toBeUndefined();
  });

  it("uploads fields then the file, shows progress, and returns to the library", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    api(() => page([]));
    const { router } = renderApp("/library/add?type=pdf");
    await userEvent.upload(await screen.findByLabelText("PDF file"), pdfFile());
    await userEvent.type(screen.getByLabelText("Tags (optional)"), "q4, Finance");
    await userEvent.click(screen.getByRole("button", { name: "Upload PDF" }));

    const xhr = FakeXhr.last;
    if (!xhr?.body) throw new Error("No upload was sent");
    expect(xhr.method).toBe("POST");
    expect(xhr.url).toBe("/api/documents/upload");
    expect([...xhr.body.keys()]).toEqual(["tags", "tags", "file"]);
    expect(xhr.body.getAll("tags")).toEqual(["q4", "finance"]);

    xhr.progress(5, 10);
    expect(await screen.findByText("Uploading… 50%")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Cancel" })).not.toBeInTheDocument();

    xhr.respond(201, {
      success: true,
      data: { document: doc({ type: "pdf", title: "Report", sizeBytes: 10 }) },
    });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/library");
    });
    expect(await screen.findByText("Saved “Report”.")).toBeInTheDocument();
  });

  it("shows the server's file verdict on the file field", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    api(() => page([]));
    renderApp("/library/add?type=pdf");
    await userEvent.upload(await screen.findByLabelText("PDF file"), pdfFile("fake.pdf"));
    await userEvent.click(screen.getByRole("button", { name: "Upload PDF" }));
    FakeXhr.last?.respond(415, {
      success: false,
      error: { code: "UNSUPPORTED_FILE_TYPE", message: "Only PDF files can be uploaded." },
    });
    await waitFor(() => {
      expect(screen.getByLabelText("PDF file")).toHaveAccessibleDescription(
        "Only PDF files can be uploaded.",
      );
    });
    expect(screen.getByRole("button", { name: "Upload PDF" })).toBeEnabled();
  });
});

describe("dashboard", () => {
  it("shows real counts by status, recent items and working Add actions", async () => {
    const calls = api(({ path }) => {
      if (path.includes("status=queued")) return page([doc()], 3);
      if (path.includes("status=failed")) return page([doc()], 1);
      if (path.includes("status=")) return page([], 0);
      return page([doc({ title: "Newest" })], 4);
    });
    renderApp("/");
    expect(await screen.findByText("Newest")).toBeInTheDocument();
    const counts = screen.getByRole("region", { name: "Your library" });
    await waitFor(() => {
      expect(within(counts).getByText("Queued").nextSibling).toHaveTextContent("3");
    });
    expect(within(counts).getByText("Failed").nextSibling).toHaveTextContent("1");
    expect(within(counts).getByText("Ready").nextSibling).toHaveTextContent("0");
    expect(screen.getByRole("link", { name: "Upload a PDF" })).toHaveAttribute(
      "href",
      "/library/add?type=pdf",
    );
    expect(listCalls(calls)).toContain("/documents?limit=5");
  });
});
