import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { IngestionError, type IngestionErrorCode } from "../../src/ingestion/errors";
import { extractUrl } from "../../src/ingestion/extractors";
import { isPublicAddress } from "../../src/ingestion/url/addressPolicy";
import { fetchUrl, type FetchOptions, type Resolver } from "../../src/ingestion/url/fetchUrl";
import { decodeHtml, extractHtml } from "../../src/ingestion/url/html";

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

let server: Server;
let port: number;
let routes: Record<string, Handler>;
let requested: string[];

const ARTICLE = `<!doctype html><html><head>
  <title>Fallback Title</title>
  <meta property="og:title" content="Hybrid Search Explained">
  <link rel="canonical" href="/articles/hybrid-search">
</head><body>
  <nav><a href="/">Home</a> <a href="/about">About us</a> <a href="/subscribe">Subscribe now</a></nav>
  <article>
    <h1>Hybrid Search Explained</h1>
    <p>Keyword search with BM25 finds exact terms, such as error codes and product names, that
    embeddings often blur together. It is fast and easy to explain.</p>
    <p>Semantic search with vectors finds passages that mean the same thing in different words.
    Reciprocal Rank Fusion combines both ranked lists without tuning score scales.</p>
    <p>Together they give better recall than either one alone, which matters when your library
    holds papers, newsletters and notes written in very different styles.<br>Second line.</p>
    <script>window.tracking = "should never appear";</script>
  </article>
  <footer>Copyright footer text that should not be indexed.</footer>
</body></html>`;

function send(
  status: number,
  type: string | undefined,
  body: string | Buffer,
  extra: Record<string, string> = {},
): Handler {
  return (_req, res) => {
    res.writeHead(status, { ...(type ? { "content-type": type } : {}), ...extra });
    res.end(body);
  };
}
const redirect = (location: string, status = 302): Handler =>
  send(status, undefined, "", { location });

/** Resolves *.test names to the local server; anything else is an error. */
function resolverFor(map: Record<string, string[] | (() => string[])>): Resolver {
  return (hostname) => {
    const entry = map[hostname];
    if (!entry) return Promise.reject(Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" }));
    const addresses = typeof entry === "function" ? entry() : entry;
    return Promise.resolve(
      addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })),
    );
  };
}

/** Test policy: only the local test server counts as "public". */
const testOptions = (overrides: Partial<FetchOptions> = {}): Partial<FetchOptions> => ({
  allowAnyPort: true,
  isAllowedAddress: (a) => a === "127.0.0.1",
  resolve: resolverFor({ "site.test": ["127.0.0.1"], "internal.test": ["10.0.0.5"] }),
  timeoutMs: 2000,
  ...overrides,
});
const site = (path: string) => `http://site.test:${String(port)}${path}`;

async function expectCode(
  promise: Promise<unknown>,
  code: IngestionErrorCode,
): Promise<IngestionError> {
  const err: unknown = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(IngestionError);
  expect((err as IngestionError).code).toBe(code);
  return err as IngestionError;
}

