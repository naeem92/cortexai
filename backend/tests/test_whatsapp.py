import json
import secrets

import pytest
from sqlalchemy import create_engine, inspect, text

from app.db import SessionLocal
from app.main import _add_new_columns
from app.models import Conversation, Message
from app.services import llm
from app.services import whatsapp as wa
from app.services.retrieval import Hit
from tests.test_api import make_kb, upload

API = "/api/v1/whatsapp"
QUESTION = "How many days do customers have to request refunds?"


@pytest.fixture
def platform(client, monkeypatch):
    """A fake WhatsApp Agent Platform: queued update batches, recorded sends and read receipts, offsets seen."""
    from app.api import whatsapp as wa_api
    from app.config import settings

    state = {"batches": [], "sent": [], "offsets": [], "read": []}
    secret = secrets.token_hex(16)
    monkeypatch.setattr(settings, "whatsapp_agent_api_key", secrets.token_hex(8))
    monkeypatch.setattr(settings, "whatsapp_poll_secret", secret)
    monkeypatch.setattr(wa_api, "POLL_GAP", 0)

    def updates(self, offset, wait):
        state["offsets"].append(offset)
        if not state["batches"]:
            raise wa.AgentBusy("Another poll is running.")  # ends the run, like a newer poll taking over
        return state["batches"].pop(0)

    def send_text(self, to, body):
        state["sent"].append((to, body))
        return f"wamid.out.{secrets.token_hex(6)}"

    monkeypatch.setattr(wa.AgentTransport, "updates", updates)
    monkeypatch.setattr(wa.AgentTransport, "send_text", send_text)
    monkeypatch.setattr(wa.AgentTransport, "mark_read", lambda self, mid: state["read"].append(mid) or True)
    with SessionLocal() as db:  # each test starts like a fresh install
        wa.set_state(db, "agent_offset", None)
        wa.set_state(db, "agent_since", 0)
    state["secret"] = secret
    return state


@pytest.fixture
def agent(client, platform):
    """Switched on, searching one knowledge base that holds the refund policy, for a new WhatsApp user."""
    kb = make_kb(client, "Policies")
    upload(client, kb)
    cfg = {"enabled": True, "knowledge_base_ids": [kb], "handover_keywords": "human, agent", "handover_on_not_found": True}
    assert client.put(f"{API}/config", json=cfg).status_code == 200
    return {"kb": kb, "user": f"user:{secrets.randbelow(10**14)}"}


def batch(user, *texts, next_offset=7, timestamp="2000000000", name="Sara", kind="text", statuses=()):
    messages = [{"from": user, "id": f"wamid.{secrets.token_hex(6)}", "timestamp": timestamp, "type": kind,
                 **({"text": {"body": t}} if kind == "text" else {kind: {"id": "media1"}})} for t in texts]
    return {"object": "whatsapp_agent_platform", "entry": [{"id": "1", "changes": [{"field": "messages", "value": {
        "messaging_product": "whatsapp",
        "contacts": [{"wa_id": user, "profile": {"name": name}}],
        "messages": messages,
        "statuses": list(statuses),
    }}]}], "next_offset": next_offset}


def poll(client, secret):
    return client.post(f"{API}/agent/poll", headers={"X-Poll-Secret": secret})


def say(client, platform, user, *texts, **kw):
    """The user sends messages on WhatsApp and the next scheduled poll picks them up."""
    platform["batches"].append(batch(user, *texts, **kw))
    return poll(client, platform["secret"])


def last_sent(platform):
    return platform["sent"][-1][1]


def chat_of(user):
    with SessionLocal() as db:
        conv = db.query(Conversation).filter_by(channel="wa_agent", wa_id=user).one()
        return conv.id, conv.status, [(m.role, m.kind, m.status) for m in conv.messages]


