import type { DocumentStatus, DocumentSummary } from "@recall/shared";

const LABELS: Record<DocumentStatus, string> = {
  queued: "Queued",
  processing: "Processing",
  ready: "Ready",
  failed: "Failed",
};

const STYLES: Record<DocumentStatus, string> = {
  queued: "border-border bg-canvas text-ink-muted",
  processing: "border-accent/30 bg-accent/10 text-accent",
  ready: "border-success/30 bg-success-soft text-success",
  failed: "border-danger/30 bg-danger-soft text-danger",
};

export function StatusBadge({ status }: { status: DocumentStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${STYLES[status]}`}
    >
      {LABELS[status]}
    </span>
  );
}

export const TYPE_LABELS: Record<DocumentSummary["type"], string> = {
  pdf: "PDF",
  url: "Web page",
  note: "Note",
};

/** One honest line about where processing stands. Decision D15: nothing is faked. */
export function statusDetail(
  doc: Pick<DocumentSummary, "status" | "processingError">,
): string | null {
  if (doc.status === "failed") return doc.processingError?.message ?? "Processing failed.";
  if (doc.status === "queued") return "Saved. Waiting for processing.";
  return null;
}

/**
 * Shown on screens that list queued items. The page doesn't refresh statuses by itself until
 * Task 3.7, and search arrives in Week 4, so the copy says exactly that.
 */
export const PROCESSING_NOTICE =
  "Recall reads and indexes new items in the background, which can take a minute. Refresh the page to see the latest status. Searching your library is coming in the next update.";

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}
