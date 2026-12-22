"""User A must never see, change, download or search user B's data, whatever IDs B sends."""

from app.services.generation import NOT_FOUND
from tests.test_api import POLICY, ask, make_kb, upload

API = "/api/v1"
QUESTION = "How many days do customers have to request refunds?"


def alice_setup(alice):
    kb = make_kb(alice, "Alice private")
    doc = upload(alice, kb, "alice-policy.txt").json()
    events, _ = ask(alice, QUESTION, [kb])
    return kb, doc["id"], events["conversation"]["conversation_id"]


def test_another_user_cannot_reach_anything_by_id(new_user):
    alice, bob = new_user("Alice"), new_user("Bob")
    kb, doc, conv = alice_setup(alice)

    # lists and dashboard show nothing of Alice's
    assert bob.get(f"{API}/knowledge-bases").json() == []
    assert bob.get(f"{API}/documents").json() == []
    assert bob.get(f"{API}/documents", params={"knowledge_base_id": kb}).json() == []
    assert bob.get(f"{API}/conversations").json() == []
    stats = bob.get(f"{API}/stats").json()
    assert (stats["knowledge_bases"], stats["documents"], stats["chunks"], stats["conversations"], stats["questions"]) == (0, 0, 0, 0, 0)
    assert stats["recent_documents"] == stats["recent_conversations"] == []

    # every route with Alice's IDs answers like they don't exist
    attempts = [
        ("get", f"{API}/knowledge-bases/{kb}"), ("delete", f"{API}/knowledge-bases/{kb}"),
        ("get", f"{API}/documents/{doc}"), ("get", f"{API}/documents/{doc}/chunks"),
        ("get", f"{API}/documents/{doc}/file"), ("post", f"{API}/documents/{doc}/reindex"),
        ("delete", f"{API}/documents/{doc}"),
        ("get", f"{API}/conversations/{conv}"), ("delete", f"{API}/conversations/{conv}"),
    ]
    for method, url in attempts:
        res = getattr(bob, method)(url)
        assert res.status_code == 404, (method, url, res.status_code)
        assert "policy" not in res.text.lower()
    assert upload(bob, kb, "planted.txt").status_code == 404  # can't add files to Alice's knowledge base
    assert bob.post(f"{API}/chat", json={"question": QUESTION, "knowledge_base_ids": [kb]}).status_code == 404
    assert bob.post(f"{API}/chat", json={"question": QUESTION, "conversation_id": conv}).status_code == 404

    # Alice's data is untouched
    assert alice.get(f"{API}/knowledge-bases/{kb}").json()["document_count"] == 1
    assert alice.get(f"{API}/documents/{doc}").json()["status"] == "indexed"
    assert alice.get(f"{API}/documents/{doc}/file").content == POLICY.encode()
    assert [m["role"] for m in alice.get(f"{API}/conversations/{conv}").json()["messages"]] == ["user", "assistant"]
    assert [d["filename"] for d in alice.get(f"{API}/documents").json()] == ["alice-policy.txt"]


def test_chat_without_a_selection_searches_only_your_own_documents(new_user, llm_calls):
    alice, bob = new_user("Alice"), new_user("Bob")
    alice_setup(alice)
    calls_before = len(llm_calls)

    # Bob has no knowledge bases: nothing to search, and Alice's matching document is never found
    events, answer = ask(bob, QUESTION)
    assert events["sources"]["sources"] == [] and answer == NOT_FOUND
    assert "has not uploaded any documents" in llm_calls[-1][0]["content"]  # told he has none

    # Bob's own documents are searched, Alice's still aren't
    bob_kb = make_kb(bob, "Bob notes")
    upload(bob, bob_kb, "bob-refunds.txt", b"Refunds for customers: request them at the front desk within days.")
    events, _ = ask(bob, QUESTION)
    files = {s["filename"] for s in events["sources"]["sources"]}
    assert files == {"bob-refunds.txt"}
    assert all("alice" not in m["content"] for call in llm_calls[calls_before:] for m in call)

    # Alice, also without a selection, gets her own document
    events, _ = ask(alice, QUESTION)
    assert {s["filename"] for s in events["sources"]["sources"]} == {"alice-policy.txt"}


def test_only_the_owner_reaches_app_wide_pages(new_user, client):
    bob = new_user("Bob")
    for method, url in [
        ("get", f"{API}/settings"), ("put", f"{API}/settings"), ("post", f"{API}/settings/reindex-all"),
        ("get", f"{API}/database/tables"), ("get", f"{API}/database/tables/users"),
        ("get", f"{API}/whatsapp/config"), ("put", f"{API}/whatsapp/config"),
        ("get", f"{API}/whatsapp/conversations"), ("get", f"{API}/whatsapp/analytics"),
        ("post", f"{API}/whatsapp/test"), ("post", f"{API}/whatsapp/agent/check"),
    ]:
        assert getattr(bob, method)(url).status_code == 403, (method, url)
    assert bob.get(f"{API}/auth/me").json()["is_admin"] is False
    assert client.get(f"{API}/auth/me").json()["is_admin"] is True
    assert client.get(f"{API}/settings").status_code == 200


def test_database_page_never_shows_sign_in_secrets(client):
    tables = {t["name"]: t["columns"] for t in client.get(f"{API}/database/tables").json()}
    assert "auth_sessions" not in tables and "login_failures" not in tables
    assert "password_hash" not in tables["users"]
    rows = client.get(f"{API}/database/tables/users").json()["rows"]
    assert rows and all("password_hash" not in r for r in rows)
    assert client.get(f"{API}/database/tables/auth_sessions").status_code == 404


def test_whatsapp_agent_only_searches_the_owners_knowledge_bases(client, new_user):
    alice = new_user("Alice")
    alice_kb, _, _ = alice_setup(alice)
    own = make_kb(client, "Owner policies")
    saved = client.put(f"{API}/whatsapp/config", json={"knowledge_base_ids": [own, alice_kb]}).json()
    assert saved["knowledge_base_ids"] == [own]  # someone else's knowledge base can't be given to the agent
