import { Link, NavLink, Outlet, useNavigate } from "react-router";
import { ErrorAlert } from "../components/ui/Alert";
import { Button } from "../components/ui/Button";
import { useCurrentUser, useLogout } from "../features/auth/authApi";

export function AppShell() {
  const { data: user } = useCurrentUser();
  const logout = useLogout();
  const navigate = useNavigate();

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-10 focus:rounded-md focus:bg-surface focus:px-4 focus:py-2"
      >
        Skip to content
      </a>
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 sm:gap-6">
            <Link to="/" className="text-lg font-bold tracking-tight text-ink">
              Recall
            </Link>
            <nav
              aria-label="Main"
              className="flex flex-wrap items-center gap-x-3 text-sm font-medium sm:gap-x-4"
            >
              {[
                { to: "/", label: "Dashboard", end: true },
                { to: "/library", label: "Library", end: false },
                { to: "/search", label: "Search", end: false },
                { to: "/ask", label: "Ask", end: false },
                { to: "/collections", label: "Collections", end: false },
              ].map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `inline-flex min-h-11 items-center ${isActive ? "text-accent" : "text-ink-muted hover:text-ink"}`
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>
          </div>
          <div className="flex min-w-0 items-center gap-3">
            {user ? (
              <span className="hidden truncate text-sm text-ink-muted sm:inline">{user.email}</span>
            ) : null}
            <Button
              variant="secondary"
              isLoading={logout.isPending}
              loadingText="Signing out…"
              onClick={() => {
                logout.mutate(undefined, {
                  onSuccess: () => void navigate("/login", { replace: true }),
                });
              }}
            >
              Sign out
            </Button>
          </div>
        </div>
      </header>
      {logout.isError ? (
        <div className="mx-auto w-full max-w-5xl px-4 pt-4 sm:px-6">
          <ErrorAlert>{logout.error.message}</ErrorAlert>
        </div>
      ) : null}
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6">
        <Outlet />
      </main>
    </div>
  );
}
