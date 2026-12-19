import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { json } from "../test/renderApp";
import { ApiClientError, apiRequest } from "./api";

const schema = z.object({ ok: z.boolean() });

function stubFetch(impl: () => Promise<Response>) {
  const fetchMock = vi.fn(impl);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("apiRequest", () => {
  it("returns validated data and sends JSON to the same-origin API", async () => {
    const fetchMock = stubFetch(() =>
      Promise.resolve(json(200, { success: true, data: { ok: true } })),
    );
    await expect(apiRequest("/x", { method: "POST", body: { a: 1 }, schema })).resolves.toEqual({
      ok: true,
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/x");
    expect(init.credentials).toBe("same-origin");
    expect(init.body).toBe('{"a":1}');
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
  });

  it("maps the error envelope to ApiClientError with field errors", async () => {
    stubFetch(() =>
      Promise.resolve(
        json(400, {
          success: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid.",
            fieldErrors: { email: ["Bad."] },
          },
        }),
      ),
    );
    const err = await apiRequest("/x", { schema }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect(err).toMatchObject({
      status: 400,
      code: "VALIDATION_ERROR",
      message: "Invalid.",
      fieldErrors: { email: ["Bad."] },
    });
  });

  it("never surfaces a non-envelope error body", async () => {
    stubFetch(() =>
      Promise.resolve(new Response("<html>Bad Gateway: internal-host-7</html>", { status: 502 })),
    );
    const err = await apiRequest("/x", { schema }).catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 502, code: "INTERNAL_ERROR" });
    expect((err as Error).message).not.toContain("internal-host");
  });

  it("rejects success responses whose data has an unexpected shape", async () => {
    stubFetch(() => Promise.resolve(json(200, { success: true, data: { ok: "yes" } })));
    await expect(apiRequest("/x", { schema })).rejects.toMatchObject({ code: "INTERNAL_ERROR" });
  });

  it("reports network failures with a friendly message", async () => {
    stubFetch(() => Promise.reject(new TypeError("Failed to fetch")));
    await expect(apiRequest("/x", { schema })).rejects.toMatchObject({
      status: 0,
      code: "NETWORK_ERROR",
    });
  });
});
