from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import case, func
from sqlalchemy.orm import Session

from app.api.access import get_knowledge_base, own_knowledge_bases
from app.api.documents import purge_document
from app.auth import current_user
from app.db import get_db
from app.models import DocStatus, Document, KnowledgeBase, User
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
        )
        .filter(Document.knowledge_base_id.in_([kb.id for kb in kbs]))
        .group_by(Document.knowledge_base_id)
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
def create_knowledge_base(body: KnowledgeBaseIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    kb = KnowledgeBase(user_id=user.id, name=body.name.strip(), description=body.description.strip())
    db.add(kb)
    db.commit()
    return _with_counts(db, [kb])[0]


@router.get("", response_model=List[KnowledgeBaseOut])
def list_knowledge_bases(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _with_counts(db, own_knowledge_bases(db, user).order_by(KnowledgeBase.created_at).all())


@router.get("/{kb_id}", response_model=KnowledgeBaseOut)
def read_knowledge_base(kb_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _with_counts(db, [get_knowledge_base(db, user, kb_id)])[0]


@router.delete("/{kb_id}", status_code=204)
def delete_knowledge_base(kb_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    kb = get_knowledge_base(db, user, kb_id)
    for doc in kb.documents:
        purge_document(db, doc)
    db.delete(kb)
    db.commit()
