"""Facts about a user's documents, read from the database and the files: what the assistant's tools return."""

import logging
import re
from dataclasses import dataclass
from datetime import datetime
from io import BytesIO
from typing import List, Optional, Tuple

from sqlalchemy.orm import Session

from app.models import DocStatus, Document, DocumentChunk, KnowledgeBase
from app.services.retrieval import Hit

log = logging.getLogger("cortexai.facts")

MAX_LISTED = 100  # shortcut: only the newest 100 documents go in the prompt; add a list tool if users keep more
MAX_TABLE_PAGES = 100  # PDF pages scanned for tables
READ_BUDGET = 60_000  # characters of a document returned by one read


@dataclass
class Rows:
    tables: int
    rows: int
    pages: List[int]  # PDF pages the tables are on
    lines: Optional[int] = None  # text files: non-empty lines
    scanned: Optional[int] = None  # PDF pages looked at, when fewer than all


def count_rows(data: bytes, file_type: str) -> Rows:
    """Rows in the file's tables: PDF tables PyMuPDF can detect (ruled ones), Word tables, Markdown tables."""
    if file_type == "pdf":
        import fitz  # PyMuPDF

        tables = rows = 0
        pages: List[int] = []
        with fitz.open(stream=data, filetype="pdf") as pdf:
            n = min(pdf.page_count, MAX_TABLE_PAGES)
            for i in range(n):
                try:
                    found = pdf[i].find_tables().tables
                except Exception:  # noqa: BLE001 - an odd page shouldn't stop the count
                    continue
                if found:
                    pages.append(i + 1)
                tables += len(found)
                rows += sum(t.row_count for t in found)
            return Rows(tables, rows, pages, scanned=n if n < pdf.page_count else None)
    if file_type == "docx":
        import docx

        found = docx.Document(BytesIO(data)).tables
        return Rows(len(found), sum(len(t.rows) for t in found), [])
    lines = [ln.strip() for ln in data.decode("utf-8", errors="replace").splitlines() if ln.strip()]
    table_lines = [ln for ln in lines if ln.startswith("|")]
    separators = [ln for ln in table_lines if re.fullmatch(r"\|?[\s:|-]*-[\s:|-]*", ln)]
    return Rows(len(separators), len(table_lines) - len(separators), [], lines=len(lines))


def save_rows(doc: Document, data: bytes) -> Rows:
    rows = count_rows(data, doc.file_type)
    doc.table_count, doc.table_rows = rows.tables, rows.rows
    return rows


def library(db: Session, kb_ids: List[str]) -> List[Document]:
    """The documents in these knowledge bases, newest first. kb_ids must already be the user's own."""
    if not kb_ids:
        return []
    return db.query(Document).filter(Document.knowledge_base_id.in_(kb_ids)).order_by(Document.created_at.desc()).all()


def _date(d: datetime) -> str:
    return d.strftime("%d %b %Y")


def _tables(doc: Document) -> str:
    if doc.table_count is None:
        return "tables not counted yet"
    if not doc.table_count:
        return "no tables"
    return f"{doc.table_count} table{'s' if doc.table_count != 1 else ''} with {doc.table_rows} rows"


def describe_library(db: Session, docs: List[Document], kb_ids: List[str], scope: str) -> str:
    """The document list for the system prompt. scope: which knowledge bases this conversation uses."""
    kbs = {k.id: k.name for k in db.query(KnowledgeBase).filter(KnowledgeBase.id.in_(kb_ids))} if kb_ids else {}
    by_status = {s: sum(d.status == s for d in docs) for s in (DocStatus.INDEXED, DocStatus.PROCESSING, DocStatus.PENDING, DocStatus.FAILED)}
    status = ", ".join(f"{n} {s}" for s, n in by_status.items() if n) or "none"
    pdf_pages = sum(d.page_count for d in docs if d.file_type == "pdf")
    head = [
        f"THE USER'S DOCUMENTS (facts from the database, today is {_date(datetime.now())})",
        f"Knowledge bases in scope: {scope}: " + (", ".join(f'"{n}"' for n in kbs.values()) or "none"),
        f"Totals: {len(docs)} document{'s' if len(docs) != 1 else ''} ({status}); "
        f"{pdf_pages} PDF pages in total; {sum(d.chunk_count for d in docs)} indexed passages.",
    ]
    if not docs:
        return "\n".join(head + ["The user has not uploaded any documents here yet."])
    lines = []
    for i, d in enumerate(docs[:MAX_LISTED], start=1):
        pages = f"{d.page_count} page{'s' if d.page_count != 1 else ''}" if d.file_type == "pdf" else "no fixed pages"
        state = d.status + (f" (error: {d.error})" if d.status == DocStatus.FAILED and d.error else "")
        latest = ", latest upload" if i == 1 else ""
        lines.append(
            f'{i}. "{d.filename}": {d.file_type.upper()}, {pages}, {_tables(d)}, knowledge base "{kbs.get(d.knowledge_base_id, "?")}", '
            f"uploaded {_date(d.created_at)}{latest}, {state}"
        )
    if len(docs) > MAX_LISTED:
        lines.append(f"(and {len(docs) - MAX_LISTED} older documents not listed)")
    return "\n".join(head + ["Newest first:"] + lines)


