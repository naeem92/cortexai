"""Every user can connect their own WhatsApp agent; each agent only ever sees its own user's documents and chats."""

import secrets
from collections import defaultdict

import pytest

from app.config import settings
from app.db import SessionLocal
from app.models import Conversation, WhatsAppAgent
from app.services import whatsapp as wa
from tests.test_api import make_kb, upload
from tests.test_whatsapp import batch

API = "/api/v1"
ALICE_DOC = b"Alice travel policy: flights to Lisbon are reimbursed within 14 days of the trip."
BOB_DOC = b"Bob kitchen manual: the espresso machine is descaled every Friday with citric acid."


@pytest.fixture
def meta(client, monkeypatch):
    """A fake Agent Platform with many agents: each key has its own message queue; sends are recorded per key."""
    from app.api import whatsapp as wa_api

    state = {"valid": set(), "queues": defaultdict(list), "sent": [], "secret": secrets.token_hex(16)}
    owner_key = f"owner-{secrets.token_hex(8)}"
    state["valid"].add(owner_key)
    state["owner_key"] = owner_key
    monkeypatch.setattr(settings, "agent_key_secret", "test-agent-key-secret-0123456789")
    monkeypatch.setattr(settings, "whatsapp_agent_api_key", owner_key)
    monkeypatch.setattr(settings, "whatsapp_poll_secret", state["secret"])
    monkeypatch.setattr(wa_api, "POLL_GAP", 0)

    def updates(self, offset, wait):
        if self.api_key not in state["valid"]:
            raise wa.WhatsAppError("WhatsApp returned 400: The agent API key is not valid. (code 100)")
        if offset is None:
            return None  # the zero-wait check made when connecting
        if not state["queues"][self.api_key]:
            raise wa.AgentBusy("Another poll is running.")  # ends this agent's run
        return state["queues"][self.api_key].pop(0)

    def send_text(self, to, body):
        state["sent"].append((self.api_key, to, body))
        return f"wamid.out.{secrets.token_hex(6)}"

    monkeypatch.setattr(wa.AgentTransport, "updates", updates)
    monkeypatch.setattr(wa.AgentTransport, "send_text", send_text)
    monkeypatch.setattr(wa.AgentTransport, "mark_read", lambda self, mid: True)
    with SessionLocal() as db:  # each test starts with no connected agents and a fresh owner agent
        db.query(WhatsAppAgent).delete()
        db.commit()
        wa.set_state(db, "agent_offset", None)
        wa.set_state(db, "agent_since", 0)
    return state


def new_key(meta):
    key = f"agentkey-{secrets.token_hex(12)}"
    meta["valid"].add(key)
    return key


def connect(c, key):
    return c.put(f"{API}/my/whatsapp", json={"api_key": key})


def poll(client, meta):
    return client.post(f"{API}/whatsapp/agent/poll", headers={"X-Poll-Secret": meta["secret"]})


def with_docs(new_user, meta, name, filename, content):
    c = new_user(name)
    upload(c, make_kb(c, f"{name} docs"), filename, content)
    key = new_key(meta)
    assert connect(c, key).status_code == 200
    return c, key


def sent_with(meta, key):
    return [(to, body) for k, to, body in meta["sent"] if k == key]


def test_connect_checks_the_key_encrypts_it_and_never_shows_it(client, new_user, meta):
    alice = new_user("Alice")
    assert alice.get(f"{API}/my/whatsapp").json()["status"] == "disconnected"
    bad = connect(alice, "not-a-real-key-123")
    assert bad.status_code == 422 and "didn't accept" in bad.json()["detail"]
    assert connect(alice, "short").status_code == 422
    assert connect(alice, "has spaces in it 12345").status_code == 422
    assert alice.get(f"{API}/my/whatsapp").json()["status"] == "disconnected"

    key = new_key(meta)
    res = connect(alice, f"  {key}  ")
    assert res.status_code == 200 and res.json()["status"] == "connected" and res.json()["key_hint"] == key[-4:]
    with SessionLocal() as db:
        row = db.query(WhatsAppAgent).one()
        assert key not in row.key_encrypted and key not in row.key_fingerprint
    uid = alice.get(f"{API}/auth/me").json()["id"]
    for text in [alice.get(f"{API}/my/whatsapp").text, client.get(f"{API}/admin/users").text,
                 client.get(f"{API}/admin/users/{uid}").text]:
        assert key not in text
    assert client.get(f"{API}/admin/users/{uid}").json()["whatsapp"] == {
        **{k: v for k, v in alice.get(f"{API}/my/whatsapp").json().items() if k != "key_hint"}
    }
    assert "key_hint" not in client.get(f"{API}/admin/users/{uid}").json()["whatsapp"]


