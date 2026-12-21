import math
import os
import re
import tempfile
import zlib
from pathlib import Path

# Point all storage at a throwaway folder before the app (and its settings) is imported.
_tmp = Path(tempfile.mkdtemp(prefix="cortexai-test-"))
os.environ.update(
    DATA_DIR=str(_tmp),
    DATABASE_URL=f"sqlite:///{_tmp / 'test.db'}",
    UPLOAD_DIR=str(_tmp / "uploads"),
    CHROMA_DIR=str(_tmp / "chroma"),
    LLM_PROVIDER="ollama",  # tests never use a real key from backend/.env
    GEMINI_API_KEY="",
)

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402
from app.services import llm  # noqa: E402

DIM = 128


def fake_embed(text: str):
    """Bag-of-words hashing: texts sharing content words are close, unrelated texts are ~orthogonal."""
    v = [0.0] * DIM
    for word in re.findall(r"[a-z]{4,}", text.lower()):
        v[zlib.crc32(word.rstrip("s").encode()) % DIM] += 1.0
    v[0] += 0.01  # never a zero vector
    norm = math.sqrt(sum(x * x for x in v))
    return [x / norm for x in v]


@pytest.fixture
def llm_calls(monkeypatch):
    calls = []

    def chat_stream(messages, model):
        calls.append(messages)
        yield "The refund window is 30 days "
        yield "[1]."

    monkeypatch.setattr(llm, "embed_documents", lambda texts, model: [fake_embed(t) for t in texts])
    monkeypatch.setattr(llm, "embed_query", lambda text, model: fake_embed(text))
    monkeypatch.setattr(llm, "chat_stream", chat_stream)
    monkeypatch.setattr(llm, "list_models", lambda: ["qwen2.5:3b", "nomic-embed-text:latest"])
    return calls


@pytest.fixture
def client(llm_calls):
    with TestClient(app) as c:
        yield c
