from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import case, func
from sqlalchemy.orm import Session

from app.api.documents import purge_document
from app.db import get_db
from app.models import DocStatus, Document, KnowledgeBase
from app.schemas import KnowledgeBaseIn, KnowledgeBaseOut

router = APIRouter(prefix="/knowledge-bases", tags=["knowledge bases"])


def _with_counts(db: Session, kbs: List[KnowledgeBase]) -> List[KnowledgeBaseOut]:
    stats = {
        kb_id: (total, indexed, last)
        for kb_id, total, indexed, last in db.query(
            Document.knowledge_base_id,
            func.count(Document.id),
            func.sum(case((Document.status == DocStatus.INDEXED, 1), else_=0)),
            func.max(Document.updated_at),
        ).group_by(Document.knowledge_base_id)
    }
    out = []
    for kb in kbs:
        total, indexed, last = stats.get(kb.id, (0, 0, None))
        out.append(
            KnowledgeBaseOut.model_validate(kb).model_copy(
                update={"document_count": total, "indexed_count": indexed or 0, "last_updated": last}
            )
        )
    return out


@router.post("", response_model=KnowledgeBaseOut, status_code=201)
def create_knowledge_base(body: KnowledgeBaseIn, db: Session = Depends(get_db)):
    kb = KnowledgeBase(name=body.name.strip(), description=body.description.strip())
    db.add(kb)
    db.commit()
    return _with_counts(db, [kb])[0]


@router.get("", response_model=List[KnowledgeBaseOut])
def list_knowledge_bases(db: Session = Depends(get_db)):
    return _with_counts(db, db.query(KnowledgeBase).order_by(KnowledgeBase.created_at).all())


@router.get("/{kb_id}", response_model=KnowledgeBaseOut)
def read_knowledge_base(kb_id: str, db: Session = Depends(get_db)):
    kb = db.get(KnowledgeBase, kb_id)
    if kb is None:
        raise HTTPException(404, "Knowledge base not found")
    return _with_counts(db, [kb])[0]


@router.delete("/{kb_id}", status_code=204)
def delete_knowledge_base(kb_id: str, db: Session = Depends(get_db)):
    kb = db.get(KnowledgeBase, kb_id)
    if kb is None:
        raise HTTPException(404, "Knowledge base not found")
    for doc in kb.documents:
        purge_document(db, doc)
    db.delete(kb)
    db.commit()
