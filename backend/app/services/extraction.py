"""Turn an uploaded file into (page_number, text) pairs."""

import re
from io import BytesIO
from typing import List, Optional, Tuple

ALLOWED_TYPES = {".pdf": "pdf", ".docx": "docx", ".txt": "txt", ".md": "md"}
# First bytes each binary format must start with; rejects renamed files before parsing.
MAGIC = {"pdf": b"%PDF", "docx": b"PK\x03\x04"}

Pages = List[Tuple[Optional[int], str]]


def clean(text: str) -> str:
    text = text.replace("\x00", "").replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"-\n(?=[a-z])", "", text)  # re-join words hyphenated across PDF lines
    text = re.sub(r"[ \t\f\v]+", " ", text)
    text = re.sub(r" *\n *", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _line_key(line: str) -> str:
    # Exact match only: treating digits as wildcards would also delete headings like "SECTION 7".
    return line.strip().lower()


def strip_repeated_lines(pages: Pages) -> Pages:
    """Drop running headers/footers: lines found on most pages of a document.

    Left in, they open every chunk with the same text, which makes every chunk look alike to the search.
    """
    if len(pages) < 3:
        return pages
    counts: dict = {}
    for _, text in pages:
        for key in {_line_key(l) for l in text.splitlines()}:
            counts[key] = counts.get(key, 0) + 1
    repeated = {
        key for key, n in counts.items()
        if n >= max(3, len(pages) * 0.5) and len(re.findall(r"[a-z]", key)) >= 3  # keep bullets and bare numbers
    }
    return [
        (n, "\n".join(l for l in text.splitlines() if _line_key(l) not in repeated)) for n, text in pages
    ]


def _pdf(data: bytes) -> Pages:
    import fitz  # PyMuPDF

    with fitz.open(stream=data, filetype="pdf") as pdf:
        return strip_repeated_lines([(i + 1, page.get_text("text")) for i, page in enumerate(pdf)])


def _docx(data: bytes) -> Pages:
    import docx
    from docx.table import Table

    parts = []
    for block in docx.Document(BytesIO(data)).iter_inner_content():  # paragraphs and tables in reading order
        if isinstance(block, Table):
            for row in block.rows:
                cells = [c.text.strip() for c in row.cells]
                parts.append(" | ".join(dict.fromkeys(c for c in cells if c)))  # merged cells repeat
        else:
            prefix = "# " if block.style is not None and block.style.name.startswith("Heading") else ""
            parts.append(prefix + block.text)
    return [(None, "\n\n".join(p for p in parts if p.strip()))]


def _text(raw: bytes) -> Pages:
    for encoding in ("utf-8-sig", "cp1252"):
        try:
            return [(None, raw.decode(encoding))]
        except UnicodeDecodeError:
            continue
    return [(None, raw.decode("utf-8", errors="replace"))]


def extract(data: bytes, file_type: str) -> Pages:
    reader = {"pdf": _pdf, "docx": _docx, "txt": _text, "md": _text}[file_type]
    pages = [(n, clean(t)) for n, t in reader(data)]
    return [(n, t) for n, t in pages if t]
