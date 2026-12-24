import { extractText, getDocumentProxy, getMeta } from "unpdf";
import { IngestionError } from "../errors";
import { joinPages } from "../text";
import { DEFAULT_EXTRACTION_LIMITS, type ExtractedContent, type ExtractionLimits } from "./types";

// Titles that PDF tools write by default; using them would be worse than the file name.
const GENERIC_TITLE =
  /^(untitled|document|microsoft (word|powerpoint|excel) - .*|.*\.(docx?|pptx?|xlsx?|pdf|tex|odt))$/i;
const MAX_TITLE_LENGTH = 300;

function usableTitle(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const title = value.replace(/\s+/g, " ").trim();
  if (title.length < 2 || title.length > MAX_TITLE_LENGTH || GENERIC_TITLE.test(title))
    return undefined;
  return title;
}

function errorName(err: unknown): string | undefined {
  return err instanceof Error ? err.name : undefined;
}

/**
 * Extracts per-page text from a PDF with pdf.js (via unpdf). The caller passes the bytes,
 * which are already size-limited by the upload. Runs entirely in memory: no files and no network.
 * unpdf's serverless pdf.js build never runs scripts embedded in the PDF.
 */
export async function extractPdf(
  bytes: Uint8Array,
  limits: ExtractionLimits = DEFAULT_EXTRACTION_LIMITS,
): Promise<ExtractedContent> {
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    // pdf.js may transfer (detach) the buffer it is given, so it gets a copy.
    pdf = await getDocumentProxy(bytes.slice(), { verbosity: 0 });
  } catch (err) {
    if (errorName(err) === "PasswordException")
      throw new IngestionError("PDF_ENCRYPTED", { cause: err });
    throw new IngestionError("PDF_UNREADABLE", { cause: err });
  }

  try {
    if (pdf.numPages > limits.maxPages) {
      throw new IngestionError("PDF_TOO_MANY_PAGES", {
        detail: `${String(pdf.numPages)} pages, limit ${String(limits.maxPages)}`,
      });
    }

    let pages: string[];
    try {
      ({ text: pages } = await extractText(pdf, { mergePages: false }));
    } catch (err) {
      throw new IngestionError("PDF_UNREADABLE", { cause: err });
    }

    const { text, pageStarts } = joinPages(pages);
    if (text.length === 0) throw new IngestionError("NO_TEXT_FOUND");
    if (text.length > limits.maxChars) throw new IngestionError("TEXT_TOO_LONG");

    let title: string | undefined;
    try {
      const { info } = await getMeta(pdf);
      title = usableTitle(info.Title);
    } catch {
      // Metadata is optional; a broken info dictionary doesn't make the text unusable.
    }

    return { text, pageStarts, pageCount: pdf.numPages, ...(title ? { title } : {}) };
  } finally {
    await pdf.loadingTask.destroy();
  }
}
