"""WhatsApp agent over Meta's WhatsApp Agent Platform: the scheduled poll, plus the dashboard's routes.

The Agent Platform has no webhook: messages and delivery/read receipts are fetched by long-polling, and an
agent can only chat with the person who created it."""

import dataclasses
import hmac
import logging
import time
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.chat import HISTORY_TURNS
from app.auth import owner_id
from app.config import settings
from app.db import SessionLocal, get_db
from app.models import Conversation, KnowledgeBase, Message, MessageSource, _now
from app.schemas import WaConversationDetail, WaConversationOut, WaReplyIn, WaStatusIn, WaTestIn, WhatsAppConfigIn
from app.services import whatsapp as wa

log = logging.getLogger("cortexai.whatsapp")
public = APIRouter(tags=["whatsapp"])  # the Supabase schedule can't send the app password; it has its own secret
router = APIRouter(prefix="/whatsapp", tags=["whatsapp"])

CHANNEL = "wa_agent"
POLL_BUDGET = 25  # seconds a scheduled poll keeps listening; the schedule calls every 30 s
POLL_GAP = 4  # seconds between poll starts: the Agent Platform allows 15 polls a minute
RANK = {"sent": 1, "delivered": 2, "read": 3}  # receipts can arrive out of order; never step back


def _utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)  # SQLite hands datetimes back without a zone


def _agent() -> wa.AgentTransport:
    return wa.AgentTransport(settings.whatsapp_agent_api_key)


def _text_of(message: dict) -> Optional[str]:
    kind = message.get("type")
    if kind == "text":
        return (message.get("text") or {}).get("body")
    if kind == "button":
        return (message.get("button") or {}).get("text")
    if kind == "interactive":
        reply = message.get("interactive") or {}
        return (reply.get("button_reply") or reply.get("list_reply") or {}).get("title")
    return None


def _agent_scope(db: Session, cfg: wa.WhatsAppConfig) -> wa.WhatsAppConfig:
    """The agent is the owner's: it may only search the owner's knowledge bases (or ones made before accounts)."""
    allowed = {
        kb_id
        for (kb_id,) in db.query(KnowledgeBase.id).filter(
            KnowledgeBase.id.in_(cfg.knowledge_base_ids),
            (KnowledgeBase.user_id == owner_id(db)) | KnowledgeBase.user_id.is_(None),
        )
    }
    return dataclasses.replace(cfg, knowledge_base_ids=[k for k in cfg.knowledge_base_ids if k in allowed])


def handle_message(db: Session, cfg: wa.WhatsAppConfig, message: dict, name: Optional[str], agent) -> None:
    """Stores an inbound message and answers it through `agent` (the Agent Platform client)."""
    started = time.monotonic()
    wa_id, message_id = message.get("from"), message.get("id")
    if not wa_id or not message_id:
        return
    # shortcut: two first messages arriving at the same instant can open two chats; add a unique index if seen.
    conv = db.query(Conversation).filter_by(channel=CHANNEL, wa_id=wa_id).first()
    first_contact = conv is None
    if first_contact:
        conv = Conversation(user_id=owner_id(db), title=name or "WhatsApp", channel=CHANNEL, wa_id=wa_id, knowledge_base_ids=[])
        db.add(conv)
    if name:
        conv.contact_name = name
    text = _text_of(message)
    incoming = Message(role="user", content=text or f"[{message.get('type', 'unknown')} message]",
                       wa_message_id=message_id, status="delivered")
    conv.messages.append(incoming)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        return  # read twice (a poll that stopped before saving its offset)

    if agent.mark_read(message_id):  # blue ticks on your phone
        incoming.status = "read"
    if conv.status != "ai":
        conv.updated_at = _now()
        db.commit()
        return  # a person is handling this chat
    if text is None:
        reply = wa.Reply("unsupported", wa.UNSUPPORTED)
    else:
        earlier = [m for m in conv.messages if m.wa_message_id != message_id]
        history = [{"role": m.role, "content": m.content} for m in earlier[-HISTORY_TURNS:]]
        last_kind = next((m.kind for m in reversed(earlier) if m.role == "assistant"), None)
        reply = wa.compose_reply(db, _agent_scope(db, cfg), text, history, last_kind)
    if first_contact and reply.kind != "welcome":
        _send(db, agent, conv, wa.Reply("welcome", wa.welcome(cfg)), None)
    _send(db, agent, conv, reply, int((time.monotonic() - started) * 1000))


def _send(db: Session, agent, conv: Conversation, reply: wa.Reply, response_ms: Optional[int]) -> None:
    kind, status, sent_id = reply.kind, "sent", None
    try:
        sent_id = agent.send_text(conv.wa_id, reply.text)
    except wa.WhatsAppError as exc:
        log.warning("whatsapp send failed: %s", exc)
        kind, status = "send_failed", "failed"
    msg = Message(role="assistant", content=reply.text, kind=kind, response_ms=response_ms, wa_message_id=sent_id,
                  status=status)
    msg.sources = [
        MessageSource(rank=i, document_id=h.document_id, chunk_id=h.chunk_id, filename=h.filename,
                      page_number=h.page_number, content=h.content, relevance_score=h.score)
        for i, h in enumerate(reply.hits, start=1)
    ]
    conv.messages.append(msg)  # not conversation_id=: the session keeps loaded collections across commits
    if reply.handover:
        conv.status = "needs_human"
    conv.updated_at = _now()
    db.commit()


