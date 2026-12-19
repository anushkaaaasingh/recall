import type { ReactNode } from "react";

export function AuthLayout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <p className="mb-8 text-center text-xl font-bold tracking-tight text-ink">Recall</p>
        <div className="rounded-xl border border-border bg-surface p-6 shadow-sm sm:p-8">
          <h1 className="mb-6 text-2xl font-semibold text-ink">{title}</h1>
          {children}
        </div>
      </div>
    </main>
  );
}
