"""WhatsApp agent over Meta's WhatsApp Agent Platform: the scheduled poll, plus the dashboard's routes.

The Agent Platform has no webhook: messages and delivery/read receipts are fetched by long-polling, and an
agent can only chat with the person who created it."""

import dataclasses
import hmac
import logging
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import List, Optional, Tuple

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.chat import HISTORY_TURNS
from app.auth import owner_id
from app.config import settings
from app.db import SessionLocal, get_db
from app.models import Conversation, KnowledgeBase, Message, MessageSource, WhatsAppAgent, _now
from app.schemas import WaConversationDetail, WaConversationOut, WaReplyIn, WaStatusIn, WaTestIn, WhatsAppConfigIn
from app.services import agent_keys, assistant
from app.services import whatsapp as wa

log = logging.getLogger("cortexai.whatsapp")
public = APIRouter(tags=["whatsapp"])  # the Supabase schedule can't send the app password; it has its own secret
router = APIRouter(prefix="/whatsapp", tags=["whatsapp"])

CHANNEL = "wa_agent"
# One quick check per scheduled call, not a 25 s long-poll: holding the function open between calls kept it
# running ~83% of the day and exhausted Vercel Hobby's provisioned-memory limit. Replies wait up to 30 s.
POLL_BUDGET = 3  # seconds; with wait=0 this is a single fetch
POLL_GAP = 4  # seconds between poll starts: the Agent Platform allows 15 polls a minute
MAX_PARALLEL = 16  # agents polled side by side in one scheduled run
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


def chats_of(db: Session, user_id: Optional[str]):
    """One account's WhatsApp chats. Every lookup goes through this, so agents never see each other's chats."""
    q = db.query(Conversation).filter(Conversation.channel == CHANNEL)
    return q.filter(Conversation.user_id == user_id) if user_id else q.filter(Conversation.user_id.is_(None))


def user_config(db: Session, user_id: str) -> wa.WhatsAppConfig:
    """A user's private assistant: every one of their knowledge bases, and no handover (they are the only person in the chat)."""
    kb_ids = [kb_id for (kb_id,) in db.query(KnowledgeBase.id).filter(KnowledgeBase.user_id == user_id)]
    return wa.WhatsAppConfig(
        enabled=True,
        welcome_message="Hi! 👋 I'm your {name}. Ask me anything about your documents and I'll answer with sources.",
        knowledge_base_ids=kb_ids,
        handover_keywords="",
        handover_on_not_found=False,
    )


@dataclasses.dataclass
class Slot:
    """One agent to poll: the owner's (server key and settings) or a user's (their saved key)."""

    user_id: Optional[str]
    key: str
    agent_id: Optional[str] = None  # the user's WhatsAppAgent row; None for the owner's server agent

    def config(self, db: Session) -> wa.WhatsAppConfig:
        return _agent_scope(db, wa.get_config(db)) if self.agent_id is None else user_config(db, self.user_id)

    def position(self, db: Session) -> Tuple[int, int]:
        """(offset, since): where reading continues, and the time before which messages aren't answered."""
        if self.agent_id is None:
            offset, since = wa.get_state(db, "agent_offset"), wa.get_state(db, "agent_since")
            if since is None:  # first run: read from the start, but answer only what arrives from now on
                since = int(time.time())
                wa.set_state(db, "agent_since", since)
            return offset or 0, since
        row = db.get(WhatsAppAgent, self.agent_id)
        return (row.poll_offset or 0, row.since) if row else (0, 2**31)

    def save_offset(self, db: Session, offset: int) -> None:
        if self.agent_id is None:
            wa.set_state(db, "agent_offset", offset)
        elif row := db.get(WhatsAppAgent, self.agent_id):
            row.poll_offset = offset
            db.commit()

    def finish(self, db: Session, result: dict) -> None:
        if self.agent_id is None:
            wa.set_state(db, "agent_last_poll", result)
        elif row := db.get(WhatsAppAgent, self.agent_id):  # gone if the user disconnected meanwhile
            row.status, row.last_error, row.last_poll_at = ("connected" if result["ok"] else "error"), result["error"], _now()
            db.commit()


