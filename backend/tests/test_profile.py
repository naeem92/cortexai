"""Viewing and editing your own profile: name, email and password."""

from fastapi.testclient import TestClient

from app.main import app
from tests.conftest import TEST_PASSWORD

NEW_PASSWORD = "battery-staple-9"


def _me(c):
    return c.get("/api/v1/auth/me").json()


def test_change_name_without_a_password(new_user):
    c = new_user("Ann")
    res = c.patch("/api/v1/auth/me", json={"name": "  Ann Lee ", "email": _me(c)["email"]})
    assert res.status_code == 200 and res.json()["name"] == "Ann Lee"
    assert _me(c)["name"] == "Ann Lee"
    assert c.patch("/api/v1/auth/me", json={"name": " ", "email": _me(c)["email"]}).status_code == 422


def test_change_email_needs_the_password_and_a_free_address(new_user):
    a, b = new_user("Ann"), new_user("Ben")
    taken = _me(b)["email"]
    new = "Ann.New@Example.com"
    assert a.patch("/api/v1/auth/me", json={"name": "Ann", "email": new}).status_code == 400
    assert a.patch("/api/v1/auth/me", json={"name": "Ann", "email": new, "current_password": "wrong-pass-1"}).status_code == 400
    assert a.patch("/api/v1/auth/me", json={"name": "Ann", "email": "not-an-email", "current_password": TEST_PASSWORD}).status_code == 422
    assert a.patch("/api/v1/auth/me", json={"name": "Ann", "email": taken, "current_password": TEST_PASSWORD}).status_code == 409
    res = a.patch("/api/v1/auth/me", json={"name": "Ann", "email": new, "current_password": TEST_PASSWORD})
    assert res.status_code == 200 and res.json()["email"] == "ann.new@example.com"
    with TestClient(app) as fresh:  # the new email signs in
        assert fresh.post("/api/v1/auth/login", json={"email": new, "password": TEST_PASSWORD}).status_code == 200


def test_change_password_signs_out_other_devices_only(new_user):
    a = new_user("Ann")
    email = _me(a)["email"]
    with TestClient(app) as other:
        token = other.post("/api/v1/auth/login", json={"email": email, "password": TEST_PASSWORD}).json()["token"]
        other.headers["Authorization"] = f"Bearer {token}"
        assert a.post("/api/v1/auth/password", json={"current_password": "nope-123x", "new_password": NEW_PASSWORD}).status_code == 400
        assert a.post("/api/v1/auth/password", json={"current_password": TEST_PASSWORD, "new_password": "short"}).status_code == 422
        assert a.post("/api/v1/auth/password", json={"current_password": TEST_PASSWORD, "new_password": NEW_PASSWORD}).status_code == 200
        assert a.get("/api/v1/auth/me").status_code == 200  # this device stays signed in
        assert other.get("/api/v1/auth/me").status_code == 401  # the other device is signed out
        assert other.post("/api/v1/auth/login", json={"email": email, "password": TEST_PASSWORD}).status_code == 401
        assert other.post("/api/v1/auth/login", json={"email": email, "password": NEW_PASSWORD}).status_code == 200


def test_guessing_the_current_password_is_limited(new_user):
    a = new_user("Ann")
    codes = [
        a.post("/api/v1/auth/password", json={"current_password": f"guess-{i}xx", "new_password": NEW_PASSWORD}).status_code
        for i in range(12)
    ]
    assert codes[:10] == [400] * 10 and codes[-1] == 429


def test_profile_routes_need_a_session():
    with TestClient(app) as c:
        assert c.patch("/api/v1/auth/me", json={"name": "x", "email": "x@example.com"}).status_code == 401
        assert c.post("/api/v1/auth/password", json={"current_password": "a", "new_password": "b"}).status_code == 401
