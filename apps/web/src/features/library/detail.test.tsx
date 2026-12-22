import type { CollectionWithCount, DocumentDetail } from "@recall/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeApi, json, renderApp, user, type FakeRoute } from "../../test/renderApp";

const ok = (data: unknown, status = 200) => json(status, { success: true, data });
const fail = (status: number, code: string, message: string) =>
  json(status, { success: false, error: { code, message } });

const ID = "64b7f0c2a1b2c3d4e5f60718";
const note: DocumentDetail = {
  id: ID,
  type: "note",
  status: "queued",
  title: "Reading list",
  noteText: "Original text",
  tags: ["ml"],
  collectionIds: [],
  createdAt: "2026-12-20T10:00:00.000Z",
  updatedAt: "2026-12-20T10:00:00.000Z",
};

function collection(id: string, name: string, documentCount = 0): CollectionWithCount {
  return {
    id,
    name,
    documentCount,
    createdAt: "2026-12-20T10:00:00.000Z",
    updatedAt: "2026-12-20T10:00:00.000Z",
  };
}

function deferred() {
  let resolve: (r: Response) => void = () => undefined;
  const promise = new Promise<Response>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function api(handler: FakeRoute, collections: CollectionWithCount[] = []) {
  return fakeApi((req) => {
    if (req.path === "/auth/me") return ok({ user });
    if (req.method === "GET" && req.path === "/collections") return ok({ items: collections });
    if (req.method === "GET" && req.path.startsWith("/documents?"))
      return ok({ items: [], page: 1, limit: 20, total: 0 });
    return handler(req);
  });
}

describe("document page", () => {
  it("shows the item's details with honest status", async () => {
    api(() => ok({ document: note }));
    renderApp(`/library/${ID}`);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Reading list" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Saved. Waiting for processing.")).toBeInTheDocument();
    expect(screen.getByLabelText("Note text", { selector: "textarea" })).toHaveValue(
      "Original text",
    );
    expect(screen.getByLabelText("Tags (optional)")).toHaveValue("ml");
  });

  it("says when an item doesn't exist (including other users' items)", async () => {
    api(() => fail(404, "NOT_FOUND", "Document not found."));
    renderApp(`/library/${ID}`);
    expect(await screen.findByRole("heading", { name: "Item not found" })).toBeInTheDocument();
  });

  it("shows metadata edits immediately and keeps them when the server agrees", async () => {
    const pending = deferred();
    const calls = api(({ method }) =>
      method === "PATCH" ? pending.promise : ok({ document: note }),
    );
    renderApp(`/library/${ID}`);
    const title = await screen.findByLabelText("Title");
    await userEvent.clear(title);
    await userEvent.type(title, "Renamed");
    await userEvent.clear(screen.getByLabelText("Tags (optional)"));
    await userEvent.type(screen.getByLabelText("Tags (optional)"), "A, b");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));

    // Optimistic: the heading changes before the server answers.
    expect(await screen.findByRole("heading", { level: 1, name: "Renamed" })).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({
      title: "Renamed",
      description: null,
      tags: ["a", "b"],
      collectionIds: [],
    });

    pending.resolve(ok({ document: { ...note, title: "Renamed", tags: ["a", "b"] } }));
    expect(await screen.findByText("Changes saved.")).toBeInTheDocument();
  });

  it("rolls the edit back and explains when the server refuses it", async () => {
    const pending = deferred();
    api(({ method }) => (method === "PATCH" ? pending.promise : ok({ document: note })));
    renderApp(`/library/${ID}`);
    const title = await screen.findByLabelText("Title");
    await userEvent.clear(title);
    await userEvent.type(title, "Renamed");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Renamed" })).toBeInTheDocument();

    pending.resolve(
      json(400, {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "The request is invalid.",
          fieldErrors: { collectionIds: ["One or more collections don't exist."] },
        },
      }),
    );
    expect(
      await screen.findByRole("heading", { level: 1, name: "Reading list" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Your changes were not saved.");
  });

  it("saves new note text on its own and says it will be processed again", async () => {
    const calls = api(({ method }) =>
      method === "PATCH"
        ? ok({ document: { ...note, noteText: "New text" } })
        : ok({ document: note }),
    );
    renderApp(`/library/${ID}`);
    const text = await screen.findByLabelText("Note text", { selector: "textarea" });
    await userEvent.clear(text);
    await userEvent.type(text, "New text");
    await userEvent.click(screen.getByRole("button", { name: "Save note text" }));
    expect(await screen.findByText("Note saved. It will be processed again.")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ noteText: "New text" });
  });

  it("asks for confirmation, can be cancelled, then deletes and returns to the library", async () => {
    const calls = api(({ method }) =>
      method === "DELETE" ? new Response(null, { status: 204 }) : ok({ document: note }),
    );
    const { router } = renderApp(`/library/${ID}`);
    await userEvent.click(await screen.findByRole("button", { name: "Delete item" }));
    const confirm = screen.getByRole("group", { name: /Delete “Reading list”/ });
    expect(within(confirm).getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Delete item" })).toHaveFocus();
    expect(calls.filter((c) => c.method === "DELETE")).toHaveLength(0);

    await userEvent.click(screen.getByRole("button", { name: "Delete item" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/library");
    });
    expect(await screen.findByText("Deleted “Reading list”.")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "DELETE")?.path).toBe(`/documents/${ID}`);
  });

  it("links a duplicate URL to the saved copy", async () => {
    api(({ method }) =>
      method === "POST"
        ? json(409, {
            success: false,
            error: {
              code: "CONFLICT",
              message: "You've already saved this URL.",
              details: { existingDocumentId: ID },
            },
          })
        : ok({ document: note }),
    );
    renderApp("/library/add?type=url");
    await userEvent.type(await screen.findByLabelText("Web address"), "https://example.com");
    await userEvent.click(screen.getByRole("button", { name: "Save web page" }));
    expect(await screen.findByRole("link", { name: "Open the saved copy" })).toHaveAttribute(
      "href",
      `/library/${ID}`,
    );
  });
});

