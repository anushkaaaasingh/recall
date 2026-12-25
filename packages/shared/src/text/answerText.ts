/**
 * Clean-up and maths splitting for generated answers.
 *
 * Small local models sometimes escape newlines twice inside their JSON reply, so the answer
 * arrives with a literal backslash-n ("\n") where a line break was meant. LaTeX also starts
 * many commands with "\n" (\nu, \neq, \nabla, \not), so only a backslash-n that is NOT followed
 * by a lowercase letter is treated as a line break, plus any run of two (a paragraph break).
 */
export function normalizeAnswerText(text: string): string {
  return text
    .replace(/\\r\\n/g, "\n")
    .replace(/(?:\\n){2,}/g, "\n\n")
    .replace(/\\n(?![a-z])/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export type AnswerSegment =
  { kind: "text"; value: string } | { kind: "math"; value: string; display: boolean };

/**
 * Splits text into plain text and TeX maths: `$$…$$` or `\[…\]` (display) and `$…$` or `\(…\)`
 * (inline). An inline `$` pair counts as maths only when the opening `$` isn't followed by a
 * space and the closing one isn't preceded by a space or followed by a digit, so prices such as
 * "$5 and $10" stay text.
 */
export function splitMath(text: string): AnswerSegment[] {
  const pattern =
    /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$(?!\s)((?:\\\$|[^$\n])+?)(?<!\s)\$(?!\d)/g;
  const segments: AnswerSegment[] = [];
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > cursor)
      segments.push({ kind: "text", value: text.slice(cursor, match.index) });
    const [, displayDollar, displayBracket, inlineParen, inlineDollar] = match;
    const display = displayDollar ?? displayBracket;
    segments.push(
      display !== undefined
        ? { kind: "math", value: display.trim(), display: true }
        : { kind: "math", value: (inlineParen ?? inlineDollar ?? "").trim(), display: false },
    );
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) segments.push({ kind: "text", value: text.slice(cursor) });
  return segments;
}
