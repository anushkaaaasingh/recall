"""Builds eval/corpus/ from MDN Web Docs pages (D38, PHASE6_PLAN Task 6.1).

MDN prose is licensed CC BY-SA 2.5 (https://github.com/mdn/content/blob/main/LICENSE.md).
The corpus is a derivative (markup stripped, some sections removed) and keeps that licence;
eval/corpus/ATTRIBUTION.md lists every source with its URL and the pinned commit.

Usage:  python3 -I scripts/build-eval-corpus.py <dir with the downloaded index.md files>
Download: for each slug in PAGES,
  https://raw.githubusercontent.com/mdn/content/<COMMIT>/files/en-us/<slug>/index.md
saved as <slug with / replaced by _>.md. PDFs need reportlab.
"""
import html
import json
import re
import sys
from pathlib import Path

COMMIT = "b7f0930346223bb7a1b2e425e7dfdc8be3a4af5d"
ROOT = Path(__file__).resolve().parent.parent / "eval/corpus"

# slug -> item type in Recall. Two long guides become PDFs and seven become web pages, so all
# three ingestion paths are exercised; the rest are notes.
PAGES = {
    "web/http/guides/caching": "pdf",
    "web/http/guides/csp": "pdf",
    "web/http/guides/cors": "url",
    "web/http/guides/cookies": "url",
    "web/security/attacks/xss": "url",
    "web/security/attacks/csrf": "url",
    "web/api/fetch_api/using_fetch": "url",
    "web/javascript/guide/using_promises": "url",
    "web/http/guides/redirections": "url",
    "web/http/guides/authentication": "note",
    "web/http/guides/compression": "note",
    "web/http/guides/content_negotiation": "note",
    "web/http/guides/conditional_requests": "note",
    "web/http/guides/range_requests": "note",
    "web/http/guides/overview": "note",
    "web/http/guides/session": "note",
    "web/http/guides/messages": "note",
    "web/http/guides/evolution_of_http": "note",
    "web/http/guides/connection_management_in_http_1.x": "note",
    "web/security/attacks/clickjacking": "note",
    "web/security/defenses/same-origin_policy": "note",
    "web/api/web_storage_api/using_the_web_storage_api": "note",
    "web/api/service_worker_api/using_service_workers": "note",
    "web/api/websockets_api/writing_websocket_client_applications": "note",
    "web/javascript/reference/execution_model": "note",
    "web/http/guides/permissions_policy": "note",
    "web/http/guides/mime_types": "note",
}

DROP_SECTIONS = {"specifications", "browser compatibility", "see also"}


def macro(match: re.Match[str]) -> str:
    """{{HTTPHeader("Cache-Control")}} -> Cache-Control; {{glossary("TLS", "secure")}} -> secure."""
    args = re.findall(r'"([^"]*)"', match.group(2) or "")
    if not args:
        return ""
    if match.group(1).lower() == "glossary" and len(args) > 1:
        return args[1]
    return args[0].split("/")[-1] if "/" in args[0] and len(args) == 1 else args[0]


def clean(markdown: str) -> tuple[str, str]:
    front = re.match(r"^---\n(.*?)\n---\n", markdown, re.S)
    title = re.search(r"^title:\s*(.+)$", front.group(1), re.M).group(1).strip().strip('"') if front else "Untitled"
    body = markdown[front.end():] if front else markdown
    body = re.sub(r"```.*?```", "", body, flags=re.S)  # code samples aren't prose
    body = re.sub(r"\{\{\s*(\w+)\s*(?:\((.*?)\))?\s*\}\}", macro, body)
    body = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", body)  # images
    body = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", body)  # links keep their text
    body = re.sub(r"<[^>]+>", "", body)
    body = body.replace("`", "")
    body = re.sub(r"\*\*(.+?)\*\*", r"\1", body)
    body = re.sub(r"(?<![\w*])[_*]([^_*\n]+?)[_*](?![\w*])", r"\1", body)
    out, skipping = [], False
    for line in body.splitlines():
        heading = re.match(r"^(#{2,6})\s+(.*)$", line)
        if heading:
            skipping = heading.group(2).strip().lower() in DROP_SECTIONS
            if not skipping:
                out.append("")
                out.append(heading.group(2).strip())
            continue
        if skipping or re.match(r"^\s*(>\s*\[!\w+\]|\|?\s*-{3,})", line):
            continue
        line = re.sub(r"^\s*>\s?", "", line)
        line = re.sub(r"^\s*[-*]\s+", "- ", line)
        line = line.replace("|", " ").rstrip()
        out.append(line)
    text = re.sub(r"\n{3,}", "\n\n", "\n".join(out)).strip()
    text = re.sub(r"[ \t]{2,}", " ", text)
    return title, text


