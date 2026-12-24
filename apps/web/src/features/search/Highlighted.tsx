import type { ReactNode } from "react";

/**
 * Renders text with [start, end) ranges wrapped in <mark>. Text stays text (React escapes it),
 * so nothing from a saved page can run as markup (D28). Out-of-range, empty or overlapping
 * ranges are ignored rather than trusted.
 */
export function Highlighted({ text, ranges }: { text: string; ranges: [number, number][] }) {
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    if (start < cursor || end <= start || end > text.length) continue;
    if (start > cursor) parts.push(text.slice(cursor, start));
    parts.push(
      <mark key={start} className="rounded-sm bg-highlight px-0.5 text-ink">
        {text.slice(start, end)}
      </mark>,
    );
    cursor = end;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}

export function pageLabel(pageStart?: number, pageEnd?: number): string | undefined {
  if (pageStart === undefined) return undefined;
  if (pageEnd === undefined || pageEnd === pageStart) return `Page ${String(pageStart)}`;
  return `Pages ${String(pageStart)}–${String(pageEnd)}`;
}