def test_two_users_each_get_answers_from_their_own_documents(client, new_user, meta, llm_calls):
    alice, key_a = with_docs(new_user, meta, "Alice", "alice-travel.txt", ALICE_DOC)
    bob, key_b = with_docs(new_user, meta, "Bob", "bob-kitchen.txt", BOB_DOC)
    meta["queues"][key_a].append(batch("user:111", "When are Lisbon flights reimbursed?", name="Alice"))
    meta["queues"][key_b].append(batch("user:222", "When is the espresso machine descaled?", name="Bob"))
    res = poll(client, meta).json()
    assert res["ok"] and res["agents"] == 3 and res["received"] == 2  # the owner's agent plus two users'

    (to_a, _), (_, answer_a) = sent_with(meta, key_a)
    (to_b, _), (_, answer_b) = sent_with(meta, key_b)
    assert to_a == "user:111" and to_b == "user:222"  # each reply went out through the right agent
    assert "alice-travel.txt" in answer_a and "bob-kitchen" not in answer_a
    assert "bob-kitchen.txt" in answer_b and "alice-travel" not in answer_b
    for call in llm_calls:  # the model never saw the other user's document in the same prompt
        prompt = " ".join(m["content"] for m in call)
        assert not ("Lisbon" in prompt and "espresso" in prompt)

    chats_a = alice.get(f"{API}/my/whatsapp/conversations").json()
    chats_b = bob.get(f"{API}/my/whatsapp/conversations").json()
    assert [c["wa_id"] for c in chats_a] == ["user:111"] and [c["wa_id"] for c in chats_b] == ["user:222"]
    assert bob.get(f"{API}/my/whatsapp/conversations/{chats_a[0]['id']}").status_code == 404
    detail = alice.get(f"{API}/my/whatsapp/conversations/{chats_a[0]['id']}").json()
    assert [m["role"] for m in detail["messages"]] == ["user", "assistant", "assistant"]
    assert detail["messages"][-1]["sources"][0]["filename"] == "alice-travel.txt"

    # the owner's own WhatsApp page doesn't list users' private chats; the owner's account view does
    owner_list = {c["wa_id"] for c in client.get(f"{API}/whatsapp/conversations").json()}
    assert not owner_list & {"user:111", "user:222"}
    assert client.get(f"{API}/whatsapp/conversations/{chats_a[0]['id']}").status_code == 404
    uid = alice.get(f"{API}/auth/me").json()["id"]
    assert [c["id"] for c in client.get(f"{API}/admin/users/{uid}/whatsapp").json()] == [chats_a[0]["id"]]


def test_follow_ups_and_newly_uploaded_documents(client, new_user, meta, llm_calls):
    alice, key = with_docs(new_user, meta, "Alice", "alice-travel.txt", ALICE_DOC)
    meta["queues"][key].append(batch("user:111", "When are Lisbon flights reimbursed?"))
    poll(client, meta)
    # a new knowledge base and document, uploaded after connecting, is searched too
    upload(alice, make_kb(alice, "Alice HR"), "alice-leave.txt", b"Alice leave policy: annual leave is 25 days per year.")
    meta["queues"][key].append(batch("user:111", "How many days of annual leave per year?", next_offset=9))
    poll(client, meta)
    assert "alice-leave.txt" in sent_with(meta, key)[-1][1]
    history = " ".join(m["content"] for m in llm_calls[-1])
    assert "Lisbon" in history  # the earlier question is part of the follow-up's context
    with SessionLocal() as db:
        assert db.query(WhatsAppAgent).one().poll_offset == 9  # each agent keeps its own place