def to_html(title: str, text: str) -> str:
    parts = [f"<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>{html.escape(title)}</title></head><body>",
             "<nav>MDN Web Docs › Reference</nav><article>", f"<h1>{html.escape(title)}</h1>"]
    for block in text.split("\n\n"):
        lines = block.splitlines()
        if len(lines) == 1 and len(lines[0]) < 80 and not lines[0].endswith("."):
            parts.append(f"<h2>{html.escape(lines[0])}</h2>")
        elif all(l.startswith("- ") for l in lines):
            parts.append("<ul>" + "".join(f"<li>{html.escape(l[2:])}</li>" for l in lines) + "</ul>")
        else:
            parts.append(f"<p>{html.escape(' '.join(lines))}</p>")
    parts.append("</article><footer>Content from MDN Web Docs, CC BY-SA 2.5.</footer></body></html>")
    return "\n".join(parts)


def to_pdf(title: str, text: str, path: Path) -> None:
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

    styles = getSampleStyleSheet()
    story = [Paragraph(html.escape(title), styles["Title"])]
    for block in text.split("\n\n"):
        story.append(Paragraph(html.escape(" ".join(block.splitlines())), styles["BodyText"]))
        story.append(Spacer(1, 6))
    SimpleDocTemplate(str(path), pagesize=A4, title=title, invariant=1).build(story)


def main(src: Path) -> None:
    ROOT.mkdir(parents=True, exist_ok=True)
    manifest = []
    for slug, kind in PAGES.items():
        raw = (src / (slug.replace("/", "_") + ".md")).read_text(encoding="utf-8")
        title, text = clean(raw)
        name = slug.split("/")[-1].replace(".", "-").replace("_", "-")
        if kind == "note":
            file = f"{name}.txt"
            (ROOT / file).write_text(text + "\n", encoding="utf-8")
        elif kind == "url":
            file = f"{name}.html"
            (ROOT / file).write_text(to_html(title, text) + "\n", encoding="utf-8")
        else:
            file = f"{name}.pdf"
            to_pdf(title, text, ROOT / file)
            (ROOT / f"{name}.pdf.txt").write_text(text + "\n", encoding="utf-8")
        manifest.append({
            "id": name,
            "type": kind,
            "title": title,
            "file": file,
            "source": f"https://developer.mozilla.org/en-US/docs/{slug}",
        })
    (ROOT / "manifest.json").write_text(json.dumps({"commit": COMMIT, "license": "CC-BY-SA-2.5", "documents": manifest}, indent=2) + "\n")
    lines = [
        "# Evaluation corpus attribution",
        "",
        "These documents are adapted from [MDN Web Docs](https://developer.mozilla.org/) by Mozilla",
        "Contributors, licensed under [CC BY-SA 2.5](https://creativecommons.org/licenses/by-sa/2.5/).",
        f"Source: [mdn/content](https://github.com/mdn/content) at commit `{COMMIT}`.",
        "Changes: markup, code samples, images and the Specifications, Browser compatibility and See",
        "also sections removed; some pages converted to HTML or PDF. This adapted corpus is shared",
        "under the same licence. It is used only to evaluate Recall's retrieval and answers.",
        "",
        "| File | Title | Original |",
        "| --- | --- | --- |",
    ]
    lines += [f"| `{d['file']}` | {d['title']} | {d['source']} |" for d in manifest]
    (ROOT / "ATTRIBUTION.md").write_text("\n".join(lines) + "\n")
    print(f"Wrote {len(manifest)} documents to {ROOT}")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