def owner_slot(db: Session) -> Optional[Slot]:
    return Slot(owner_id(db), settings.whatsapp_agent_api_key) if settings.whatsapp_agent_api_key else None


def user_slots(db: Session) -> List[Slot]:
    slots = []
    for row in db.query(WhatsAppAgent).all():
        try:
            slots.append(Slot(row.user_id, agent_keys.decrypt(row.key_encrypted), row.id))
        except agent_keys.KeysUnavailable as exc:
            row.status, row.last_error = "error", str(exc)
    db.commit()
    return slots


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


def handle_message(db: Session, slot: Slot, cfg: wa.WhatsAppConfig, message: dict, name: Optional[str], agent) -> None:
    """Stores an inbound message in `slot`'s account and answers it through `agent` (that slot's client)."""
    started = time.monotonic()
    wa_id, message_id = message.get("from"), message.get("id")
    if not wa_id or not message_id:
        return
    # shortcut: two first messages arriving at the same instant can open two chats; add a unique index if seen.
    conv = chats_of(db, slot.user_id).filter(Conversation.wa_id == wa_id).first()
    first_contact = conv is None
    if first_contact:
        conv = Conversation(user_id=slot.user_id, title=name or "WhatsApp", channel=CHANNEL, wa_id=wa_id, knowledge_base_ids=[])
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
        history = assistant.history(earlier, HISTORY_TURNS)
        last_kind = next((m.kind for m in reversed(earlier) if m.role == "assistant"), None)
        reply = wa.compose_reply(db, cfg, text, history, last_kind)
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


def apply_receipt(db: Session, user_id: Optional[str], receipt: dict) -> None:
    """A delivered/read receipt from WhatsApp for a message this account's agent sent."""
    chat_ids = chats_of(db, user_id).with_entities(Conversation.id)
    msg = (
        db.query(Message).filter(Message.wa_message_id == receipt["id"], Message.conversation_id.in_(chat_ids)).first()
        if receipt.get("id")
        else None
    )
    new = receipt.get("status")
    if msg is not None and new in RANK and RANK[new] > RANK.get(msg.status or "", 0):
        msg.status = new
        db.commit()


# --- Polling ----------------------------------------------------------------------------------------------


def poll_agent(slot: Slot, budget: float, wait: int = 20) -> dict:
    """Long-polls one agent for up to `budget` seconds, answering what arrives.

    The offset is saved after each batch, so a run that stops early loses nothing; a message read twice
    is skipped by its unique WhatsApp id."""
    agent = wa.AgentTransport(slot.key)
    started, received, error = time.monotonic(), 0, None
    try:
        while True:
            left = budget - (time.monotonic() - started)
            if left < 1:
                break
            with SessionLocal() as db:
                cfg = slot.config(db)
                offset, since = slot.position(db)
            poll_started = time.monotonic()
            data = agent.updates(offset, min(wait, int(left)))
            if data is not None:
                for entry in data.get("entry") or []:
                    for change in entry.get("changes") or []:
                        value = change.get("value") or {}
                        names = {c.get("wa_id"): (c.get("profile") or {}).get("name") for c in value.get("contacts") or []}
                        with SessionLocal() as db:
                            for receipt in value.get("statuses") or []:
                                apply_receipt(db, slot.user_id, receipt)
                        for message in value.get("messages") or []:
                            if int(message.get("timestamp") or 0) < since:
                                continue  # sent before the agent was connected here
                            received += 1
                            if not cfg.enabled:
                                continue
                            try:
                                with SessionLocal() as db:
                                    handle_message(db, slot, cfg, message, names.get(message.get("from")), agent)
                            except Exception:  # noqa: BLE001 - one bad message must not stop the others
                                log.exception("agent message failed")
                if data.get("next_offset") is not None:
                    with SessionLocal() as db:
                        slot.save_offset(db, data["next_offset"])
            gap = POLL_GAP - (time.monotonic() - poll_started)
            if budget - (time.monotonic() - started) - max(0.0, gap) < 1:
                break  # no room for another poll: don't sleep just to stop
            time.sleep(max(0.0, gap))
    except wa.AgentBusy as exc:
        error = None if "Another poll" in str(exc) else str(exc)  # a newer run took over: normal
    except wa.WhatsAppError as exc:
        error = str(exc)
        log.warning("agent poll failed: %s", exc)
    result = {"at": datetime.now(timezone.utc).isoformat(), "ok": error is None, "error": error, "received": received}
    with SessionLocal() as db:
        slot.finish(db, result)
    return result


