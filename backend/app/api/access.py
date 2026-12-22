"""Ownership checks shared by the routes. Someone else's row answers exactly like a missing one (404)."""

from typing import List

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models import Conversation, Document, KnowledgeBase, User


def own_knowledge_bases(db: Session, user: User):
    return db.query(KnowledgeBase).filter(KnowledgeBase.user_id == user.id)


def own_knowledge_base_ids(db: Session, user: User) -> List[str]:
    return [kb_id for (kb_id,) in own_knowledge_bases(db, user).with_entities(KnowledgeBase.id)]


def get_knowledge_base(db: Session, user: User, kb_id: str) -> KnowledgeBase:
    kb = own_knowledge_bases(db, user).filter(KnowledgeBase.id == kb_id).one_or_none()
    if kb is None:
        raise HTTPException(404, "Knowledge base not found")
    return kb


def own_documents(db: Session, user: User):
    return db.query(Document).join(KnowledgeBase).filter(KnowledgeBase.user_id == user.id)


def get_document(db: Session, user: User, document_id: str) -> Document:
    doc = own_documents(db, user).filter(Document.id == document_id).one_or_none()
    if doc is None:
        raise HTTPException(404, "Document not found")
    return doc


def own_conversations(db: Session, user: User):
    return db.query(Conversation).filter(Conversation.user_id == user.id)


def get_conversation(db: Session, user: User, conversation_id: str) -> Conversation:
    conv = own_conversations(db, user).filter(Conversation.id == conversation_id).one_or_none()
    if conv is None:
        raise HTTPException(404, "Conversation not found")
    return conv
