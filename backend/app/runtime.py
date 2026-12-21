"""Settings the user can change from the Settings page; stored in SQLite, defaulting to config."""

from dataclasses import asdict, dataclass

from sqlalchemy.orm import Session

from app.config import settings
from app.models import Setting


_GEMINI = settings.llm_provider == "gemini"


@dataclass
class Runtime:
    chat_model: str = settings.gemini_chat_model if _GEMINI else settings.ollama_chat_model
    embed_model: str = settings.gemini_embed_model if _GEMINI else settings.ollama_embed_model
    top_k: int = settings.top_k
    max_distance: float = settings.max_distance


def _key(name: str) -> str:
    # Saved per provider, so switching providers never sends an Ollama model name to Gemini (or back).
    return f"{settings.llm_provider}:{name}"


def get_runtime(db: Session) -> Runtime:
    rt = Runtime()
    for name, default in asdict(rt).items():
        row = db.get(Setting, _key(name))
        if row is not None:
            setattr(rt, name, type(default)(row.value))
    return rt


def save_runtime(db: Session, values: dict) -> Runtime:
    for key, value in values.items():
        if key not in asdict(Runtime()):
            continue
        row = db.get(Setting, _key(key)) or Setting(key=_key(key))
        row.value = str(value)
        db.add(row)
    db.commit()
    return get_runtime(db)
