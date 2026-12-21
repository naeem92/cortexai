"""Health, dashboard statistics and runtime settings."""

import time
from dataclasses import asdict

from fastapi import APIRouter, BackgroundTasks, Depends
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.documents import queue_indexing
from app.config import settings
from app.db import get_db
from app.models import Conversation, Document, DocumentChunk, DocStatus, KnowledgeBase, Message
from app.runtime import get_runtime, save_runtime
from app.schemas import ConversationOut, DocumentOut, RuntimeSettings
from app.services import llm

router = APIRouter(tags=["system"])


_models_cache = {"at": None, "models": []}
CACHE_SECONDS = 60  # the UI polls health; don't call the Gemini API every few seconds


def _has(models, name: str) -> bool:
    return name in models or f"{name}:latest" in models


def _available_models():
    fresh = _models_cache["at"] is not None and time.monotonic() - _models_cache["at"] < CACHE_SECONDS
    if settings.llm_provider == "gemini" and fresh:
        return _models_cache["models"]
    models = llm.list_models()
    _models_cache.update(at=time.monotonic(), models=models)
    return models


@router.get("/health")
def health(db: Session = Depends(get_db)):
    rt = get_runtime(db)
    try:
        models = _available_models()
        runtime = {"reachable": True, "models": models, "error": None}
    except Exception as exc:  # noqa: BLE001 - health must report, not fail
        models, runtime = [], {"reachable": False, "models": [], "error": llm.friendly_error(exc)}
    return {
        "status": "ok",
        "provider": settings.llm_provider,
        "runtime": runtime,
        "chat_model": rt.chat_model,
        "chat_model_ready": _has(models, rt.chat_model),
        "embed_model": rt.embed_model,
        "embed_model_ready": _has(models, rt.embed_model),
    }


@router.get("/stats")
def stats(db: Session = Depends(get_db)):
    by_status = dict(db.query(Document.status, func.count(Document.id)).group_by(Document.status).all())
    recent_docs = db.query(Document).order_by(Document.updated_at.desc()).limit(6).all()
    recent_convs = db.query(Conversation).order_by(Conversation.updated_at.desc()).limit(6).all()
    return {
        "knowledge_bases": db.query(func.count(KnowledgeBase.id)).scalar(),
        "documents": sum(by_status.values()),
        "documents_by_status": {
            s: by_status.get(s, 0)
            for s in (DocStatus.PENDING, DocStatus.PROCESSING, DocStatus.INDEXED, DocStatus.FAILED)
        },
        "chunks": db.query(func.count(DocumentChunk.id)).scalar(),
        "conversations": db.query(func.count(Conversation.id)).scalar(),
        "questions": db.query(func.count(Message.id)).filter(Message.role == "user").scalar(),
        "storage_bytes": db.query(func.coalesce(func.sum(Document.file_size), 0)).scalar(),
        "recent_documents": [DocumentOut.model_validate(d) for d in recent_docs],
        "recent_conversations": [ConversationOut.model_validate(c) for c in recent_convs],
    }


@router.get("/settings")
def read_settings(db: Session = Depends(get_db)):
    return {
        **asdict(get_runtime(db)),
        "provider": settings.llm_provider,
        "ollama_base_url": settings.ollama_base_url,
        "data_dir": str(settings.data_dir),
        "max_upload_mb": settings.max_upload_mb,
    }


@router.put("/settings")
def update_settings(body: RuntimeSettings, db: Session = Depends(get_db)):
    save_runtime(db, body.model_dump())
    return read_settings(db)


@router.post("/settings/reindex-all")
def reindex_all(background: BackgroundTasks, db: Session = Depends(get_db)):
    """Needed after changing the embedding model: each model has its own vector index."""
    docs = db.query(Document).filter(Document.status != DocStatus.PROCESSING).all()
    for doc in docs:
        doc.status, doc.error = DocStatus.PENDING, None
    db.commit()
    # shortcut: on Vercel this indexes one document after another inside one request (5 min limit);
    # fine for a few documents, move to a job queue for many.
    for doc in docs:
        queue_indexing(background, doc.id)
    return {"queued": len(docs)}
