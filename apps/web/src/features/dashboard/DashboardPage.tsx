import { useCurrentUser } from "../auth/authApi";

export function DashboardPage() {
  const { data: user } = useCurrentUser();

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold text-ink">
        {user ? `Welcome, ${user.name}` : "Welcome"}
      </h1>
      <section
        aria-labelledby="library-empty-title"
        className="rounded-xl border border-dashed border-border bg-surface p-8 text-center"
      >
        <h2 id="library-empty-title" className="text-lg font-semibold text-ink">
          Your library is empty
        </h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-ink-muted">
          Saving PDFs, web pages and notes isn&apos;t available yet. It&apos;s the next part of
          Recall being built.
        </p>
      </section>
    </div>
  );
}
