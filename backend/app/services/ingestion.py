"""Indexing pipeline: extract → chunk → embed → store vectors and chunk text."""

import logging
from pathlib import Path

from app.config import settings
from app.db import SessionLocal
from app.models import DocStatus, Document, DocumentChunk, _id
from app.runtime import get_runtime
from app.services import doc_facts, llm, vectorstore
from app.services.chunking import chunk_pages
from app.services.extraction import extract

log = logging.getLogger("cortexai.ingestion")


def read_original(doc: Document) -> bytes:
    """The uploaded file. Documents uploaded before files moved into the database are still on disk."""
    if doc.file_data is not None:
        return doc.file_data
    return Path(doc.storage_path).read_bytes()


def index_document(document_id: str) -> None:
    """Runs as a background task with its own session. Never raises: failures land on the document row."""
    db = SessionLocal()
    try:
        doc = db.get(Document, document_id)
        if doc is None:
            return
        doc.status, doc.error = DocStatus.PROCESSING, None
        db.commit()
        rt = get_runtime(db)
        try:
            data = read_original(doc)
            pages = extract(data, doc.file_type)
            chunks = chunk_pages(pages, settings.chunk_size_chars, settings.chunk_overlap_chars)
            if not chunks:
                raise ValueError("No text could be extracted. Scanned PDFs (images only) are not supported yet.")
            # Embed before touching the old index, so a failed re-index leaves the previous one usable.
            embeddings = llm.embed_documents([c.text for c in chunks], rt.embed_model)

            vectorstore.delete_document(db, doc.id)
            db.query(DocumentChunk).filter_by(document_id=doc.id).delete()
            rows = [
                DocumentChunk(id=_id(), document_id=doc.id, chunk_index=c.index, page_number=c.page_number, content=c.text)
                for c in chunks
            ]
            db.add_all(rows)
            vectorstore.add(
                db,
                rt.embed_model,
                ids=[r.id for r in rows],
                embeddings=embeddings,
                metadatas=[
                    {"document_id": doc.id, "knowledge_base_id": doc.knowledge_base_id, "chunk_index": r.chunk_index}
                    for r in rows
                ],
            )
            doc.status = DocStatus.INDEXED
            doc.page_count = sum(1 for n, _ in pages if n is not None)
            doc.chunk_count = len(rows)
            try:
                doc_facts.save_rows(doc, data)
            except Exception:  # noqa: BLE001 - a table count is a nice-to-have; it's retried when asked for
                doc.table_count = doc.table_rows = None
            db.commit()
            log.info("indexed document %s (%d chunks)", doc.id, len(rows))
        except Exception as exc:  # noqa: BLE001 - any failure must be reported to the user, not crash the worker
            db.rollback()
            doc = db.get(Document, document_id)
            if doc is None:  # deleted while indexing: nothing to report the failure on
                return
            doc.status, doc.error = DocStatus.FAILED, llm.friendly_error(exc)
            db.commit()
            log.warning("indexing failed for document %s: %s", document_id, type(exc).__name__)
    finally:
        db.close()

