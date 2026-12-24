/** What every extractor returns: raw text plus whatever source metadata it found. */
export interface ExtractedContent {
  /** Cleaned text (see cleanText / joinPages), never empty. */
  text: string;
  /** PDFs only: where each 1-based page starts in `text`, one entry per page. */
  pageStarts?: number[];
  pageCount?: number;
  /** A title found in the source, if it looks like a real one. */
  title?: string;
}

export interface ExtractionLimits {
  maxPages: number;
  maxChars: number;
}

export const DEFAULT_EXTRACTION_LIMITS: Readonly<ExtractionLimits> = Object.freeze({
  maxPages: 500,
  maxChars: 2_000_000,
});