beforeAll(async () => {
  server = createServer((req, res) => {
    requested.push(req.url ?? "");
    const handler = routes[req.url ?? ""];
    if (handler) handler(req, res);
    else send(404, "text/plain", "not found")(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) =>
    server.close(() => {
      resolve();
    }),
  );
});

beforeEach(() => {
  routes = {};
  requested = [];
});

describe("isPublicAddress", () => {
  it.each([
    "127.0.0.1",
    "10.0.0.1",
    "172.16.5.4",
    "192.168.1.1",
    "100.64.0.1",
    "169.254.169.254",
    "0.0.0.0",
    "224.0.0.1",
    "255.255.255.255",
    "240.0.0.1",
    "192.0.2.1",
    "198.18.0.1",
    "::1",
    "::",
    "fe80::1",
    "fc00::1",
    "fd00:ec2::254",
    "::ffff:127.0.0.1",
    "::ffff:10.0.0.1",
    "64:ff9b::a00:1",
    "2002:a00:1::",
    "2001::1",
    "not-an-ip",
  ])("refuses %s", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(["8.8.8.8", "1.1.1.1", "93.184.215.14", "2606:4700::1111", "::ffff:8.8.8.8"])(
    "allows %s",
    (address) => {
      expect(isPublicAddress(address)).toBe(true);
    },
  );
});

describe("fetchUrl with the default policy", () => {
  it.each([
    "http://127.0.0.1/",
    "http://[::1]/",
    "http://169.254.169.254/latest/meta-data/",
    "http://0x7f.1/", // WHATWG URL parsing turns this into 127.0.0.1
    "http://[::ffff:7f00:1]/",
    "http://10.0.0.1/",
  ])("refuses the private address in %s without connecting", async (url) => {
    await expectCode(fetchUrl(url), "URL_BLOCKED");
  });

  it("refuses a hostname that resolves to a private address", async () => {
    await expectCode(
      fetchUrl("http://intranet.example/", {
        resolve: resolverFor({ "intranet.example": ["192.168.0.10"] }),
      }),
      "URL_BLOCKED",
    );
  });

  it.each([
    "ftp://example.com/file",
    "file:///etc/passwd",
    "http://example.com:8080/",
    "http://user:pw@example.com/",
  ])("refuses %s", async (url) => {
    await expectCode(fetchUrl(url), "URL_BLOCKED");
  });
});

describe("fetchUrl against a test server", () => {
  it("fetches HTML and reports its charset and final URL", async () => {
    routes["/page"] = send(200, "text/html; charset=ISO-8859-1", "<p>ok</p>");
    const result = await fetchUrl(site("/page"), testOptions());
    expect(result).toMatchObject({ kind: "html", charset: "iso-8859-1", finalUrl: site("/page") });
    expect(result.body.toString()).toBe("<p>ok</p>");
  });

  it("identifies itself with a Recall user agent", async () => {
    let userAgent: string | undefined;
    routes["/ua"] = (req, res) => {
      userAgent = req.headers["user-agent"];
      send(200, "text/html", "x")(req, res);
    };
    await fetchUrl(site("/ua"), testOptions());
    expect(userAgent).toMatch(/^RecallBot\//);
  });

  it("follows relative redirects and reports where it ended", async () => {
    routes["/old"] = redirect("/new", 301);
    routes["/new"] = send(200, "text/html", "<p>new</p>");
    const result = await fetchUrl(site("/old"), testOptions());
    expect(result.finalUrl).toBe(site("/new"));
  });

  it("refuses a redirect to a private address, before connecting to it", async () => {
    routes["/to-internal"] = redirect(`http://internal.test:${String(port)}/secret`);
    routes["/secret"] = send(200, "text/html", "secret");
    await expectCode(fetchUrl(site("/to-internal"), testOptions()), "URL_BLOCKED");
    expect(requested).toEqual(["/to-internal"]);
  });

  it("refuses a redirect to a private IP literal and to another scheme", async () => {
    routes["/to-ip"] = redirect("http://10.1.2.3/");
    routes["/to-file"] = redirect("file:///etc/passwd");
    await expectCode(fetchUrl(site("/to-ip"), testOptions()), "URL_BLOCKED");
    await expectCode(fetchUrl(site("/to-file"), testOptions()), "URL_BLOCKED");
  });

  it("re-checks DNS on every hop, so a rebinding hostname is caught", async () => {
    let lookups = 0;
    const resolve = resolverFor({
      "rebind.test": () => (++lookups === 1 ? ["127.0.0.1"] : ["10.0.0.5"]),
    });
    routes["/first"] = redirect(`http://rebind.test:${String(port)}/second`);
    routes["/second"] = send(200, "text/html", "internal data");
    await expectCode(
      fetchUrl(`http://rebind.test:${String(port)}/first`, testOptions({ resolve })),
      "URL_BLOCKED",
    );
    expect(lookups).toBe(2);
    expect(requested).toEqual(["/first"]);
  });

  it("refuses a hostname when any of its addresses is private", async () => {
    const resolve = resolverFor({ "mixed.test": ["127.0.0.1", "10.0.0.5"] });
    routes["/"] = send(200, "text/html", "x");
    await expectCode(
      fetchUrl(`http://mixed.test:${String(port)}/`, testOptions({ resolve })),
      "URL_BLOCKED",
    );
    expect(requested).toEqual([]);
  });

  it("stops after the redirect limit", async () => {
    routes["/loop"] = redirect("/loop");
    await expectCode(
      fetchUrl(site("/loop"), testOptions({ maxRedirects: 3 })),
      "URL_TOO_MANY_REDIRECTS",
    );
    expect(requested).toHaveLength(4);
  });

  it("allows exactly the redirect limit", async () => {
    routes["/r1"] = redirect("/r2");
    routes["/r2"] = redirect("/done");
    routes["/done"] = send(200, "text/html", "x");
    await expect(fetchUrl(site("/r1"), testOptions({ maxRedirects: 2 }))).resolves.toMatchObject({
      finalUrl: site("/done"),
    });
  });

  it("refuses bodies over the limit, by Content-Length or while streaming", async () => {
    routes["/big"] = send(200, "text/html", "x".repeat(2000));
    routes["/stream"] = (_req, res) => {
      res.writeHead(200, { "content-type": "text/html", "transfer-encoding": "chunked" });
      for (let i = 0; i < 20; i++) res.write("y".repeat(200));
      res.end();
    };
    await expectCode(fetchUrl(site("/big"), testOptions({ maxBytes: 1000 })), "URL_TOO_LARGE");
    await expectCode(fetchUrl(site("/stream"), testOptions({ maxBytes: 1000 })), "URL_TOO_LARGE");
  });

  it("gives up on a slow server with a retryable error", async () => {
    routes["/slow"] = (req, res) => {
      setTimeout(() => {
        send(200, "text/html", "late")(req, res);
      }, 1000);
    };
    const err = await expectCode(
      fetchUrl(site("/slow"), testOptions({ timeoutMs: 200 })),
      "URL_UNREACHABLE",
    );
    expect(err.permanent).toBe(false);
  });

  it("reports an unknown hostname as unreachable", async () => {
    await expectCode(
      fetchUrl(`http://nowhere.test:${String(port)}/`, testOptions()),
      "URL_UNREACHABLE",
    );
  });

  it.each([
    ["image/png", "URL_UNSUPPORTED_TYPE"],
    [undefined, "URL_UNSUPPORTED_TYPE"],
  ] as const)("refuses content type %s", async (type, code) => {
    routes["/file"] = send(200, type, "data");
    await expectCode(fetchUrl(site("/file"), testOptions()), code);
  });

  it.each([
    [404, "URL_HTTP_ERROR", true],
    [403, "URL_HTTP_ERROR", true],
    [429, "URL_SERVER_ERROR", false],
    [503, "URL_SERVER_ERROR", false],
  ] as const)("maps HTTP %i to %s", async (status, code, permanent) => {
    routes["/status"] = send(status, "text/html", "error page");
    const err = await expectCode(fetchUrl(site("/status"), testOptions()), code);
    expect(err.permanent).toBe(permanent);
    expect(err.message).toContain(String(status));
  });
});

describe("extractHtml", () => {
  it("extracts the article text with paragraph breaks and leaves out scripts, nav and footer", () => {
    const { text } = extractHtml(ARTICLE, "https://blog.example/post?id=1");
    expect(text).toContain("Keyword search with BM25 finds exact terms");
    expect(text).toContain("Reciprocal Rank Fusion combines both ranked lists");
    expect(text).toMatch(/alone, which matters[\s\S]*styles\.\nSecond line\./);
    expect(text.split("\n\n").length).toBeGreaterThanOrEqual(3);
    expect(text).not.toContain("tracking");
    expect(text).not.toContain("Subscribe now");
    expect(text).not.toContain("Copyright footer");
  });

  it("finds the title and resolves the canonical URL", () => {
    expect(extractHtml(ARTICLE, "https://blog.example/post?id=1")).toMatchObject({
      title: "Hybrid Search Explained",
      canonicalUrl: "https://blog.example/articles/hybrid-search",
    });
  });

  it("ignores a canonical link that isn't http(s)", () => {
    const html = ARTICLE.replace('href="/articles/hybrid-search"', 'href="javascript:alert(1)"');
    expect(extractHtml(html, "https://blog.example/").canonicalUrl).toBeUndefined();
  });

  it("falls back to the page body for short pages Readability skips", () => {
    const html =
      "<html><head><title>Short</title></head><body><nav>Menu</nav><p>Just a short note about vectors.</p></body></html>";
    const result = extractHtml(html, "https://x.example/");
    expect(result.text).toBe("Just a short note about vectors.");
    expect(result.title).toBe("Short");
  });
});

describe("decodeHtml", () => {
  it("uses the header charset, then the meta charset, then UTF-8", () => {
    const latin1 = Buffer.from([0x63, 0x61, 0x66, 0xe9]); // "café" in ISO-8859-1
    expect(decodeHtml(latin1, "iso-8859-1")).toBe("café");
    const withMeta = Buffer.concat([Buffer.from('<meta charset="windows-1252">'), latin1]);
    expect(decodeHtml(withMeta)).toContain("café");
    expect(decodeHtml(Buffer.from("café"), "not-a-charset")).toBe("café");
  });
});

describe("extractUrl", () => {
  it("returns the article text, title, canonical URL and final URL", async () => {
    routes["/post"] = send(200, "text/html; charset=utf-8", ARTICLE);
    const result = await extractUrl(site("/post"), { fetch: testOptions() });
    expect(result).toMatchObject({
      title: "Hybrid Search Explained",
      canonicalUrl: `http://site.test:${String(port)}/articles/hybrid-search`,
      finalUrl: site("/post"),
    });
    expect(result.text).toContain("Semantic search with vectors");
    expect(result.pageStarts).toBeUndefined();
  });

  it("extracts linked PDFs page by page", async () => {
    const pdf = await readFile(new URL("../fixtures/pdf/three-pages.pdf", import.meta.url));
    routes["/paper.pdf"] = send(200, "application/pdf", pdf);
    const result = await extractUrl(site("/paper.pdf"), { fetch: testOptions() });
    expect(result.pageCount).toBe(3);
    expect(result.title).toBe("Recall Fixture Document");
  });

  it("reports pages with no readable text, such as JavaScript-only apps", async () => {
    routes["/app"] = send(
      200,
      "text/html",
      '<html><body><div id="root"></div><script>render()</script></body></html>',
    );
    await expectCode(extractUrl(site("/app"), { fetch: testOptions() }), "URL_NO_CONTENT");
  });

  it("enforces the character limit", async () => {
    routes["/post"] = send(200, "text/html", ARTICLE);
    await expectCode(
      extractUrl(site("/post"), { fetch: testOptions(), limits: { maxPages: 10, maxChars: 100 } }),
      "TEXT_TOO_LONG",
    );
  });
});
