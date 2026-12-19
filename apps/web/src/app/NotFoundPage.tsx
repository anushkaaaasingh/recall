import { Link } from "react-router";

export function NotFoundPage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-2xl font-semibold text-ink">Page not found</h1>
      <p className="text-sm text-ink-muted">The page you&apos;re looking for doesn&apos;t exist.</p>
      <Link to="/" className="font-medium text-accent underline-offset-2 hover:underline">
        Go to Recall
      </Link>
    </main>
  );
}
