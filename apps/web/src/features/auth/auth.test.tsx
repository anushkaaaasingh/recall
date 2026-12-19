import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeApi, json, renderApp, signedOut, user } from "../../test/renderApp";

describe("protected routes", () => {
  it("sends signed-out visitors to sign in, remembering where they were going", async () => {
    fakeApi(() => signedOut());
    const { router } = renderApp("/?view=recent");
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/login");
    expect(router.state.location.search).toBe(`?next=${encodeURIComponent("/?view=recent")}`);
  });

  it("shows the dashboard to a signed-in user", async () => {
    fakeApi(() => json(200, { success: true, data: { user } }));
    renderApp("/");
    expect(
      await screen.findByRole("heading", { name: "Welcome, Ada Lovelace" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Your library is empty" })).toBeInTheDocument();
    // No controls for features that don't exist yet.
    expect(screen.queryByRole("button", { name: /add|upload|save/i })).not.toBeInTheDocument();
  });

  it("offers a retry instead of a login form when the session check fails", async () => {
    let attempts = 0;
    fakeApi(() => {
      attempts += 1;
      return attempts === 1
        ? json(500, { success: false, error: { code: "INTERNAL_ERROR", message: "x" } })
        : json(200, { success: true, data: { user } });
    });
    renderApp("/");
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("heading", { name: "Welcome, Ada Lovelace" }),
    ).toBeInTheDocument();
  });

  it("redirects signed-in users away from the sign-in page", async () => {
    fakeApi(() => json(200, { success: true, data: { user } }));
    const { router } = renderApp("/login");
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/");
    });
  });
});

describe("sign in", () => {
  it("validates on the client, links errors to fields and focuses the first one", async () => {
    const calls = fakeApi(() => signedOut());
    renderApp("/login");
    await userEvent.click(await screen.findByRole("button", { name: "Sign in" }));

    const email = screen.getByLabelText("Email");
    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(email).toHaveAccessibleDescription("Enter a valid email address.");
    expect(email).toHaveFocus();
    expect(calls.filter((c) => c.path === "/auth/login")).toHaveLength(0);
  });

  it("shows the server's message when credentials are wrong", async () => {
    fakeApi(({ path }) =>
      path === "/auth/login"
        ? json(401, {
            success: false,
            error: { code: "UNAUTHENTICATED", message: "Incorrect email or password." },
          })
        : signedOut(),
    );
    renderApp("/login");
    await userEvent.type(await screen.findByLabelText("Email"), "ada@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "wrong");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Incorrect email or password.");
  });

  it("signs in, sends normalised input and returns to the requested page", async () => {
    const calls = fakeApi(({ path }) =>
      path === "/auth/login" ? json(200, { success: true, data: { user } }) : signedOut(),
    );
    const { router } = renderApp(`/login?next=${encodeURIComponent("/?view=recent")}`);
    await userEvent.type(await screen.findByLabelText("Email"), "  Ada@Example.com ");
    await userEvent.type(screen.getByLabelText("Password"), "correct horse battery");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(
      await screen.findByRole("heading", { name: "Welcome, Ada Lovelace" }),
    ).toBeInTheDocument();
    expect(router.state.location.search).toBe("?view=recent");
    expect(calls.find((c) => c.path === "/auth/login")?.body).toEqual({
      email: "ada@example.com",
      password: "correct horse battery",
    });
  });

  it("ignores an external next parameter", async () => {
    fakeApi(({ path }) =>
      path === "/auth/login" ? json(200, { success: true, data: { user } }) : signedOut(),
    );
    const { router } = renderApp("/login?next=//evil.test");
    await userEvent.type(await screen.findByLabelText("Email"), "ada@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "pw");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/");
    });
  });
});

describe("sign up", () => {
  it("shows the password rule as a hint and reports a taken email", async () => {
    fakeApi(({ path }) =>
      path === "/auth/signup"
        ? json(409, {
            success: false,
            error: { code: "CONFLICT", message: "An account with this email already exists." },
          })
        : signedOut(),
    );
    renderApp("/signup");
    const password = await screen.findByLabelText("Password");
    expect(password).toHaveAccessibleDescription("At least 12 characters.");

    await userEvent.type(screen.getByLabelText("Name"), "Ada");
    await userEvent.type(screen.getByLabelText("Email"), "ada@example.com");
    await userEvent.type(password, "correct horse battery");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "An account with this email already exists.",
    );
  });

  it("flags a short password without calling the API", async () => {
    const calls = fakeApi(() => signedOut());
    renderApp("/signup");
    await userEvent.type(await screen.findByLabelText("Name"), "Ada");
    await userEvent.type(screen.getByLabelText("Email"), "ada@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "short");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));

    const password = screen.getByLabelText("Password");
    expect(password).toHaveAccessibleDescription("Password must be at least 12 characters.");
    expect(password).toHaveFocus();
    expect(calls.some((c) => c.path === "/auth/signup")).toBe(false);
  });
});

describe("sign out", () => {
  it("ends the session and returns to the sign-in page", async () => {
    let signedIn = true;
    const calls = fakeApi(({ path }) => {
      if (path === "/auth/logout") {
        signedIn = false;
        return json(200, { success: true, data: null });
      }
      return signedIn ? json(200, { success: true, data: { user } }) : signedOut();
    });
    const { router } = renderApp("/");
    await userEvent.click(await screen.findByRole("button", { name: "Sign out" }));

    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/login");
    expect(calls.some((c) => c.method === "POST" && c.path === "/auth/logout")).toBe(true);
  });
});