def test_a_key_belongs_to_one_account_only(client, new_user, meta):
    alice, key_a = with_docs(new_user, meta, "Alice", "alice-travel.txt", ALICE_DOC)
    bob = new_user("Bob")
    assert connect(bob, key_a).status_code == 409  # can't take over Alice's agent and read her chats
    assert connect(bob, meta["owner_key"]).status_code == 409  # nor the owner's
    assert connect(client, new_key(meta)).status_code == 409  # the owner's agent is set on the server
    assert connect(alice, key_a).status_code == 200  # reconnecting your own key is fine
    key_a2 = new_key(meta)
    assert connect(alice, key_a2).json()["key_hint"] == key_a2[-4:]  # update to a new key
    with SessionLocal() as db:
        assert db.query(WhatsAppAgent).count() == 1
    assert connect(bob, key_a).status_code == 200  # Alice's old key is free again


def test_disconnect_stops_answering_and_keeps_the_chats(client, new_user, meta):
    alice, key = with_docs(new_user, meta, "Alice", "alice-travel.txt", ALICE_DOC)
    meta["queues"][key].append(batch("user:111", "When are Lisbon flights reimbursed?"))
    poll(client, meta)
    sent_before = len(meta["sent"])
    assert alice.delete(f"{API}/my/whatsapp").status_code == 204
    assert alice.get(f"{API}/my/whatsapp").json()["status"] == "disconnected"
    meta["queues"][key].append(batch("user:111", "Anyone there?", next_offset=9))
    assert poll(client, meta).json()["agents"] == 1  # only the owner's agent is polled now
    assert len(meta["sent"]) == sent_before
    assert len(alice.get(f"{API}/my/whatsapp/conversations").json()) == 1


def test_a_revoked_key_shows_an_error_to_the_user_and_the_owner(client, new_user, meta):
    alice, key = with_docs(new_user, meta, "Alice", "alice-travel.txt", ALICE_DOC)
    meta["valid"].discard(key)  # regenerated in WhatsApp
    res = poll(client, meta).json()
    assert res["errors"] == 1 and not res["ok"]
    mine = alice.get(f"{API}/my/whatsapp").json()
    assert mine["status"] == "error" and "not valid" in mine["error"]
    uid = alice.get(f"{API}/auth/me").json()["id"]
    assert client.get(f"{API}/admin/users/{uid}").json()["whatsapp"]["status"] == "error"
    assert {u["id"]: u["whatsapp"]["status"] for u in client.get(f"{API}/admin/users").json()}[uid] == "error"


def test_the_owners_agent_works_as_before(client, new_user, meta):
    kb = make_kb(client, "Owner policies")
    upload(client, kb)
    assert client.put(f"{API}/whatsapp/config", json={"enabled": True, "knowledge_base_ids": [kb]}).status_code == 200
    with_docs(new_user, meta, "Alice", "alice-travel.txt", ALICE_DOC)
    meta["queues"][meta["owner_key"]].append(batch("user:999", "How many days do customers have to request refunds?"))
    poll(client, meta)
    assert "policy.txt" in sent_with(meta, meta["owner_key"])[-1][1]
    me = client.get(f"{API}/auth/me").json()["id"]
    with SessionLocal() as db:
        assert db.query(Conversation).filter_by(channel="wa_agent", wa_id="user:999").one().user_id == me
    assert "user:999" in [c["wa_id"] for c in client.get(f"{API}/whatsapp/conversations").json()]
    me_row = {u["id"]: u for u in client.get(f"{API}/admin/users").json()}[me]
    assert me_row["whatsapp"]["status"] == "connected"


def test_without_the_encryption_secret_nothing_is_stored(client, new_user, meta, monkeypatch):
    monkeypatch.setattr(settings, "agent_key_secret", "")
    alice = new_user("Alice")
    assert connect(alice, new_key(meta)).status_code == 503
    with SessionLocal() as db:
        assert db.query(WhatsAppAgent).count() == 0


def test_routes_need_a_session_and_users_stay_off_the_owner_agent(client, new_user, meta):
    from fastapi.testclient import TestClient

    from app.main import app

    with TestClient(app) as anon:
        assert anon.get(f"{API}/my/whatsapp").status_code == 401
        assert anon.put(f"{API}/my/whatsapp", json={"api_key": "x" * 20}).status_code == 401
    bob = new_user("Bob")
    for url in [f"{API}/whatsapp/config", f"{API}/whatsapp/conversations", f"{API}/whatsapp/analytics"]:
        assert bob.get(url).status_code == 403