def _key(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", name.lower()).strip()


def find_document(docs: List[Document], name: str) -> Tuple[Optional[Document], Optional[str]]:
    """The document the model named, or an error to send back to it."""
    want = _key(name or "")
    exact = [d for d in docs if _key(d.filename) == want]
    if len(exact) == 1:
        return exact[0], None
    partial = [d for d in docs if want and (want in _key(d.filename) or _key(d.filename.rsplit(".", 1)[0]) in want)]
    if len(partial) == 1:
        return partial[0], None
    names = ", ".join(f'"{d.filename}"' for d in (partial or docs)[:20])
    if partial:
        return None, f'"{name}" matches several documents: {names}. Use the exact file name.'
    return None, f'No document named "{name}". The documents are: {names or "none"}.'


def details(db: Session, doc: Document, read_original) -> dict:
    """Everything known about one document; counts its tables first if that was never done."""
    info = {
        "file_name": doc.filename,
        "type": doc.file_type.upper(),
        "status": doc.status,
        "size_bytes": doc.file_size,
        "uploaded": _date(doc.created_at),
        "pages": doc.page_count if doc.file_type == "pdf" else "no fixed pages (not a PDF)",
        "indexed_passages": doc.chunk_count,
    }
    if doc.error:
        info["error"] = doc.error
    try:
        rows = save_rows(doc, read_original(doc))
        db.commit()
    except Exception as exc:  # noqa: BLE001 - report what's missing instead of failing the answer
        log.warning("counting tables failed for %s: %s", doc.id, type(exc).__name__)
        info["tables"] = "unknown: the original file could not be read"
        return info
    info["tables"], info["table_rows_including_headers"] = rows.tables, rows.rows
    if rows.pages:
        info["table_pages"] = rows.pages
    if rows.lines is not None:
        info["non_empty_text_lines"] = rows.lines
    if rows.scanned:
        info["note"] = f"only the first {rows.scanned} pages were checked for tables"
    if doc.file_type == "pdf" and not rows.tables:
        info["table_note"] = "only tables drawn with lines are detected; tables laid out with spaces are not counted"
    return info


def read_passages(db: Session, doc: Document, from_page: Optional[int] = None, to_page: Optional[int] = None) -> Tuple[List[Hit], Optional[str]]:
    """The document's passages in reading order, spread evenly across it when too long for one read."""
    q = db.query(DocumentChunk).filter_by(document_id=doc.id)
    if from_page:
        q = q.filter(DocumentChunk.page_number >= from_page)
    if to_page:
        q = q.filter(DocumentChunk.page_number <= to_page)
    chunks = q.order_by(DocumentChunk.chunk_index).all()
    note = None
    total = sum(len(c.content) for c in chunks)
    if total > READ_BUDGET:
        keep = max(1, int(len(chunks) * READ_BUDGET / total))
        step = len(chunks) / keep
        note = f"Too long to read whole: {keep} of {len(chunks)} passages, spread evenly. Read a page range for more detail."
        chunks = [chunks[int(i * step)] for i in range(keep)]
    hits = [Hit(chunk_id=c.id, document_id=doc.id, filename=doc.filename, page_number=c.page_number, content=c.content, score=1.0) for c in chunks]
    return hits, note
