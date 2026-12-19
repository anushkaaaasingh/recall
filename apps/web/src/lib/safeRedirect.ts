const AUTH_PAGES = new Set(["/login", "/signup"]);

/**
 * Returns `next` only if it is a same-site path, otherwise "/". Prevents open
 * redirects such as `?next=//evil.test` or `?next=https://evil.test`.
 */
export function safeRedirectPath(next: string | null | undefined): string {
  if (!next?.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return "/";
  const base = "http://recall.invalid";
  let url: URL;
  try {
    url = new URL(next, base);
  } catch {
    return "/";
  }
  if (url.origin !== base || AUTH_PAGES.has(url.pathname)) return "/";
  return `${url.pathname}${url.search}${url.hash}`;
}
