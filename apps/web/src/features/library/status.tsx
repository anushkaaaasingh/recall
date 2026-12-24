import {
  PROCESSING_STAGES,
  type DocumentStatus,
  type DocumentSummary,
  type ProcessingStage,
} from "@recall/shared";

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

const STAGE_LABELS: Record<ProcessingStage, string> = {
  extracting: "Reading the content…",
  chunking: "Splitting it into passages…",
  embedding: "Preparing it for search…",
  indexing: "Saving it to your library…",
};

function isStage(value: string | undefined): value is ProcessingStage {
  return (PROCESSING_STAGES as readonly string[]).includes(value ?? "");
}

/** One honest line about where processing stands. Decision D15: nothing is faked. */
export function statusDetail(
  doc: Pick<DocumentSummary, "status" | "processingError" | "processingStage">,
): string | null {
  if (doc.status === "failed") return doc.processingError?.message ?? "Processing failed.";
  if (doc.status === "queued") return "Saved. Waiting for processing.";
  if (doc.status === "processing") {
    return isStage(doc.processingStage) ? STAGE_LABELS[doc.processingStage] : "Processing…";
  }
  return null;
}

/** True while the worker still owes this item a result, so the screen should keep checking. */
export function isInProgress(doc: Pick<DocumentSummary, "status">): boolean {
  return doc.status === "queued" || doc.status === "processing";
}

/** "12 pages · 34 passages" for ready items, from the server's real counts only. */
export function indexedSummary(
  doc: Pick<DocumentSummary, "status" | "pageCount" | "chunkCount">,
): string | null {
  if (doc.status !== "ready") return null;
  const parts: string[] = [];
  if (doc.pageCount != null) parts.push(plural(doc.pageCount, "page"));
  if (doc.chunkCount != null) parts.push(plural(doc.chunkCount, "passage"));
  return parts.length > 0 ? parts.join(" · ") : null;
}

function plural(n: number, word: string): string {
  return `${String(n)} ${word}${n === 1 ? "" : "s"}`;
}

/**
 * Shown once on screens that list items still being processed. Statuses refresh by
 * themselves (Task 3.7); search arrives in Week 4, so the copy says exactly that.
 */
export const PROCESSING_NOTICE =
  "Recall reads and indexes new items in the background, which can take a minute. Statuses on this page update by themselves. Searching your library is coming in the next update.";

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
