"""The owner can read any user's account, read-only; nobody else can."""

from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.main import app
from app.models import Conversation, Message
from tests.test_api import POLICY
from tests.test_isolation import alice_setup

API = "/api/v1"


def _id(c):
    return c.get(f"{API}/auth/me").json()["id"]


def test_owner_sees_every_account_and_its_data(client, new_user):
    alice = new_user("Alice")
    kb, doc, conv = alice_setup(alice)
    uid = _id(alice)

    users = {u["id"]: u for u in client.get(f"{API}/admin/users").json()}
    assert users[uid]["documents"] == 1 and users[uid]["conversations"] == 1
    assert users[uid]["last_login_at"] and "password_hash" not in users[uid]

    detail = client.get(f"{API}/admin/users/{uid}").json()
    assert detail["name"] == "Alice" and not detail["is_admin"]
    assert detail["stats"] == alice.get(f"{API}/stats").json()  # exactly what Alice's own dashboard shows
    act = detail["activity"]
    assert (act["signed_in_devices"], act["web_chats"], act["whatsapp_chats"], act["messages"]) == (1, 1, 0, 2)
    assert act["last_message_at"] and act["last_upload_at"]

    base = f"{API}/admin/users/{uid}"
    assert client.get(f"{base}/knowledge-bases").json() == alice.get(f"{API}/knowledge-bases").json()
    assert client.get(f"{base}/documents").json() == alice.get(f"{API}/documents").json()
    assert client.get(f"{base}/documents/{doc}").json()["status"] == "indexed"
    assert client.get(f"{base}/documents/{doc}/chunks").json() == alice.get(f"{API}/documents/{doc}/chunks").json()
    assert client.get(f"{base}/documents/{doc}/file").content == POLICY.encode()
    assert client.get(f"{base}/conversations").json() == alice.get(f"{API}/conversations").json()
    assert client.get(f"{base}/conversations/{conv}").json() == alice.get(f"{API}/conversations/{conv}").json()
    assert client.get(f"{base}/whatsapp").json() == []


def test_owner_view_stays_inside_the_chosen_account(client, new_user):
    alice, bob = new_user("Alice"), new_user("Bob")
    kb, doc, conv = alice_setup(alice)
    bob_base = f"{API}/admin/users/{_id(bob)}"
    # Alice's items asked for under Bob's account, or an unknown account: not found
    for url in [f"{bob_base}/documents/{doc}", f"{bob_base}/documents/{doc}/file", f"{bob_base}/conversations/{conv}",
                f"{bob_base}/whatsapp/{conv}", f"{API}/admin/users/nobody", f"{API}/admin/users/nobody/documents"]:
        assert client.get(url).status_code == 404, url
    # a web chat isn't served as a WhatsApp chat, and the other way round
    assert client.get(f"{API}/admin/users/{_id(alice)}/whatsapp/{conv}").status_code == 404


def test_owner_sees_their_whatsapp_chats(client):
    me = _id(client)
    with SessionLocal() as db:
        conv = Conversation(title="WhatsApp", knowledge_base_ids=[], channel="wa_agent", wa_id="15550001", contact_name="Me", user_id=me)
        db.add(conv)
        db.flush()
        db.add(Message(conversation_id=conv.id, role="user", content="hello agent"))
        db.commit()
        cid = conv.id
    chats = client.get(f"{API}/admin/users/{me}/whatsapp").json()
    assert [c["id"] for c in chats] == [cid] and chats[0]["last_message"] == "hello agent"
    assert client.get(f"{API}/admin/users/{me}/whatsapp/{cid}").json()["messages"][0]["content"] == "hello agent"
    assert client.get(f"{API}/admin/users/{me}/conversations/{cid}").status_code == 404


def test_only_the_owner_gets_in_and_nothing_can_be_changed(client, new_user):
    alice, bob = new_user("Alice"), new_user("Bob")
    kb, doc, conv = alice_setup(alice)
    uid = _id(alice)
    urls = [f"{API}/admin/users", f"{API}/admin/users/{uid}", f"{API}/admin/users/{uid}/documents",
            f"{API}/admin/users/{uid}/documents/{doc}/file", f"{API}/admin/users/{uid}/conversations/{conv}",
            f"{API}/admin/users/{_id(bob)}"]
    for url in urls:
        assert bob.get(url).status_code == 403, url  # a regular user, even for their own account
        assert alice.get(url).status_code == 403, url
    with TestClient(app) as anon:
        assert all(anon.get(url).status_code == 401 for url in urls)
    for method in ("post", "put", "patch", "delete"):
        for url in [f"{API}/admin/users/{uid}", f"{API}/admin/users/{uid}/documents/{doc}", f"{API}/admin/users/{uid}/conversations/{conv}"]:
            assert getattr(client, method)(url).status_code == 405, (method, url)
    assert alice.get(f"{API}/documents/{doc}").json()["status"] == "indexed"  # untouched
