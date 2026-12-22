"""Each user's own WhatsApp agent: connect it with an Agent API Key, see its status and its chats.

An Agent Platform agent only chats with the person who created it, so this is a private assistant for the
user's own documents. The key is checked with WhatsApp, encrypted, and never sent back."""

import time
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.whatsapp import _summary, chats_of
from app.auth import current_user, is_admin
from app.config import settings
from app.db import get_db
from app.models import Conversation, User, WhatsAppAgent
from app.schemas import WaConversationDetail, WaConversationOut
from app.services import agent_keys
from app.services import whatsapp as wa

router = APIRouter(prefix="/my/whatsapp", tags=["my whatsapp"])

TAKEN = "This key is already connected to another account."


class ConnectIn(BaseModel):
    api_key: str = Field(min_length=1, max_length=500)


def agent_status(agent: Optional[WhatsAppAgent]) -> dict:
    """What a user (or the owner, without the hint) may see about a connection. Never the key."""
    if agent is None:
        return {"status": "disconnected", "key_hint": None, "error": None, "connected_at": None, "last_poll_at": None}
    return {"status": agent.status, "key_hint": agent.key_hint, "error": agent.last_error,
            "connected_at": agent.connected_at, "last_poll_at": agent.last_poll_at}


def _mine(db: Session, user: User) -> Optional[WhatsAppAgent]:
    return db.query(WhatsAppAgent).filter_by(user_id=user.id).one_or_none()


def _check_with_whatsapp(key: str) -> None:
    """One poll that doesn't wait or move the agent's place: proves the key opens an agent."""
    try:
        wa.AgentTransport(key).updates(None, 0)
    except wa.AgentBusy as exc:
        if "Another poll" in str(exc):
            return  # the key works; something else was polling this agent and has now been replaced
        raise HTTPException(503, "WhatsApp is limiting requests for this agent. Wait a minute and try again.")
    except wa.WhatsAppError as exc:
        if "returned 4" in str(exc):
            raise HTTPException(422, "WhatsApp didn't accept this key. Copy it again from the agent's Chat info > API key.")
        raise HTTPException(502, "Couldn't reach WhatsApp to check the key. Try again in a moment.")


@router.get("")
def read_status(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return agent_status(_mine(db, user))


@router.put("")
async def connect(body: ConnectIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if is_admin(user):
        raise HTTPException(409, "Your agent is set on the server (WHATSAPP_AGENT_API_KEY); manage it on this page's owner view.")
    key = body.api_key.strip()
    if len(key) < 10 or any(c.isspace() for c in key):
        raise HTTPException(422, "That doesn't look like an Agent API Key. Copy the whole key, with no spaces.")
    try:
        fingerprint = agent_keys.fingerprint(key)
        encrypted = agent_keys.encrypt(key)
    except agent_keys.KeysUnavailable:
        raise HTTPException(503, "WhatsApp agents can't be connected yet: the server's encryption secret isn't set.")
    owner_key = settings.whatsapp_agent_api_key
    if owner_key and agent_keys.fingerprint(owner_key) == fingerprint:
        raise HTTPException(409, TAKEN)
    other = db.query(WhatsAppAgent).filter(WhatsAppAgent.key_fingerprint == fingerprint, WhatsAppAgent.user_id != user.id).first()
    if other is not None:
        raise HTTPException(409, TAKEN)
    await run_in_threadpool(_check_with_whatsapp, key)

    agent = _mine(db, user) or WhatsAppAgent(user_id=user.id)
    if agent.key_fingerprint != fingerprint:  # a new or different agent: start reading from now
        agent.poll_offset, agent.since = None, int(time.time())
    agent.key_encrypted, agent.key_fingerprint, agent.key_hint = encrypted, fingerprint, key[-4:]
    agent.status, agent.last_error = "connected", None
    db.add(agent)
    try:
        db.commit()
    except IntegrityError:  # another account connected the same key at the same moment
        db.rollback()
        raise HTTPException(409, TAKEN)
    return agent_status(agent)


@router.delete("", status_code=204)
def disconnect(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Forgets the key. The chats stay in the dashboard."""
    db.query(WhatsAppAgent).filter_by(user_id=user.id).delete()
    db.commit()


@router.get("/conversations", response_model=List[WaConversationOut])
def my_conversations(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return [_summary(c) for c in chats_of(db, user.id).order_by(Conversation.updated_at.desc()).all()]


@router.get("/conversations/{conversation_id}", response_model=WaConversationDetail)
def my_conversation(conversation_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    conv = chats_of(db, user.id).filter(Conversation.id == conversation_id).one_or_none()
    if conv is None:
        raise HTTPException(404, "Conversation not found")
    return {**_summary(conv), "messages": conv.messages}
