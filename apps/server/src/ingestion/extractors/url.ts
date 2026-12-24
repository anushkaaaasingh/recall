import { IngestionError } from "../errors";
import { fetchUrl, type FetchOptions } from "../url/fetchUrl";
import { decodeHtml, extractHtml } from "../url/html";
import { extractPdf } from "./pdf";
import { DEFAULT_EXTRACTION_LIMITS, type ExtractedContent, type ExtractionLimits } from "./types";

/** Below this, a "page" is almost always a login wall, cookie notice or JavaScript shell. */
export const MIN_PAGE_TEXT_CHARS = 50;

export interface UrlExtraction extends ExtractedContent {
  finalUrl: string;
  canonicalUrl?: string;
}

/** Fetches a saved link safely and extracts its main text (web page) or pages (PDF). */
export async function extractUrl(
  url: string,
  options: { fetch?: Partial<FetchOptions>; limits?: ExtractionLimits } = {},
): Promise<UrlExtraction> {
  const limits = options.limits ?? DEFAULT_EXTRACTION_LIMITS;
  const resource = await fetchUrl(url, options.fetch);

  if (resource.kind === "pdf") {
    return { ...(await extractPdf(resource.body, limits)), finalUrl: resource.finalUrl };
  }

  const { text, title, canonicalUrl } = extractHtml(
    decodeHtml(resource.body, resource.charset),
    resource.finalUrl,
  );
  if (text.length < MIN_PAGE_TEXT_CHARS) throw new IngestionError("URL_NO_CONTENT");
  if (text.length > limits.maxChars) throw new IngestionError("TEXT_TOO_LONG");
  return {
    text,
    finalUrl: resource.finalUrl,
    ...(title ? { title } : {}),
    ...(canonicalUrl ? { canonicalUrl } : {}),
  };
}
