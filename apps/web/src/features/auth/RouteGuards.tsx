import { Navigate, Outlet, useLocation, useSearchParams } from "react-router";
import { Button } from "../../components/ui/Button";
import { FullPageStatus } from "../../components/ui/FullPageStatus";
import { safeRedirectPath } from "../../lib/safeRedirect";
import { useCurrentUser } from "./authApi";

function SessionCheckFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <FullPageStatus title="We couldn't check your session.">
      <p className="text-sm text-ink-muted">Recall may be unreachable. Please try again.</p>
      <Button variant="secondary" onClick={onRetry}>
        Try again
      </Button>
    </FullPageStatus>
  );
}

/** Renders child routes only for a signed-in user; otherwise sends them to sign in. */
export function RequireAuth() {
  const location = useLocation();
  const { data: user, isPending, isError, refetch } = useCurrentUser();

  if (isPending) return <FullPageStatus title="Loading Recall…" />;
  if (isError) return <SessionCheckFailed onRetry={() => void refetch()} />;
  if (!user) {
    const next = `${location.pathname}${location.search}`;
    const to = next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`;
    return <Navigate to={to} replace />;
  }
  return <Outlet />;
}

/** Keeps signed-in users away from the sign-in and sign-up pages. */
export function RedirectIfAuthenticated() {
  const [searchParams] = useSearchParams();
  const { data: user, isPending } = useCurrentUser();

  if (isPending) return <FullPageStatus title="Loading Recall…" />;
  // If the check failed, still show the form: signing in is the way forward.
  if (user) return <Navigate to={safeRedirectPath(searchParams.get("next"))} replace />;
  return <Outlet />;
}
