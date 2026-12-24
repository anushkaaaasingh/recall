"""Generates the PDF test fixtures in apps/server/test/fixtures/pdf/.

Run once with: python3 scripts/generate-pdf-fixtures.py (needs reportlab and pypdf).
The fixtures are committed so tests don't need Python; this script documents exactly
what each one contains.
"""
from io import BytesIO
from pathlib import Path

from pypdf import PdfReader, PdfWriter
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

OUT = Path(__file__).resolve().parent.parent / "apps/server/test/fixtures/pdf"
OUT.mkdir(parents=True, exist_ok=True)


def text_pdf(pages: list[list[str]], title: str | None = None) -> bytes:
    buf = BytesIO()
    c = canvas.Canvas(buf, pagesize=A4, invariant=1)
    if title:
        c.setTitle(title)
    for lines in pages:
        y = 800
        for line in lines:
            c.drawString(72, y, line)
            y -= 16
        c.showPage()
    c.save()
    return buf.getvalue()


def write(name: str, data: bytes) -> None:
    (OUT / name).write_bytes(data)
    print(f"{name}: {len(data)} bytes")


# Three pages of known text, with a document title in the metadata.
write(
    "three-pages.pdf",
    text_pdf(
        [
            ["Page one heading", "Recall keeps your research in one place."],
            ["Page two heading", "Hybrid search combines BM25 and vectors."],
            ["Page three heading", "Answers cite their sources."],
        ],
        title="Recall Fixture Document",
    ),
)

# A page with no text, between two text pages.
write("blank-middle-page.pdf", text_pdf([["First page text"], [], ["Third page text"]]))

# Only drawings, no text layer: what a scanned PDF looks like to an extractor.
buf = BytesIO()
c = canvas.Canvas(buf, pagesize=A4, invariant=1)
for _ in range(2):
    c.rect(100, 400, 300, 200, fill=1)
    c.showPage()
c.save()
write("no-text.pdf", buf.getvalue())

# Password-protected (user password required to open).
writer = PdfWriter(clone_from=PdfReader(BytesIO(text_pdf([["Secret text"]]))))
writer.encrypt(user_password="secret", owner_password="owner", algorithm="AES-128")
out = BytesIO()
writer.write(out)
write("encrypted.pdf", out.getvalue())

# Starts like a PDF but the body is garbage.
write("corrupt.pdf", b"%PDF-1.7\n" + bytes(range(256)) * 8 + b"\n%%EOF\n")

# Twelve short pages, for page-limit tests (limit set low in the test).
write("twelve-pages.pdf", text_pdf([[f"Page {i + 1} text"] for i in range(12)]))
