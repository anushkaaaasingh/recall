import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { vi } from "vitest";
import { routes } from "../app/routes";

export type FakeRoute = (req: {
  method: string;
  path: string;
  body: unknown;
}) => Response | Promise<Response>;

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export const user = {
  id: "507f1f77bcf86cd799439011",
  name: "Ada Lovelace",
  email: "ada@example.com",
  createdAt: "2026-12-19T05:00:00.000Z",
};

export const signedOut = () =>
  json(401, {
    success: false,
    error: { code: "UNAUTHENTICATED", message: "You need to sign in to continue." },
  });

/** Replaces fetch with a handler and records every call. */
export function fakeApi(handler: FakeRoute) {
  const calls: { method: string; path: string; body: unknown; init: RequestInit | undefined }[] =
    [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      const path = input.replace(/^\/api/, "");
      calls.push({ method, path, body, init });
      return Promise.resolve(handler({ method, path, body }));
    }),
  );
  return calls;
}

export function renderApp(initialPath: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createMemoryRouter(routes, { initialEntries: [initialPath] });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router, queryClient };
}
