import re
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.db import SessionLocal
from app.main import app
from app.models import PasswordReset, _now
from app.services import mailer
from tests.conftest import TEST_PASSWORD
from tests.test_auth import AUTH, bearer, login, register

NEW_PASSWORD = TEST_PASSWORD + "-reset"  # derived, so no password literal sits in the code


@pytest.fixture
def mailbox(llm_calls, monkeypatch):
    sent = []
    monkeypatch.setattr(settings, "smtp_user", "docsbrain@example.com")
    monkeypatch.setattr(settings, "smtp_password", "x" * 16)
    monkeypatch.setattr(mailer, "send_email", lambda to, subject, text, html: sent.append((to, subject, text, html)))
    return sent


def token_in(mail) -> str:
    link = re.search(r"http://localhost:3001/reset-password\?token=(\S+)", mail[2])
    assert link, mail[2]
    return link.group(1)


def test_reset_link_sets_a_new_password_once_and_signs_out_everywhere(mailbox):
    with TestClient(app) as c:
        session = register(c, "reset.me@example.com").json()["token"]
        assert c.post(f"{AUTH}/forgot-password", json={"email": " Reset.Me@example.com"}).json() == {"ok": True}
        assert len(mailbox) == 1 and mailbox[0][0] == "reset.me@example.com" and "DocsBrain" in mailbox[0][1]
        token = token_in(mailbox[0])
        assert token in mailbox[0][3]  # the HTML button carries the same link

        weak = c.post(f"{AUTH}/reset-password", json={"token": token, "password": "short"})
        assert weak.status_code == 422 and "8 characters" in weak.json()["detail"]  # the link still works after that
        assert c.post(f"{AUTH}/reset-password", json={"token": token, "password": NEW_PASSWORD}).json() == {"ok": True}

        assert login(c, "reset.me@example.com").status_code == 401  # the old password is gone
        assert login(c, "reset.me@example.com", NEW_PASSWORD).status_code == 200
        assert c.get(f"{AUTH}/me", headers=bearer(session)).status_code == 401  # signed out everywhere
        again = c.post(f"{AUTH}/reset-password", json={"token": token, "password": NEW_PASSWORD + "-again"})
        assert again.status_code == 400 and "already used" in again.json()["detail"]


def test_unknown_email_gets_the_same_answer_and_no_email(mailbox):
    with TestClient(app) as c:
        res = c.post(f"{AUTH}/forgot-password", json={"email": "nobody-here@example.com"})
        assert res.status_code == 200 and res.json() == {"ok": True} and mailbox == []


def test_expired_or_made_up_links_are_refused(mailbox):
    with TestClient(app) as c:
        register(c, "expired.link@example.com")
        c.post(f"{AUTH}/forgot-password", json={"email": "expired.link@example.com"})
        token = token_in(mailbox[-1])
        with SessionLocal() as db:
            db.query(PasswordReset).update({"expires_at": _now() - timedelta(minutes=1)})
            db.commit()
        res = c.post(f"{AUTH}/reset-password", json={"token": token, "password": NEW_PASSWORD})
        assert res.status_code == 400 and "expired" in res.json()["detail"]
        fake = c.post(f"{AUTH}/reset-password", json={"token": "made-up", "password": NEW_PASSWORD})
        assert fake.status_code == 400 and "invalid" in fake.json()["detail"]
        assert login(c, "expired.link@example.com").status_code == 200  # password unchanged


def test_one_email_a_minute_per_account(mailbox):
    with TestClient(app) as c:
        register(c, "cooldown@example.com")
        for _ in range(3):
            assert c.post(f"{AUTH}/forgot-password", json={"email": "cooldown@example.com"}).status_code == 200
        assert len([m for m in mailbox if m[0] == "cooldown@example.com"]) == 1


def test_clear_errors_when_email_is_not_set_up_or_fails(llm_calls, monkeypatch):
    monkeypatch.setattr(settings, "smtp_user", "")
    with TestClient(app) as c:
        res = c.post(f"{AUTH}/forgot-password", json={"email": "anyone@example.com"})
        assert res.status_code == 503 and "isn't set up" in res.json()["detail"]

        register(c, "mail.down@example.com")
        monkeypatch.setattr(settings, "smtp_user", "docsbrain@example.com")
        monkeypatch.setattr(settings, "smtp_password", "x" * 16)

        def down(*_):
            raise mailer.MailError("SMTPAuthenticationError")

        monkeypatch.setattr(mailer, "send_email", down)
        res = c.post(f"{AUTH}/forgot-password", json={"email": "mail.down@example.com"})
        assert res.status_code == 502 and "couldn't send" in res.json()["detail"]
