"""The owner's read-only view of any user's account.

Each route loads the inspected user and runs the same scoped queries that user's own pages use, so the owner
sees exactly what they see and nothing else. GET only: nothing here can change an account.
"""

from datetime import datetime, timedelta, timezone
from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api import chat, documents, knowledge, system
from app.api.access import get_conversation, own_conversations, own_documents
from app.api.auth import FAILURE_WINDOW, user_out
from app.api.my_whatsapp import agent_status
from app.api.whatsapp import CHANNEL, _summary
from app.config import settings
from app.services import whatsapp as wa
from app.db import get_db
from app.models import AuthSession, Conversation, Document, KnowledgeBase, LoginFailure, Message, User, WhatsAppAgent
from app.schemas import ChunkOut, ConversationDetail, ConversationOut, DocumentOut, KnowledgeBaseOut, WaConversationDetail, WaConversationOut

router = APIRouter(prefix="/admin/users", tags=["admin"])


def _target(user_id: str, db: Session) -> User:
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(404, "User not found")
    return user


def _profile(user: User) -> dict:
    return {**user_out(user), "created_at": user.created_at, "last_login_at": user.last_login_at}


def _whatsapp(db: Session, user: User, agents: dict) -> dict:
    """Connection status as the owner sees it: never the key, not even its last characters."""
    if user.is_owner:  # the owner's agent is the server's WHATSAPP_AGENT_API_KEY
        if not settings.whatsapp_agent_api_key:
            return {"status": "disconnected", "error": None, "connected_at": None, "last_poll_at": None}
        last = wa.get_state(db, "agent_last_poll") or {}
        ok = last.get("ok", True)
        return {"status": "connected" if ok else "error", "error": None if ok else last.get("error"),
                "connected_at": None, "last_poll_at": last.get("at")}
    return {k: v for k, v in agent_status(agents.get(user.id)).items() if k != "key_hint"}


@router.get("")
def list_users(db: Session = Depends(get_db)):
    chats = dict(
        db.query(Conversation.user_id, func.count()).filter(Conversation.user_id.isnot(None)).group_by(Conversation.user_id).all()
    )
    doc_counts = dict(db.query(KnowledgeBase.user_id, func.count(Document.id)).join(Document).group_by(KnowledgeBase.user_id).all())
    agents = {a.user_id: a for a in db.query(WhatsAppAgent).all()}
    return [
        {**_profile(u), "documents": doc_counts.get(u.id, 0), "conversations": chats.get(u.id, 0),
         "whatsapp": _whatsapp(db, u, agents)}
        for u in db.query(User).order_by(User.created_at).all()
    ]


@router.get("/{user_id}")
def read_user(user_id: str, db: Session = Depends(get_db)):
    user = _target(user_id, db)
    now = datetime.now(timezone.utc)
    msgs = own_conversations(db, user).join(Message)
    answers = msgs.filter(Message.role == "assistant", Message.response_ms.isnot(None))
    agents = {a.user_id: a for a in db.query(WhatsAppAgent).filter_by(user_id=user.id)}
    return {
        **_profile(user),
        "whatsapp": _whatsapp(db, user, agents),
        "stats": system.stats(user=user, db=db),
        "activity": {
            "signed_in_devices": db.query(AuthSession).filter(AuthSession.user_id == user.id, AuthSession.expires_at > now).count(),
            "recent_failed_sign_ins": db.query(LoginFailure)
            .filter(LoginFailure.email == user.email, LoginFailure.created_at > now - FAILURE_WINDOW)
            .count(),
            "web_chats": own_conversations(db, user).filter(Conversation.channel == "web").count(),
            "whatsapp_chats": own_conversations(db, user).filter(Conversation.channel == CHANNEL).count(),
            "messages": msgs.with_entities(func.count(Message.id)).scalar(),
            "last_message_at": msgs.with_entities(func.max(Message.created_at)).scalar(),
            "last_upload_at": own_documents(db, user).with_entities(func.max(Document.created_at)).scalar(),
            "avg_response_ms": answers.with_entities(func.avg(Message.response_ms)).scalar(),
            "failed_documents": own_documents(db, user).filter(Document.status == "failed").count(),
        },
    }


@router.get("/{user_id}/knowledge-bases", response_model=List[KnowledgeBaseOut])
def user_knowledge_bases(user_id: str, db: Session = Depends(get_db)):
    return knowledge.list_knowledge_bases(user=_target(user_id, db), db=db)


@router.get("/{user_id}/documents", response_model=List[DocumentOut])
def user_documents(user_id: str, db: Session = Depends(get_db)):
    return documents.list_documents(knowledge_base_id=None, user=_target(user_id, db), db=db)


@router.get("/{user_id}/documents/{document_id}", response_model=DocumentOut)
def user_document(user_id: str, document_id: str, db: Session = Depends(get_db)):
    return documents.read_document(document_id, user=_target(user_id, db), db=db)


@router.get("/{user_id}/documents/{document_id}/chunks", response_model=List[ChunkOut])
def user_document_chunks(user_id: str, document_id: str, db: Session = Depends(get_db)):
    return documents.read_chunks(document_id, user=_target(user_id, db), db=db)


@router.get("/{user_id}/documents/{document_id}/file")
def user_document_file(user_id: str, document_id: str, db: Session = Depends(get_db)):
    return documents.download_file(document_id, user=_target(user_id, db), db=db)


@router.get("/{user_id}/conversations", response_model=List[ConversationOut])
def user_conversations(user_id: str, db: Session = Depends(get_db)):
    return chat.list_conversations(user=_target(user_id, db), db=db)


@router.get("/{user_id}/conversations/{conversation_id}", response_model=ConversationDetail)
def user_conversation(user_id: str, conversation_id: str, db: Session = Depends(get_db)):
    conv = get_conversation(db, _target(user_id, db), conversation_id)
    if conv.channel != "web":
        raise HTTPException(404, "Conversation not found")
    return conv


@router.get("/{user_id}/whatsapp", response_model=List[WaConversationOut])
def user_whatsapp(user_id: str, db: Session = Depends(get_db)):
    convs = own_conversations(db, _target(user_id, db)).filter(Conversation.channel == CHANNEL)
    return [_summary(c) for c in convs.order_by(Conversation.updated_at.desc()).all()]


@router.get("/{user_id}/whatsapp/{conversation_id}", response_model=WaConversationDetail)
def user_whatsapp_chat(user_id: str, conversation_id: str, db: Session = Depends(get_db)):
    conv = get_conversation(db, _target(user_id, db), conversation_id)
    if conv.channel != CHANNEL:
        raise HTTPException(404, "Conversation not found")
    return {**_summary(conv), "messages": conv.messages}