def test_answers_with_sources_and_stays_out_of_web_chat(client, agent, platform, llm_calls):
    user = agent["user"]
    res = say(client, platform, user, QUESTION).json()
    assert res["ok"] and res["received"] == 1
    (to1, welcome), (to2, answer) = platform["sent"]
    assert to1 == to2 == user
    assert welcome.startswith("Hi! 👋 I'm DocsBrain Assistant")  # first contact gets the welcome
    assert "30 days [1]" in answer and "📄 Sources\n[1] `policy.txt`" in answer
    assert len(platform["read"]) == 1  # blue ticks + typing on your phone
    assert "whatsapp" in llm_calls[0][0]["content"].lower()  # the WhatsApp style instruction was added
    _, status, messages = chat_of(user)
    assert status == "ai"
    assert messages == [("user", None, "read"), ("assistant", "welcome", "sent"), ("assistant", "answer", "sent")]
    assert all(c["title"] != "Sara" for c in client.get("/api/v1/conversations").json())


def test_delivered_and_read_receipts_update_message_status(client, agent, platform):
    user = agent["user"]
    say(client, platform, user, QUESTION)
    conv_id = chat_of(user)[0]
    with SessionLocal() as db:
        answer = db.query(Message).filter_by(conversation_id=conv_id, kind="answer").one()
        wamid = answer.wa_message_id
    assert wamid and wamid.startswith("wamid.out.")
    receipt = lambda status: {"id": wamid, "status": status, "recipient_id": user, "timestamp": "2000000001"}
    say(client, platform, user, statuses=[receipt("delivered")], next_offset=8)
    assert chat_of(user)[2][-1][2] == "delivered"
    say(client, platform, user, statuses=[receipt("read")], next_offset=9)
    say(client, platform, user, statuses=[receipt("delivered")], next_offset=10)  # late receipt: never steps back
    detail = client.get(f"{API}/conversations/{conv_id}").json()
    assert detail["messages"][-1]["status"] == "read"


def test_repeated_updates_get_one_reply(client, agent, platform):
    user = agent["user"]
    b = batch(user, QUESTION)
    platform["batches"] = [b, b]  # the same update read twice (offsets are at-least-once)
    poll(client, platform["secret"])
    assert len([s for s in platform["sent"] if "30 days" in s[1]]) == 1


def test_searches_only_the_selected_knowledge_bases(client, agent, platform, llm_calls):
    other = make_kb(client, "Empty")
    client.put(f"{API}/config", json={"knowledge_base_ids": [other]})
    user = agent["user"]
    say(client, platform, user, QUESTION)
    assert last_sent(platform).startswith("Sorry, I couldn't find that")
    assert llm_calls.results[-1][2]["passages"] == "" and "policy.txt" not in llm_calls[-1][0]["content"]
    client.put(f"{API}/config", json={"knowledge_base_ids": []})
    calls = len(llm_calls)
    say(client, platform, user, QUESTION)
    assert last_sent(platform) == wa.NOT_CONFIGURED and len(llm_calls) == calls


def test_handover_keyword_silences_ai_until_handed_back(client, agent, platform):
    user = agent["user"]
    say(client, platform, user, "Can I talk to a human please?")
    assert last_sent(platform) == "Thanks! A member of our team will reply here shortly."
    conv_id, status, _ = chat_of(user)
    assert status == "needs_human"
    count = len(platform["sent"])
    say(client, platform, user, QUESTION)
    assert len(platform["sent"]) == count  # stored, but the AI stays quiet

    detail = client.post(f"{API}/conversations/{conv_id}/reply", json={"text": "Hi Sara, it's Omar from support."}).json()
    assert platform["sent"][-1] == (user, "Hi Sara, it's Omar from support.") and detail["status"] == "human"
    assert (detail["messages"][-1]["kind"], detail["messages"][-1]["status"]) == ("staff", "sent")

    client.post(f"{API}/conversations/{conv_id}/status", json={"status": "ai"})
    say(client, platform, user, QUESTION)
    assert "30 days" in last_sent(platform)


