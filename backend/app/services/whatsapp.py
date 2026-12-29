"""WhatsApp agent: its settings, the Agent Platform client, and the reply logic the poller and the Test tab share."""

import json
import logging
import re
from dataclasses import asdict, dataclass, field, fields
from typing import List, Optional

import httpx
from sqlalchemy.orm import Session

from app.models import Setting
from app.runtime import get_runtime
from app.services import assistant
from app.services.generation import NOT_FOUND
from app.services.retrieval import Hit

log = logging.getLogger("cortexai.whatsapp")

AGENT_API = "https://api.whatsapp.com/agent/v1"  # Agent Platform: only the agent's creator, fetched by long-poll
MAX_TEXT = 4096  # WhatsApp's limit for a text message
BUSY = "Sorry, I'm getting a lot of questions right now. Please try again in a minute."
UNSUPPORTED = "I can only read text messages for now. Please type your question."
NOT_CONFIGURED = "This assistant isn't set up yet. Please try again later."
WHATSAPP_STYLE = """

You are replying in a WhatsApp chat. Keep answers short (under 120 words) and easy to read on a phone:
plain sentences, simple "- " lists, *single asterisks* for bold, no tables, no headings. Keep the [n] citations."""


@dataclass
class WhatsAppConfig:
    enabled: bool = False
    agent_name: str = "DocsBrain Assistant"
    welcome_message: str = "Hi! 👋 I'm {name}. Ask me anything about our documents and I'll answer with sources."
    knowledge_base_ids: List[str] = field(default_factory=list)  # empty = the agent can't answer
    handover_keywords: str = "human, agent, person, representative"
    handover_message: str = "Thanks! A member of our team will reply here shortly."
    handover_on_not_found: bool = True  # hand over after two "not found" answers in a row


def _key(name: str) -> str:
    return f"whatsapp:{name}"


def get_config(db: Session) -> WhatsAppConfig:
    cfg = WhatsAppConfig()
    for f in fields(cfg):
        row = db.get(Setting, _key(f.name))
        if row is not None:
            setattr(cfg, f.name, json.loads(row.value))
    return cfg


def save_config(db: Session, values: dict) -> WhatsAppConfig:
    names = {f.name for f in fields(WhatsAppConfig)}
    for key, value in values.items():
        if key not in names:
            continue
        row = db.get(Setting, _key(key)) or Setting(key=_key(key))
        row.value = json.dumps(value)
        db.add(row)
    db.commit()
    return get_config(db)


def public_config(cfg: WhatsAppConfig) -> dict:
    return asdict(cfg)  # the agent's API key lives in the environment, never in these settings


_http = httpx.Client(timeout=httpx.Timeout(20, connect=10))


class WhatsAppError(Exception):
    pass


def get_state(db: Session, name: str, default=None):
    """Runtime state (poll offset, last poll result), kept beside the settings but never editable."""
    row = db.get(Setting, _key(f"state:{name}"))
    return json.loads(row.value) if row is not None else default


def set_state(db: Session, name: str, value) -> None:
    row = db.get(Setting, _key(f"state:{name}")) or Setting(key=_key(f"state:{name}"))
    row.value = json.dumps(value)
    db.add(row)
    db.commit()


class AgentBusy(WhatsAppError):
    """Another poll replaced ours (409) or we polled too often (429): stop and let the next run continue."""


class AgentTransport:
    """WhatsApp Agent Platform, per Meta's developer manual (v1, 25 Aug 2026). The key identifies the agent."""

    def __init__(self, api_key: str):
        self.api_key = api_key

    def _call(self, method: str, path: str, timeout: float = 30, **kwargs) -> httpx.Response:
        if not self.api_key:
            raise WhatsAppError("WHATSAPP_AGENT_API_KEY is not set on the server.")
        try:
            res = _http.request(method, f"{AGENT_API}/{path}", headers={"Authorization": f"Bearer {self.api_key}"},
                                timeout=httpx.Timeout(timeout, connect=10), **kwargs)
        except httpx.HTTPError as exc:
            raise WhatsAppError(f"Couldn't reach WhatsApp ({type(exc).__name__}).") from exc
        if res.status_code in (409, 429):
            raise AgentBusy("Another poll is running." if res.status_code == 409 else "Polled too often; backing off.")
        if res.is_error:
            try:
                err = res.json()["error"]
                detail = f"{err.get('message')} (code {err.get('code')})"
            except (ValueError, KeyError, TypeError):
                detail = res.text[:200]
            if res.status_code == 400 and "(code 100)" in detail and path == "updates":
                detail = "The agent API key is not valid. Regenerate it in WhatsApp and update WHATSAPP_AGENT_API_KEY."
            raise WhatsAppError(f"WhatsApp returned {res.status_code}: {detail}")
        return res

    def updates(self, offset: Optional[int], wait: int) -> Optional[dict]:
        """One long-poll. None when nothing arrived in `wait` seconds (HTTP 204)."""
        params = {"limit": 50, "timeout": max(0, min(25, wait))}
        if offset is not None:
            params["offset"] = offset
        res = self._call("GET", "updates", timeout=params["timeout"] + 20, params=params)
        return None if res.status_code == 204 else res.json()

    def send_text(self, to: str, body: str) -> Optional[str]:
        """Sends a text and returns its WhatsApp message id, which later delivered/read receipts refer to."""
        # Generous read timeout: a timed-out send leaves it unknown whether it went out (manual, "Retrying a send").
        res = self._call("POST", "messages", timeout=60, json={
            "messaging_product": "whatsapp", "to": to, "type": "text", "text": {"body": body[:MAX_TEXT]},
        })
        try:
            return res.json()["messages"][0]["id"]
        except (ValueError, KeyError, IndexError, TypeError):
            return None

    def mark_read(self, message_id: str) -> bool:
        """Blue ticks plus a typing indicator while the answer is written. Best effort: never blocks a reply."""
        try:
            self._call("POST", "statuses", json={
                "messaging_product": "whatsapp", "status": "read", "message_id": message_id,
                "typing_indicator": {"type": "text"},
            })
            return True
        except WhatsAppError as exc:
            log.info("agent mark as read failed: %s", exc)
            return False


