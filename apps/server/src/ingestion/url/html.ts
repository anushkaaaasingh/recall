import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { cleanText } from "../text";

export interface HtmlExtraction {
  text: string;
  title?: string;
  canonicalUrl?: string;
}

const BLOCK_TAGS = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "DD",
  "DIV",
  "DL",
  "DT",
  "FIGCAPTION",
  "FIGURE",
  "FOOTER",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "HR",
  "LI",
  "MAIN",
  "NAV",
  "OL",
  "P",
  "PRE",
  "SECTION",
  "TABLE",
  "TR",
  "UL",
]);
const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "IFRAME", "OBJECT"]);
const FALLBACK_SKIP_TAGS = new Set([...SKIP_TAGS, "NAV", "HEADER", "FOOTER", "ASIDE", "FORM"]);
const MAX_TITLE_LENGTH = 300;

// The server has no DOM type library, and linkedom's types refer to it, so the few DOM members
// used here are declared locally and linkedom's output is typed through them.
interface MinimalNode {
  nodeType: number;
  nodeName: string;
  textContent: string | null;
  childNodes: ArrayLike<MinimalNode>;
}
interface MinimalElement extends MinimalNode {
  getAttribute(name: string): string | null;
}
interface MinimalDocument {
  body: MinimalNode | null;
  querySelector(selector: string): MinimalElement | null;
  querySelectorAll(selector: string): ArrayLike<{ remove(): void }>;
}

/** Page chrome that is never article content. Removed before Readability scores the page. */
const CHROME_SELECTOR =
  "nav, footer, aside, form, [role=navigation], [role=contentinfo], [aria-hidden=true]";

function parseDocument(html: string): MinimalDocument {
  return (parseHTML as unknown as (markup: string) => { document: MinimalDocument })(html).document;
}

/** Text of an HTML subtree with paragraph breaks around block elements and line breaks at <br>. */
function nodeText(root: MinimalNode, skip: ReadonlySet<string>): string {
  const parts: string[] = [];
  const walk = (node: MinimalNode) => {
    if (node.nodeType === 3) {
      parts.push((node.textContent ?? "").replace(/\s+/g, " "));
      return;
    }
    if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return;
    const tag = node.nodeName.toUpperCase();
    if (skip.has(tag)) return;
    if (tag === "BR") {
      parts.push("\n");
      return;
    }
    const block = BLOCK_TAGS.has(tag);
    if (block) parts.push("\n\n");
    for (let i = 0; i < node.childNodes.length; i++) {
      const child = node.childNodes[i];
      if (child) walk(child);
    }
    if (block) parts.push("\n\n");
  };
  walk(root);
  return cleanText(parts.join(""));
}

function cleanTitle(value: string | null | undefined): string | undefined {
  const title = value?.replace(/\s+/g, " ").trim();
  return title && title.length >= 2 && title.length <= MAX_TITLE_LENGTH ? title : undefined;
}

function httpUrl(value: string | null | undefined, base: string): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value, base);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** Decodes HTML bytes using the header charset, then a <meta> charset, then UTF-8. */
export function decodeHtml(body: Buffer, headerCharset?: string): string {
  const head = body.subarray(0, 2048).toString("latin1");
  const metaCharset = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1];
  for (const label of [headerCharset, metaCharset, "utf-8"]) {
    if (!label) continue;
    try {
      return new TextDecoder(label).decode(body);
    } catch {
      // Unknown label: try the next one.
    }
  }
  return body.toString("utf8");
}

/**
 * Main-content extraction with Mozilla Readability (Firefox Reader View) on a linkedom DOM.
 * Pages Readability can't parse fall back to the body text without navigation, headers,
 * footers and forms. Nothing here runs page scripts or fetches sub-resources.
 */
export function extractHtml(html: string, pageUrl: string): HtmlExtraction {
  const document = parseDocument(html);

  const canonicalUrl = httpUrl(
    document.querySelector('link[rel~="canonical"]')?.getAttribute("href"),
    pageUrl,
  );
  const metaTitle =
    document.querySelector('meta[property="og:title"]')?.getAttribute("content") ??
    document.querySelector("title")?.textContent;

  // Readability mutates the document, so it gets its own copy.
  const readable = parseDocument(html);
  const chrome = readable.querySelectorAll(CHROME_SELECTOR);
  for (let i = 0; i < chrome.length; i++) chrome[i]?.remove();
  const article = new Readability(readable, { charThreshold: 200 }).parse();

  let text = "";
  if (article?.content) {
    const articleBody = parseDocument(
      `<!doctype html><html><body>${article.content}</body></html>`,
    ).body;
    if (articleBody) text = nodeText(articleBody, SKIP_TAGS);
  }
  if (text.length === 0 && document.body) {
    text = nodeText(document.body, FALLBACK_SKIP_TAGS);
  }

  const title = cleanTitle(article?.title) ?? cleanTitle(metaTitle);
  return { text, ...(title ? { title } : {}), ...(canonicalUrl ? { canonicalUrl } : {}) };
}