def test_staff_reply_can_take_over_any_time_and_reports_send_errors(client, agent, platform, monkeypatch):
    user = agent["user"]
    say(client, platform, user, QUESTION)
    conv_id = chat_of(user)[0]
    assert client.post(f"{API}/conversations/{conv_id}/reply", json={"text": "Adding a note"}).json()["status"] == "human"

    def refuse(self, to, body):
        raise wa.WhatsAppError("WhatsApp returned 403: The recipient is not the agent's creator. (code 131005)")

    monkeypatch.setattr(wa.AgentTransport, "send_text", refuse)
    res = client.post(f"{API}/conversations/{conv_id}/reply", json={"text": "Still there?"})
    assert res.status_code == 502 and "131005" in res.json()["detail"]
    assert chat_of(user)[2][-1][0:2] == ("assistant", "staff")  # the failed reply was not stored


def test_two_not_found_answers_in_a_row_hand_over(client, agent, platform):
    user = agent["user"]
    say(client, platform, user, "Which football club won yesterday?")
    assert last_sent(platform) == "Sorry, I couldn't find that in our documents. Try rephrasing, or type *human* to talk to our team."
    say(client, platform, user, "Who scored the winning goal?")
    assert last_sent(platform).endswith("A member of our team will reply here shortly.")
    assert chat_of(user)[1] == "needs_human"


def test_media_messages_and_disabled_agent(client, agent, platform):
    user = agent["user"]
    say(client, platform, user, "", kind="image")
    assert last_sent(platform) == wa.UNSUPPORTED
    client.put(f"{API}/config", json={"enabled": False})
    count = len(platform["sent"])
    other = f"user:{secrets.randbelow(10**14)}"
    assert say(client, platform, other, QUESTION).json()["received"] == 1
    assert len(platform["sent"]) == count
    with SessionLocal() as db:
        assert db.query(Conversation).filter_by(wa_id=other).count() == 0


def test_gemini_failure_sends_the_busy_message(client, agent, platform, monkeypatch):
    def down(messages, tools, run_tool, model):
        raise RuntimeError("quota")
        yield  # pragma: no cover

    monkeypatch.setattr(llm, "agent_stream", down)
    user = agent["user"]
    say(client, platform, user, QUESTION)
    assert last_sent(platform) == wa.BUSY and chat_of(user)[2][-1][:2] == ("assistant", "error")


def test_failed_send_is_recorded(client, agent, platform, monkeypatch):
    def refuse(self, to, body):
        raise wa.WhatsAppError("WhatsApp returned 400: invalid token")

    monkeypatch.setattr(wa.AgentTransport, "send_text", refuse)
    user = agent["user"]
    say(client, platform, user, QUESTION)
    assert chat_of(user)[2][-1] == ("assistant", "send_failed", "failed")


def test_config_holds_no_secrets(client, agent):
    data = client.get(f"{API}/config").json()
    assert not {"access_token", "app_secret", "phone_number_id", "verify_token"} & data.keys()
    client.put(f"{API}/config", json={"agent_name": "Helper"})
    assert client.get(f"{API}/config").json()["agent_name"] == "Helper"


def test_test_tab_runs_the_agent_without_sending(client, agent, platform):
    res = client.post(f"{API}/test", json={"message": QUESTION}).json()
    assert res["kind"] == "answer" and "30 days [1]" in res["text"] and res["sources"][0]["filename"] == "policy.txt"
    first = client.post(f"{API}/test", json={"message": "What is the capital of Mars?"}).json()
    second = client.post(f"{API}/test", json={"message": "And of Venus?", "last_kind": first["kind"]}).json()
    assert (first["kind"], second["kind"], second["handover"]) == ("not_found", "handover", True)
    assert platform["sent"] == []