# --- Replies ----------------------------------------------------------------------------------------------

GREETING = re.compile(
    r"^\s*(hi+|hello+|hey+|hiya|salaam?|assalam[ou]?\s*[ou]?\s*alaikum|good\s+(morning|afternoon|evening)|start|menu)\W*$",
    re.IGNORECASE,
)
# Words around a handover keyword that don't change its meaning: "talk to a human please" -> "human".
_FILLER = re.compile(r"\b(please|pls|i|want|need|would|like|can|to|talk|speak|chat|connect|me|with|a|an|the|real)\b")


@dataclass
class Reply:
    kind: str  # welcome | answer | not_found | handover | not_configured | unsupported | error
    text: str
    hits: List[Hit] = field(default_factory=list)
    handover: bool = False


def welcome(cfg: WhatsAppConfig) -> str:
    return cfg.welcome_message.replace("{name}", cfg.agent_name)


def keywords(cfg: WhatsAppConfig) -> List[str]:
    return [k.strip().lower() for k in cfg.handover_keywords.split(",") if k.strip()]


def wants_human(cfg: WhatsAppConfig, text: str) -> bool:
    """Only short requests like "human" or "talk to an agent", so a question that mentions an agent still gets an answer."""
    words = " ".join(_FILLER.sub(" ", re.sub(r"[^\w\s]", " ", text.lower())).split())
    return words in keywords(cfg)


def not_found_text(cfg: WhatsAppConfig) -> str:
    hint = f" Try rephrasing, or type *{keywords(cfg)[0]}* to talk to our team." if keywords(cfg) else " Try rephrasing your question."
    return "Sorry, I couldn't find that in our documents." + hint


def to_whatsapp(markdown: str, hits: List[Hit]) -> str:
    """Gemini writes Markdown; WhatsApp has its own lighter formatting. Cited sources become a footer."""
    text = re.sub(r"(?m)^(\s*)\* ", r"\1- ", markdown)  # "* item" lists
    text = re.sub(r"\*\*(.+?)\*\*", r"*\1*", text)
    text = re.sub(r"__(.+?)__", r"_\1_", text)
    text = re.sub(r"(?m)^#{1,6}\s+(.+)$", r"*\1*", text).strip()
    cited = sorted({int(n) for n in re.findall(r"\[(\d+)\]", text) if 1 <= int(n) <= len(hits)})
    footer = "\n".join(
        # `code` so WhatsApp doesn't read the _underscores_ in file names as italics
        f"[{n}] `{hits[n - 1].filename.replace('`', '')}`" + (f", p. {hits[n - 1].page_number}" if hits[n - 1].page_number else "")
        for n in cited
    )
    footer = f"\n\n📄 Sources\n{footer}" if footer else ""
    room = MAX_TEXT - len(footer)
    if len(text) > room:
        text = text[: room - 1].rstrip() + "…"
    return text + footer


def compose_reply(db: Session, cfg: WhatsAppConfig, text: str, history: List[dict], last_kind: Optional[str]) -> Reply:
    """What the agent answers to `text`. `last_kind` is the kind of its previous reply in this chat."""
    if GREETING.match(text):
        return Reply("welcome", welcome(cfg))
    if wants_human(cfg, text):
        return Reply("handover", cfg.handover_message, handover=True)
    if not cfg.knowledge_base_ids:
        return Reply("not_configured", NOT_CONFIGURED)
    hits: List[Hit] = []
    try:
        rt = get_runtime(db)
        parts = []
        for kind, value in assistant.answer(db, text, cfg.knowledge_base_ids, history, rt, "the knowledge bases connected to this WhatsApp agent", WHATSAPP_STYLE):
            if kind == "sources":
                hits = value
            else:
                parts.append(value)
        answer = "".join(parts).strip()
    except Exception as exc:  # noqa: BLE001 - the contact gets a polite retry message instead
        log.warning("whatsapp reply failed: %s", type(exc).__name__)
        return Reply("error", BUSY, hits)
    if NOT_FOUND in answer or not answer:
        if cfg.handover_on_not_found and last_kind == "not_found":
            return Reply("handover", f"Sorry, I couldn't find that in our documents. {cfg.handover_message}", hits, True)
        return Reply("not_found", not_found_text(cfg), hits)
    return Reply("answer", to_whatsapp(answer, hits), hits)
