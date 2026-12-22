from datetime import timedelta

from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.main import app
from app.models import AuthSession, Conversation, KnowledgeBase, User, _now
from tests.conftest import TEST_PASSWORD

AUTH = "/api/v1/auth"


def register(c, email, password=TEST_PASSWORD, name="Sam"):
    return c.post(f"{AUTH}/register", json={"name": name, "email": email, "password": password})


def login(c, email, password=TEST_PASSWORD):
    return c.post(f"{AUTH}/login", json={"email": email, "password": password})


def bearer(token):
    return {"Authorization": f"Bearer {token}"}


def test_register_login_me_logout(llm_calls):
    with TestClient(app) as c:
        res = register(c, "Sam.Smith@Example.com ")
        assert res.status_code == 201
        assert res.json()["user"] == {**res.json()["user"], "name": "Sam", "email": "sam.smith@example.com", "is_admin": False}
        first = res.json()["token"]
        assert c.get(f"{AUTH}/me", headers=bearer(first)).json()["email"] == "sam.smith@example.com"

        second = login(c, "SAM.smith@example.com").json()["token"]  # email is case-insensitive
        assert c.post(f"{AUTH}/logout", headers=bearer(first)).status_code == 204
        assert c.get(f"{AUTH}/me", headers=bearer(first)).status_code == 401  # that session is over
        assert c.get(f"{AUTH}/me", headers=bearer(second)).status_code == 200  # other browsers stay signed in

    with SessionLocal() as db:  # stored as a slow salted hash, never the password itself
        stored = db.query(User).filter_by(email="sam.smith@example.com").one().password_hash
        assert stored.startswith("pbkdf2_sha256$600000$") and TEST_PASSWORD not in stored


def test_registration_rules(llm_calls):
    with TestClient(app) as c:
        for password in ("short1", "lettersonly", "12345678901"):
            assert register(c, "rules@example.com", password).status_code == 422
        assert register(c, "not-an-email").status_code == 422
        assert c.post(f"{AUTH}/register", json={"name": "  ", "email": "n@example.com", "password": TEST_PASSWORD}).status_code == 422
        assert register(c, "rules@example.com").status_code == 201
        dup = register(c, "RULES@example.com")
        assert dup.status_code == 409 and "already exists" in dup.json()["detail"]


def test_wrong_password_and_unknown_email_look_the_same_and_guessing_is_limited(llm_calls):
    with TestClient(app) as c:
        register(c, "guess@example.com")
        wrong, unknown = login(c, "guess@example.com", "wrong-pass-1"), login(c, "nobody@example.com", "wrong-pass-1")
        assert wrong.status_code == unknown.status_code == 401
        assert wrong.json() == unknown.json() == {"detail": "Wrong email or password."}
        for _ in range(9):
            login(c, "guess@example.com", "wrong-pass-1")
        assert login(c, "guess@example.com").status_code == 429  # even the right password waits now
        assert login(c, "nobody@example.com").status_code == 401  # other emails aren't affected


def test_private_routes_need_a_valid_unexpired_session(llm_calls):
    with TestClient(app) as c:
        token = register(c, "expiry@example.com").json()["token"]
        routes = ["/api/v1/knowledge-bases", "/api/v1/documents", "/api/v1/conversations", "/api/v1/stats",
                  "/api/v1/health", f"{AUTH}/me"]
        for route in routes:
            assert c.get(route).status_code == 401, route
            assert c.get(route, headers=bearer("made-up")).status_code == 401, route
            assert c.get(route, headers=bearer(token)).status_code == 200, route
        assert c.post("/api/v1/chat", json={"question": "hi"}).status_code == 401
        with SessionLocal() as db:
            db.query(AuthSession).update({"expires_at": _now() - timedelta(minutes=1)})
            db.commit()
        assert c.get("/api/v1/knowledge-bases", headers=bearer(token)).status_code == 401


def test_only_make_owner_creates_the_owner_and_gives_it_the_old_data(llm_calls):
    from app.auth import make_owner

    with SessionLocal() as db:  # rows made before accounts existed
        db.add(KnowledgeBase(id="legacykb", name="Company files"))
        db.add(Conversation(id="legacyconv", title="Old chat"))
        db.commit()
    with TestClient(app) as c:
        # signing up, even with the owner's email, gives no admin rights and none of the old data
        squatter = register(c, "  Boss@Example.COM ").json()
        assert squatter["user"]["is_admin"] is False
        tok = squatter["token"]
        assert c.get("/api/v1/knowledge-bases", headers=bearer(tok)).json() == []
        assert c.get("/api/v1/knowledge-bases/legacykb", headers=bearer(tok)).status_code == 404
        assert c.get("/api/v1/conversations/legacyconv", headers=bearer(tok)).status_code == 404
        assert c.get("/api/v1/database/tables", headers=bearer(tok)).status_code == 403

        # the real owner registers, then someone with database access runs make_owner
        real = register(c, "real-owner@example.com").json()["token"]
        with SessionLocal() as db:
            claimed = make_owner(db, "real-owner@example.com")
            assert claimed["knowledge_bases"] >= 1 and claimed["conversations"] >= 1
            try:
                make_owner(db, "nobody-here@example.com")
                assert False, "unknown email must fail"
            except LookupError:
                pass
        assert c.get(f"{AUTH}/me", headers=bearer(real)).json()["is_admin"] is True
        assert "legacykb" in [kb["id"] for kb in c.get("/api/v1/knowledge-bases", headers=bearer(real)).json()]
        assert c.get("/api/v1/conversations/legacyconv", headers=bearer(real)).status_code == 200
        assert c.get("/api/v1/knowledge-bases/legacykb", headers=bearer(tok)).status_code == 404  # still not the squatter's

        # there is only ever one owner
        with SessionLocal() as db:
            make_owner(db, "owner@example.com") if db.query(User).filter_by(email="owner@example.com").count() else None
            assert db.query(User).filter(User.is_owner.is_(True)).count() <= 1


def test_parallel_guesses_cannot_get_past_the_limit(llm_calls):
    from concurrent.futures import ThreadPoolExecutor

    with TestClient(app) as c:
        register(c, "burst@example.com")
        with ThreadPoolExecutor(max_workers=30) as pool:
            codes = list(pool.map(lambda i: login(c, "burst@example.com", f"wrong-pass-{i}").status_code, range(30)))
        assert codes.count(401) <= 10 and codes.count(429) >= 20, codes