def test_analytics_counts_messages_and_outcomes(client, agent, platform):
    user = agent["user"]
    before = client.get(f"{API}/analytics").json()
    say(client, platform, user, QUESTION)
    say(client, platform, user, "human", next_offset=8)
    after = client.get(f"{API}/analytics", params={"days": 7}).json()
    assert after["inbound"] - before["inbound"] == 2
    assert after["kinds"]["answer"] - before["kinds"].get("answer", 0) == 1
    assert after["kinds"]["handover"] - before["kinds"].get("handover", 0) == 1
    assert len(after["per_day"]) == 7 and after["per_day"][-1]["inbound"] >= 2
    assert after["needs_human"] >= 1 and after["avg_response_ms"] is not None


def test_whatsapp_formatting():
    hits = [Hit(chunk_id="c1", document_id="d1", filename="guide.pdf", page_number=4, content="", score=0.9),
            Hit(chunk_id="c2", document_id="d2", filename="faq.docx", page_number=None, content="", score=0.8)]
    out = wa.to_whatsapp("## Returns\n\n* **Thirty** days [1]\n* Original card", hits)
    assert out == "*Returns*\n\n- *Thirty* days [1]\n- Original card\n\n📄 Sources\n[1] `guide.pdf`, p. 4"
    long = wa.to_whatsapp("x" * 5000 + " [2]", hits)
    assert len(long) <= wa.MAX_TEXT and long.endswith("[2] `faq.docx`")


def test_handover_requests_vs_questions_that_mention_the_word():
    cfg = wa.WhatsAppConfig(handover_keywords="human, agent")
    assert wa.wants_human(cfg, "Talk to an agent please!")
    assert wa.wants_human(cfg, "HUMAN")
    assert not wa.wants_human(cfg, "What does the agent clause say?")
    assert wa.GREETING.match("Hello!") and not wa.GREETING.match("Hello, what is the refund window?")


def test_old_databases_get_the_new_columns(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'old.db'}")
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE conversations (id VARCHAR(32) PRIMARY KEY, title VARCHAR(200))"))
        conn.execute(text("INSERT INTO conversations (id, title) VALUES ('c1', 'old chat')"))
        conn.execute(text("CREATE TABLE messages (id VARCHAR(32) PRIMARY KEY, content TEXT)"))
        conn.execute(text("CREATE TABLE knowledge_bases (id VARCHAR(32) PRIMARY KEY, name VARCHAR(120))"))
        conn.execute(text("INSERT INTO knowledge_bases (id, name) VALUES ('k1', 'old kb')"))
        conn.execute(text("CREATE TABLE users (id VARCHAR(32) PRIMARY KEY, email VARCHAR(255))"))
        conn.execute(text("INSERT INTO users (id, email) VALUES ('u1', 'early@example.com')"))
        conn.execute(text("CREATE TABLE documents (id VARCHAR(32) PRIMARY KEY, filename VARCHAR(255))"))
        conn.execute(text("INSERT INTO documents (id, filename) VALUES ('d1', 'old.pdf')"))
        _add_new_columns(conn)
        _add_new_columns(conn)  # runs on every start: must be a no-op the second time
        cols = {c["name"] for c in inspect(conn).get_columns("conversations")}
        assert {"channel", "wa_id", "contact_name", "status"} <= cols
        assert conn.execute(text("SELECT channel, status FROM conversations")).one() == ("web", "ai")
        assert {"kind", "wa_message_id", "response_ms", "status"} <= {c["name"] for c in inspect(conn).get_columns("messages")}
        # rows from before accounts keep no owner until make_owner gives them to the owner
        assert conn.execute(text("SELECT user_id FROM knowledge_bases")).one() == (None,)
        assert conn.execute(text("SELECT user_id FROM conversations")).one() == (None,)
        assert conn.execute(text("SELECT is_owner FROM users")).one() == (0,)  # nobody becomes owner by migration
        assert conn.execute(text("SELECT table_count, table_rows FROM documents")).one() == (None, None)  # counted when asked


