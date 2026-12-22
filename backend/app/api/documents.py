from datetime import datetime, timedelta, timezone
from urllib.parse import quote
from pathlib import Path
from typing import List, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.api.access import get_document, get_knowledge_base, own_documents
from app.auth import current_user
from app.config import settings
from app.db import get_db
from app.models import DocStatus, Document, User, _id
from app.schemas import ChunkOut, DocumentOut
from app.services import vectorstore
from app.services.extraction import ALLOWED_TYPES, MAGIC
from app.services.ingestion import index_document, read_original

router = APIRouter(prefix="/documents", tags=["documents"])

READ_SIZE = 1024 * 1024
MEDIA_TYPES = {"pdf": "application/pdf", "txt": "text/plain; charset=utf-8", "md": "text/markdown; charset=utf-8",
               "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"}
STUCK_AFTER = timedelta(minutes=10)  # a job that timed out on the server stays "processing"; allow a retry


def queue_indexing(background: BackgroundTasks, document_id: str) -> None:
    if settings.vercel:  # serverless functions stop once the response is sent, so index before replying
        index_document(document_id)
    else:
        background.add_task(index_document, document_id)


def purge_document(db: Session, doc: Document) -> None:
    """Remove a document's vectors and any legacy file on disk. The caller deletes the row."""
    vectorstore.delete_document(db, doc.id)
    if doc.storage_path:
        Path(doc.storage_path).unlink(missing_ok=True)


@router.post("", response_model=DocumentOut, status_code=201)
async def upload_document(
    background: BackgroundTasks,
    file: UploadFile = File(...),
    knowledge_base_id: str = Form(...),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    get_knowledge_base(db, user, knowledge_base_id)  # 404 unless it is the caller's
    filename = Path(file.filename or "").name.strip()  # never trust a client path
    ext = Path(filename).suffix.lower()
    if not filename or ext not in ALLOWED_TYPES:
        raise HTTPException(415, f"Unsupported file type. Allowed: {', '.join(sorted(ALLOWED_TYPES))}")
    file_type = ALLOWED_TYPES[ext]

    limit = settings.max_upload_mb * 1024 * 1024
    data = bytearray()
    while block := await file.read(READ_SIZE):
        if not data and file_type in MAGIC and not block.startswith(MAGIC[file_type]):
            raise HTTPException(415, f"This file is not a valid {file_type.upper()}.")
        data += block
        if len(data) > limit:
            raise HTTPException(413, f"File is larger than {settings.max_upload_mb} MB.")
    if not data:
        raise HTTPException(400, "The file is empty.")

    doc = Document(
        id=_id(),
        knowledge_base_id=knowledge_base_id,
        filename=filename[:255],
        file_type=file_type,
        file_size=len(data),
        file_data=bytes(data),
        status=DocStatus.PENDING,
    )
    db.add(doc)
    db.commit()
    await run_in_threadpool(queue_indexing, background, doc.id)
    db.refresh(doc)
    return doc


@router.get("", response_model=List[DocumentOut])
def list_documents(
    knowledge_base_id: Optional[str] = None, user: User = Depends(current_user), db: Session = Depends(get_db)
):
    q = own_documents(db, user)
    if knowledge_base_id:
        q = q.filter(Document.knowledge_base_id == knowledge_base_id)
    return q.order_by(Document.created_at.desc()).all()


@router.get("/{document_id}", response_model=DocumentOut)
def read_document(document_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return get_document(db, user, document_id)


@router.get("/{document_id}/chunks", response_model=List[ChunkOut])
def read_chunks(document_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return get_document(db, user, document_id).chunks


@router.get("/{document_id}/file")
def download_file(document_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    doc = get_document(db, user, document_id)
    try:
        data = read_original(doc)
    except FileNotFoundError:
        raise HTTPException(404, "Stored file is missing")
    # inline so PDFs open in the browser tab (citations link to #page=N)
    return Response(data, media_type=MEDIA_TYPES[doc.file_type], headers={
        "Content-Disposition": f"inline; filename*=UTF-8''{quote(doc.filename)}",
        "X-Content-Type-Options": "nosniff",
    })


@router.post("/{document_id}/reindex", response_model=DocumentOut)
def reindex_document(
    document_id: str, background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)
):
    doc = get_document(db, user, document_id)
    if doc.status == DocStatus.PROCESSING and not is_stuck(doc):
        raise HTTPException(409, "This document is already being processed.")
    doc.status, doc.error = DocStatus.PENDING, None
    db.commit()
    queue_indexing(background, doc.id)
    db.refresh(doc)
    return doc


def is_stuck(doc: Document) -> bool:
    updated = doc.updated_at if doc.updated_at.tzinfo else doc.updated_at.replace(tzinfo=timezone.utc)  # SQLite drops tz
    return datetime.now(timezone.utc) - updated > STUCK_AFTER


@router.delete("/{document_id}", status_code=204)
def delete_document(document_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    doc = get_document(db, user, document_id)
    purge_document(db, doc)
    db.delete(doc)
    db.commit()
