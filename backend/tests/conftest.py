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
    CHROMA_DIR=str(_tmp / "chroma"),
    LLM_PROVIDER="ollama",  # tests never use a real key from backend/.env
    GEMINI_API_KEY="",
    VERCEL="0",
)

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402
from app.services import llm  # noqa: E402
from app.services.generation import NOT_FOUND  # noqa: E402

DIM = 128


def fake_embed(text: str):
    """Bag-of-words hashing: texts sharing content words are close, unrelated texts are ~orthogonal."""
    v = [0.0] * DIM
    for word in re.findall(r"[a-z]{4,}", text.lower()):
        v[zlib.crc32(word.rstrip("s").encode()) % DIM] += 1.0
    v[0] += 0.01  # never a zero vector
    norm = math.sqrt(sum(x * x for x in v))
    return [x / norm for x in v]


class LLMCalls(list):
    """Each item: the messages one answer started with. `script` sets the tool calls the fake model makes
    next (default: one search with the question); `results` gets every (tool, args, result)."""

    def __init__(self):
        super().__init__()
        self.script = None
        self.results = []


@pytest.fixture
def llm_calls(monkeypatch):
    calls = LLMCalls()

    def chat_stream(messages, model):
        calls.append(messages)
        yield "The refund window is 30 days "
        yield "[1]."

    def agent_stream(messages, tools, run_tool, model):
        """Behaves like a model that looks things up, then answers from what it found."""
        calls.append(messages)
        script = calls.script if calls.script is not None else [("search_documents", {"query": messages[-1]["content"]})]
        calls.script = None
        found = False
        for name, args in script:
            result = run_tool(name, args)
            calls.results.append((name, args, result))
            found = found or bool(result.get("passages"))
            yield llm.TOOL_ROUND
        if found or not script:
            yield "The refund window is 30 days "
            yield "[1]."
        else:
            yield NOT_FOUND

    monkeypatch.setattr(llm, "embed_documents", lambda texts, model: [fake_embed(t) for t in texts])
    monkeypatch.setattr(llm, "embed_query", lambda text, model: fake_embed(text))
    monkeypatch.setattr(llm, "chat_stream", chat_stream)
    monkeypatch.setattr(llm, "agent_stream", agent_stream)
    monkeypatch.setattr(llm, "list_models", lambda: ["qwen2.5:3b", "nomic-embed-text:latest"])
    return calls


TEST_PASSWORD = "correct-horse-7"  # meets the rules; test-only


def sign_in(c: TestClient, email: str, name: str = "Tester") -> dict:
    """Registers (or, if the email exists from an earlier test, signs in) and makes `c` send the session."""
    res = c.post("/api/v1/auth/register", json={"name": name, "email": email, "password": TEST_PASSWORD})
    if res.status_code == 409:
        res = c.post("/api/v1/auth/login", json={"email": email, "password": TEST_PASSWORD})
    assert res.status_code in (200, 201), res.text
    c.headers["Authorization"] = f"Bearer {res.json()['token']}"
    return res.json()["user"]


@pytest.fixture
def client(llm_calls):
    """Signed in as the workspace owner, so admin pages work too."""
    from app.auth import make_owner
    from app.db import SessionLocal

    with TestClient(app) as c:
        sign_in(c, "owner@example.com", "Owner")
        with SessionLocal() as db:
            make_owner(db, "owner@example.com")
        yield c


@pytest.fixture
def new_user(llm_calls):
    """Makes clients signed in as fresh, separate (non-owner) accounts."""
    clients = []

    def make(name: str = "User") -> TestClient:
        c = TestClient(app)
        c.__enter__()
        clients.append(c)
        sign_in(c, f"{name.lower()}-{os.urandom(4).hex()}@example.com", name)
        return c

    yield make
    for c in clients:
        c.__exit__(None, None, None)