def test_scheduled_poll_needs_the_secret(client, platform, monkeypatch):
    assert poll(client, "wrong").status_code == 401
    from app.config import settings
    monkeypatch.setattr(settings, "whatsapp_poll_secret", "")
    assert poll(client, "").status_code == 503
    assert platform["offsets"] == []


def test_poll_keeps_its_place(client, agent, platform):
    say(client, platform, agent["user"], QUESTION, next_offset=12)
    assert platform["offsets"][0] == 0  # first run reads from the start…
    poll(client, platform["secret"])
    assert platform["offsets"][-1] == 12  # …then continues where it left off


def test_skips_messages_from_before_it_was_connected(client, agent, platform):
    with SessionLocal() as db:
        wa.set_state(db, "agent_since", 2_000_000_000)
    assert say(client, platform, agent["user"], "Okay", timestamp="1999999999").json()["received"] == 0
    assert platform["sent"] == []


def test_check_now_reports_a_bad_key_without_leaking_it(client, agent, platform, monkeypatch):
    def bad_key(self, offset, wait):
        raise wa.WhatsAppError("WhatsApp returned 400: The agent API key is not valid.")

    monkeypatch.setattr(wa.AgentTransport, "updates", bad_key)
    res = client.post(f"{API}/agent/check").json()
    assert res["ok"] is False and "not valid" in res["error"]
    cfg = client.get(f"{API}/config").json()
    assert cfg["agent_key_set"] and cfg["agent_last_poll"]["ok"] is False
    from app.config import settings
    assert settings.whatsapp_agent_api_key not in json.dumps(cfg)


def test_agent_client_follows_the_manual(monkeypatch):
    """Paths, auth header and bodies as in Meta's Agent Platform manual."""
    calls = []

    class Res:
        def __init__(self, status, body=None):
            self.status_code, self._body, self.text = status, body, ""
            self.is_error = status >= 400

        def json(self):
            return self._body

    def request(method, url, headers=None, timeout=None, **kwargs):
        calls.append((method, url, headers["Authorization"], kwargs))
        if url.endswith("/updates"):
            return Res(204)
        return Res(200, {"messages": [{"id": "wamid.sent"}]} if url.endswith("/messages") else {"success": True})

    monkeypatch.setattr(wa._http, "request", request)
    agent = wa.AgentTransport("k3y")
    assert agent.updates(5, 99) is None  # 204: nothing new
    assert agent.send_text("user:42", "x" * 5000) == "wamid.sent"  # kept to match receipts
    agent.mark_read("wamid.1")
    (m1, u1, a1, k1), (m2, u2, _, k2), (m3, u3, _, k3) = calls
    assert (m1, u1, a1) == ("GET", "https://api.whatsapp.com/agent/v1/updates", "Bearer k3y")
    assert k1["params"] == {"limit": 50, "timeout": 25, "offset": 5}
    assert (m2, u2) == ("POST", "https://api.whatsapp.com/agent/v1/messages")
    assert k2["json"]["to"] == "user:42" and len(k2["json"]["text"]["body"]) == 4096
    assert (m3, u3) == ("POST", "https://api.whatsapp.com/agent/v1/statuses")
    assert k3["json"] == {"messaging_product": "whatsapp", "status": "read", "message_id": "wamid.1",
                          "typing_indicator": {"type": "text"}}


def test_scheduled_poll_is_one_quick_fetch(client, platform, monkeypatch):
    """Each scheduled call fetches once without long-polling, so the serverless function isn't held open."""
    import time

    from app.api import whatsapp as wa_api

    monkeypatch.setattr(wa_api, "POLL_GAP", 4)  # the real gap: must not be slept out when no poll follows
    waits = []
    monkeypatch.setattr(wa.AgentTransport, "updates", lambda self, offset, wait: waits.append(wait) or {"entry": []})
    started = time.monotonic()
    assert poll(client, platform["secret"]).status_code == 200
    assert waits == [0]
    assert time.monotonic() - started < 2