def apply_receipt(db: Session, receipt: dict) -> None:
    """A delivered/read receipt from WhatsApp for a message the agent sent."""
    msg = db.query(Message).filter_by(wa_message_id=receipt["id"]).first() if receipt.get("id") else None
    new = receipt.get("status")
    if msg is not None and new in RANK and RANK[new] > RANK.get(msg.status or "", 0):
        msg.status = new
        db.commit()


# --- Polling ----------------------------------------------------------------------------------------------


def poll_agent(budget: float, wait: int = 20) -> dict:
    """Long-polls the Agent Platform for up to `budget` seconds, answering what arrives.

    The offset is saved after each batch, so a run that stops early loses nothing; a message read twice
    is skipped by its unique WhatsApp id."""
    agent = _agent()
    started, received, error = time.monotonic(), 0, None
    try:
        while True:
            left = budget - (time.monotonic() - started)
            if left < 1:
                break
            with SessionLocal() as db:
                cfg, offset = wa.get_config(db), wa.get_state(db, "agent_offset")
                since = wa.get_state(db, "agent_since")
                if since is None:  # first run: read from the start, but answer only what arrives from now on
                    since = int(time.time())
                    wa.set_state(db, "agent_since", since)
            offset = 0 if offset is None else offset
            poll_started = time.monotonic()
            data = agent.updates(offset, min(wait, int(left)))
            if data is not None:
                for entry in data.get("entry") or []:
                    for change in entry.get("changes") or []:
                        value = change.get("value") or {}
                        names = {c.get("wa_id"): (c.get("profile") or {}).get("name") for c in value.get("contacts") or []}
                        with SessionLocal() as db:
                            for receipt in value.get("statuses") or []:
                                apply_receipt(db, receipt)
                        for message in value.get("messages") or []:
                            if int(message.get("timestamp") or 0) < since:
                                continue  # sent before the agent was connected here
                            received += 1
                            if not cfg.enabled:
                                continue
                            try:
                                with SessionLocal() as db:
                                    handle_message(db, cfg, message, names.get(message.get("from")), agent)
                            except Exception:  # noqa: BLE001 - one bad message must not stop the others
                                log.exception("agent message failed")
                if data.get("next_offset") is not None:
                    with SessionLocal() as db:
                        wa.set_state(db, "agent_offset", data["next_offset"])
            time.sleep(max(0.0, min(POLL_GAP - (time.monotonic() - poll_started), budget - (time.monotonic() - started))))
    except wa.AgentBusy as exc:
        error = None if "Another poll" in str(exc) else str(exc)  # a newer run took over: normal
    except wa.WhatsAppError as exc:
        error = str(exc)
        log.warning("agent poll failed: %s", exc)
    result = {"at": datetime.now(timezone.utc).isoformat(), "ok": error is None, "error": error, "received": received}
    with SessionLocal() as db:
        wa.set_state(db, "agent_last_poll", result)
    return result


@public.post("/whatsapp/agent/poll")
async def scheduled_poll(x_poll_secret: str = Header(default="")):
    """Called by the Supabase schedule every 30 s. Authenticated by WHATSAPP_POLL_SECRET, not the app password."""
    if not (settings.whatsapp_agent_api_key and settings.whatsapp_poll_secret):
        raise HTTPException(503, "The WhatsApp agent is not configured on this server.")
    if not hmac.compare_digest(x_poll_secret.encode(), settings.whatsapp_poll_secret.encode()):
        raise HTTPException(401, "Wrong poll secret.")
    return await run_in_threadpool(poll_agent, POLL_BUDGET)


# --- Dashboard --------------------------------------------------------------------------------------------


def _config_out(db: Session) -> dict:
    return {
        **wa.public_config(wa.get_config(db)),
        "agent_key_set": bool(settings.whatsapp_agent_api_key),
        "agent_poll_secret_set": bool(settings.whatsapp_poll_secret),
        "agent_last_poll": wa.get_state(db, "agent_last_poll"),
    }


@router.get("/config")
def read_config(db: Session = Depends(get_db)):
    return _config_out(db)


@router.put("/config")
def update_config(body: WhatsAppConfigIn, db: Session = Depends(get_db)):
    values = body.model_dump(exclude_none=True)
    if "knowledge_base_ids" in values:
        values["knowledge_base_ids"] = _agent_scope(db, wa.WhatsAppConfig(knowledge_base_ids=values["knowledge_base_ids"])).knowledge_base_ids
    wa.save_config(db, values)
    return _config_out(db)


