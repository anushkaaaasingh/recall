import type { ReactNode } from "react";

/** An error message announced immediately to assistive technology. */
export function ErrorAlert({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className="rounded-md border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger"
    >
      {children}
    </div>
  );
}

/** A polite confirmation, e.g. after saving. */
export function SuccessAlert({ children }: { children: ReactNode }) {
  return (
    <div
      role="status"
      className="rounded-md border border-success/30 bg-success-soft px-4 py-3 text-sm text-success"
    >
      {children}
    </div>
  );
}

/** Neutral information that isn't an error. */
export function InfoNote({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-md border border-border bg-surface px-4 py-3 text-sm text-ink-muted">
      {children}
    </div>
  );
}
