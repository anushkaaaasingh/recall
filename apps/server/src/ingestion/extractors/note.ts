import { IngestionError } from "../errors";
import { cleanText } from "../text";
import { DEFAULT_EXTRACTION_LIMITS, type ExtractedContent, type ExtractionLimits } from "./types";

/** Notes are already text; they only need cleaning. Their title is always the user's own. */
export function extractNote(
  noteText: string,
  limits: Pick<ExtractionLimits, "maxChars"> = DEFAULT_EXTRACTION_LIMITS,
): ExtractedContent {
  const text = cleanText(noteText);
  if (text.length === 0) throw new IngestionError("NO_TEXT_FOUND");
  if (text.length > limits.maxChars) throw new IngestionError("TEXT_TOO_LONG");
  return { text };
}
