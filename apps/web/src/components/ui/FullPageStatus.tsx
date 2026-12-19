import type { ReactNode } from "react";

/** Centred status for whole-page loading or failure states. */
export function FullPageStatus({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex min-h-dvh items-center justify-center p-6">
      <div role="status" className="flex max-w-sm flex-col items-center gap-4 text-center">
        <p className="text-base font-medium text-ink">{title}</p>
        {children}
      </div>
    </div>
  );
}
