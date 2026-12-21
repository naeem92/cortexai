"""Recursive text splitting that prefers headings, then paragraphs, then lines, sentences and words.

Each chunk is prefixed with the section it belongs to (e.g. "SECTION 7 Compensation & Benefits › 7.3 Leave"),
so a small chunk deep inside a section still says what it is about.
"""

import re
from dataclasses import dataclass
from itertools import accumulate
from typing import Iterable, Iterator, List, Optional, Tuple

SEPARATORS = ["\n#", "\n\n", "\n", ". ", " ", ""]


@dataclass
class Chunk:
    text: str
    page_number: Optional[int]
    index: int


def _pieces(text: str, size: int, seps: List[str]) -> List[str]:
    """Break text into pieces no longer than `size`, splitting on the coarsest separator present."""
    if len(text) <= size:
        return [text]
    sep = next((s for s in seps if s and s in text), "")
    if not sep:
        return [text[i : i + size] for i in range(0, len(text), size)]
    finer = seps[seps.index(sep) + 1 :]
    out: List[str] = []
    for i, part in enumerate(text.split(sep)):
        piece = (sep if i else "") + part  # keep the separator with the text it introduces (e.g. a heading)
        if len(piece) > size:
            out.extend(_pieces(piece, size, finer))
        elif piece:
            out.append(piece)
    return out


def split_text(text: str, size: int, overlap: int) -> List[str]:
    chunks: List[str] = []
    current = ""
    for piece in _pieces(text, size, SEPARATORS):
        if current and len(current) + len(piece) > size:
            chunks.append(current.strip())
            tail = current[-overlap:] if overlap else ""
            if " " in tail:
                tail = tail[tail.index(" ") + 1 :]  # start the overlap on a word boundary
            current = tail if len(tail) + len(piece) <= size else ""
        current += piece
    if current.strip():
        chunks.append(current.strip())
    return [c for c in chunks if c]


MARKDOWN_HEADING = re.compile(r"^(#{1,6})\s+(.+)$")
SECTION_HEADING = re.compile(r"^(section|chapter|part)\s+\d+[a-z]?$", re.I)  # "SECTION 7"; title on next line
NUMBERED_HEADING = re.compile(r"^(\d+(?:\.\d+)+)\.?\s+[A-Z]")  # "7.1 Compensation", not "3.5 days"


def _is_title(line: str) -> bool:
    return 0 < len(line) <= 60 and not line.endswith((".", ",", ";"))


def headings(text: str) -> Iterator[Tuple[int, int, int, str]]:
    """Yield (first_line, last_line, level, title) for each heading in text."""
    lines = [l.strip() for l in text.splitlines()]
    i = 0
    while i < len(lines):
        line, end = lines[i], i
        found = None
        if 0 < len(line) <= 100:
            md = MARKDOWN_HEADING.match(line)
            if md:
                found = (len(md.group(1)), md.group(2).strip())
            elif SECTION_HEADING.match(line):
                nxt = next((j for j in range(i + 1, len(lines)) if lines[j]), None)
                title = lines[nxt] if nxt is not None and _is_title(lines[nxt]) else ""
                end = nxt if title else i
                found = (1, f"{line} {title}".strip())
            else:
                num = NUMBERED_HEADING.match(line)
                if num and len(line) <= 80 and not line.endswith("."):
                    found = (1 + num.group(1).count("."), line.rstrip(":"))
        if found:
            yield i, end, found[0], found[1]
        i = end + 1


def _push(outline: List[Tuple[int, str]], level: int, title: str) -> List[Tuple[int, str]]:
    return [h for h in outline if h[0] < level] + [(level, title)]


def chunk_pages(pages: Iterable[Tuple[Optional[int], str]], size: int, overlap: int) -> List[Chunk]:
    """Chunk each page separately so every chunk keeps an exact page number.

    The section outline carries across pages, so a chunk on page 14 still knows it is inside Section 7.
    """
    chunks: List[Chunk] = []
    outline: List[Tuple[int, str]] = []  # (level, title) from the top-level section down
    for page_number, text in pages:
        line_offsets = list(accumulate([0] + [len(l) for l in text.splitlines(keepends=True)]))
        page_headings = [(line_offsets[start], level, title) for start, _, level, title in headings(text)]
        applied, cursor = 0, 0
        for piece in split_text(text, size, overlap):
            start = text.find(piece, cursor)  # chunks are contiguous slices of the page text
            start = cursor if start < 0 else start
            cursor = start + 1
            found = list(headings(piece))
            heading_lines = {n for first, last, _, _ in found for n in range(first, last + 1)}
            piece_lines = piece.splitlines(keepends=True)
            first_body = next((n for n, l in enumerate(piece_lines) if l.strip() and n not in heading_lines), len(piece_lines))
            body_start = start + sum(len(l) for l in piece_lines[:first_body])
            # The chunk's section is whatever heading precedes its first line of body text (overlap included).
            while applied < len(page_headings) and page_headings[applied][0] < body_start:
                outline = _push(outline, page_headings[applied][1], page_headings[applied][2])
                applied += 1
            # A chunk that opens with its own top-level heading already says where it is.
            opens_with_top = bool(found) and found[0][0] == 0 and outline and found[0][2] == outline[0][0]
            crumb = " › ".join(t for _, t in outline)
            text_out = piece if opens_with_top or not crumb else f"[{crumb}]\n{piece}"
            chunks.append(Chunk(text=text_out, page_number=page_number, index=len(chunks)))
        for _, level, title in page_headings[applied:]:  # headings after the last chunk's start
            outline = _push(outline, level, title)
    return chunks