def poll_all(budget: float, wait: int = 20) -> dict:
    """The owner's agent and every user's agent, side by side; each reads only its own messages."""
    with SessionLocal() as db:
        slots = [s for s in [owner_slot(db), *user_slots(db)] if s is not None]
    if not slots:
        return {"ok": True, "agents": 0, "received": 0, "errors": 0}
    # shortcut: one run polls up to MAX_PARALLEL agents at once; past that, later agents wait for a free worker
    # and get less of the budget. Split agents across several scheduled calls if that ever happens.
    with ThreadPoolExecutor(max_workers=min(MAX_PARALLEL, len(slots))) as pool:
        results = list(pool.map(lambda s: poll_agent(s, budget, wait), slots))
    return {
        "ok": all(r["ok"] for r in results),
        "agents": len(slots),
        "received": sum(r["received"] for r in results),
        "errors": sum(1 for r in results if not r["ok"]),
    }


@public.post("/whatsapp/agent/poll")
async def scheduled_poll(x_poll_secret: str = Header(default="")):
    """Called by the Supabase schedule every 30 s. Authenticated by WHATSAPP_POLL_SECRET, not a session."""
    if not settings.whatsapp_poll_secret:
        raise HTTPException(503, "WhatsApp polling is not configured on this server.")
    if not hmac.compare_digest(x_poll_secret.encode(), settings.whatsapp_poll_secret.encode()):
        raise HTTPException(401, "Wrong poll secret.")
    return await run_in_threadpool(poll_all, POLL_BUDGET, 0)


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
    with SessionLocal() as db:
        slot = owner_slot(db)
    return poll_agent(slot, budget=3, wait=0)


def _summary(conv: Conversation) -> dict:
    last = conv.messages[-1] if conv.messages else None
    return {
        "id": conv.id, "wa_id": conv.wa_id, "contact_name": conv.contact_name, "status": conv.status, "channel": conv.channel,
        "updated_at": conv.updated_at, "last_message": last.content[:160] if last else "", "last_role": last.role if last else "",
    }


@router.get("/conversations", response_model=List[WaConversationOut])
def list_conversations(db: Session = Depends(get_db)):
    convs = chats_of(db, owner_id(db)).order_by(Conversation.updated_at.desc()).all()
    return [_summary(c) for c in convs]


def _wa_conversation(db: Session, conversation_id: str) -> Conversation:
    conv = chats_of(db, owner_id(db)).filter(Conversation.id == conversation_id).one_or_none()
    if conv is None:  # missing, not WhatsApp, or a user's private assistant chat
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
        .filter(Conversation.id.in_(chats_of(db, owner_id(db)).with_entities(Conversation.id)))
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
        "all_contacts": chats_of(db, owner_id(db)).count(),
        "needs_human": chats_of(db, owner_id(db)).filter(Conversation.status == "needs_human").count(),
        "kinds": dict(kinds),
        "avg_response_ms": round(sum(timed) / len(timed)) if timed else None,
    }