describe("collections page", () => {
  const papers = collection("64b7f0c2a1b2c3d4e5f60701", "Papers", 2);
  const books = collection("64b7f0c2a1b2c3d4e5f60702", "Books", 0);

  it("lists collections with counts linking to their filtered library", async () => {
    api(() => ok({}), [books, papers]);
    renderApp("/collections");
    const link = await screen.findByRole("link", { name: "Papers" });
    expect(link).toHaveAttribute("href", `/library?collectionId=${papers.id}`);
    expect(screen.getByText("2 items")).toBeInTheDocument();
    expect(screen.getByText("0 items")).toBeInTheDocument();
  });

  it("shows an empty state", async () => {
    api(() => ok({}), []);
    renderApp("/collections");
    expect(await screen.findByRole("heading", { name: "No collections yet" })).toBeInTheDocument();
  });

  it("creates a collection and reports a duplicate name", async () => {
    let created = 0;
    const calls = api(({ method }) => {
      if (method !== "POST") return ok({});
      created += 1;
      return created === 1
        ? ok({ collection: collection("64b7f0c2a1b2c3d4e5f60703", "Reading") }, 201)
        : fail(409, "CONFLICT", "You already have a collection with this name.");
    });
    renderApp("/collections");
    const name = await screen.findByLabelText("New collection name");
    await userEvent.type(name, "  Reading ");
    await userEvent.click(screen.getByRole("button", { name: "Create collection" }));
    await waitFor(() => {
      expect(name).toHaveValue("");
    });
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ name: "Reading" });

    await userEvent.type(name, "reading");
    await userEvent.click(screen.getByRole("button", { name: "Create collection" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You already have a collection with this name.",
    );
  });

  it("renames optimistically and rolls back on a clash", async () => {
    const pending = deferred();
    api(({ method }) => (method === "PATCH" ? pending.promise : ok({})), [books, papers]);
    renderApp("/collections");
    await userEvent.click(await screen.findByRole("button", { name: "Rename Papers" }));
    const field = screen.getByLabelText("Collection name");
    await userEvent.clear(field);
    await userEvent.type(field, "Books");
    await userEvent.click(screen.getByRole("button", { name: "Save name" }));

    expect(await screen.findAllByRole("link", { name: "Books" })).toHaveLength(2);
    pending.resolve(fail(409, "CONFLICT", "You already have a collection with this name."));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You already have a collection with this name.",
    );
    // The rename form reopens with the error, and the list no longer shows the refused name.
    expect(screen.getAllByRole("link", { name: "Books" })).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("link", { name: "Papers" })).toBeInTheDocument();
  });

  it("confirms before deleting and says items are kept", async () => {
    const calls = api(
      ({ method }) => (method === "DELETE" ? new Response(null, { status: 204 }) : ok({})),
      [papers],
    );
    renderApp("/collections");
    await userEvent.click(await screen.findByRole("button", { name: "Delete Papers" }));
    const confirm = screen.getByRole("group", { name: "Confirm deleting Papers" });
    expect(confirm).toHaveTextContent("The 2 items in it stay in your library");
    await userEvent.click(within(confirm).getByRole("button", { name: "Yes, delete collection" }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === "DELETE")?.path).toBe(`/collections/${papers.id}`);
    });
  });
});