@router.post("/agent/check")
def check_agent():
    """One quick poll with the server's agent key: answers anything waiting and reports whether the key works."""
    if not settings.whatsapp_agent_api_key:
        return {"ok": False, "error": "WHATSAPP_AGENT_API_KEY is not set on the server.", "received": 0}
    return poll_agent(budget=3, wait=0)


def _summary(conv: Conversation) -> dict:
    last = conv.messages[-1] if conv.messages else None
    return {
        "id": conv.id, "wa_id": conv.wa_id, "contact_name": conv.contact_name, "status": conv.status, "channel": conv.channel,
        "updated_at": conv.updated_at, "last_message": last.content[:160] if last else "", "last_role": last.role if last else "",
    }


@router.get("/conversations", response_model=List[WaConversationOut])
def list_conversations(db: Session = Depends(get_db)):
    convs = db.query(Conversation).filter_by(channel=CHANNEL).order_by(Conversation.updated_at.desc()).all()
    return [_summary(c) for c in convs]


def _wa_conversation(db: Session, conversation_id: str) -> Conversation:
    conv = db.get(Conversation, conversation_id)
    if conv is None or conv.channel != CHANNEL:
        raise HTTPException(404, "Conversation not found")
    return conv


@router.get("/conversations/{conversation_id}", response_model=WaConversationDetail)
def read_conversation(conversation_id: str, db: Session = Depends(get_db)):
    conv = _wa_conversation(db, conversation_id)
    return {**_summary(conv), "messages": conv.messages}


@router.post("/conversations/{conversation_id}/reply", response_model=WaConversationDetail)
def staff_reply(conversation_id: str, body: WaReplyIn, db: Session = Depends(get_db)):
    """A person answers from the dashboard, through the agent. Replying takes the chat over from the AI."""
    conv = _wa_conversation(db, conversation_id)
    text = body.text.strip()
    try:
        sent_id = _agent().send_text(conv.wa_id, text)
    except wa.WhatsAppError as exc:
        raise HTTPException(502, str(exc))
    conv.messages.append(Message(role="assistant", content=text, kind="staff", wa_message_id=sent_id, status="sent"))
    conv.status = "human"
    conv.updated_at = _now()
    db.commit()
    return read_conversation(conversation_id, db)


@router.post("/conversations/{conversation_id}/status", response_model=WaConversationDetail)
def set_status(conversation_id: str, body: WaStatusIn, db: Session = Depends(get_db)):
    conv = _wa_conversation(db, conversation_id)
    conv.status = body.status
    db.commit()
    return read_conversation(conversation_id, db)


@router.post("/test")
def test_agent(body: WaTestIn, db: Session = Depends(get_db)):
    """Runs the exact reply logic with the saved settings. Nothing is sent or stored."""
    reply = wa.compose_reply(db, _agent_scope(db, wa.get_config(db)), body.message.strip(), [t.model_dump() for t in body.history], body.last_kind)
    return {
        "kind": reply.kind,
        "text": reply.text,
        "handover": reply.handover,
        "sources": [
            {"rank": i, "document_id": h.document_id, "chunk_id": h.chunk_id, "filename": h.filename,
             "page_number": h.page_number, "content": h.content, "relevance_score": h.score}
            for i, h in enumerate(reply.hits, start=1)
        ],
    }


@router.get("/analytics")
def analytics(days: int = Query(14, ge=1, le=90), db: Session = Depends(get_db)):
    now = datetime.now(timezone.utc)
    since = (now - timedelta(days=days - 1)).date()
    # shortcut: counts in Python over all WhatsApp messages; move to SQL GROUP BY past ~100k messages.
    rows = (
        db.query(Message.role, Message.kind, Message.response_ms, Message.created_at, Conversation.wa_id)
        .join(Conversation)
        .filter(Conversation.channel == CHANNEL)
        .all()
    )
    rows = [r for r in rows if _utc(r.created_at).date() >= since]
    per_day = {(since + timedelta(days=i)).isoformat(): {"inbound": 0, "replies": 0} for i in range(days)}
    kinds: Counter = Counter()
    for r in rows:
        day = per_day.get(_utc(r.created_at).date().isoformat())
        if day is not None:
            day["inbound" if r.role == "user" else "replies"] += 1
        if r.role == "assistant":
            kinds[r.kind or "answer"] += 1
    timed = [r.response_ms for r in rows if r.response_ms is not None and r.kind in ("answer", "not_found", "handover")]
    return {
        "days": days,
        "per_day": [{"date": d, **v} for d, v in per_day.items()],
        "inbound": sum(1 for r in rows if r.role == "user"),
        "contacts": len({r.wa_id for r in rows if r.role == "user"}),
        "all_contacts": db.query(Conversation).filter_by(channel=CHANNEL).count(),
        "needs_human": db.query(Conversation).filter_by(channel=CHANNEL, status="needs_human").count(),
        "kinds": dict(kinds),
        "avg_response_ms": round(sum(timed) / len(timed)) if timed else None,
    }
