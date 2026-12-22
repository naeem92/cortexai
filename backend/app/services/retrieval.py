from dataclasses import dataclass
from typing import List, Optional

from sqlalchemy.orm import Session

from app.models import Document, DocumentChunk
from app.runtime import Runtime
from app.services import llm, vectorstore


@dataclass
class Hit:
    chunk_id: str
    document_id: str
    filename: str
    page_number: Optional[int]
    content: str
    score: float  # cosine similarity, 1 = identical


def retrieve(db: Session, question: str, knowledge_base_ids: List[str], rt: Runtime, document_id: Optional[str] = None) -> List[Hit]:
    """Search only these knowledge bases (and one document, if given). The caller passes knowledge bases the
    user owns; an empty list finds nothing."""
    if not knowledge_base_ids:
        return []
    embedding = llm.embed_query(question, rt.embed_model)
    nearest = [
        (cid, dist)
        for cid, dist in vectorstore.search(db, rt.embed_model, embedding, rt.top_k, knowledge_base_ids, document_id)
        if dist <= rt.max_distance
    ]
    if not nearest:
        return []
    rows = {
        c.id: c
        for c in db.query(DocumentChunk)
        .join(Document)
        .filter(DocumentChunk.id.in_([cid for cid, _ in nearest]), Document.knowledge_base_id.in_(knowledge_base_ids))
    }
    return [
        Hit(
            chunk_id=cid,
            document_id=rows[cid].document_id,
            filename=rows[cid].document.filename,
            page_number=rows[cid].page_number,
            content=rows[cid].content,
            score=round(1 - dist, 4),
        )
        for cid, dist in nearest
        if cid in rows  # skip vectors whose chunk row is gone
    ]
