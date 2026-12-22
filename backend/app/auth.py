"""Accounts: password hashing, sessions, and the dependencies that put the signed-in user on every request."""

import base64
import hashlib
import hmac
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import Depends, Header, HTTPException
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import AuthSession, Conversation, KnowledgeBase, User

SESSION_DAYS = 30
# PBKDF2-SHA256 at OWASP's recommended 600,000 iterations (~0.2 s): slow for guessing, fine for a login.
# hashlib.scrypt would be stronger but is missing from Pythons built on LibreSSL (macOS's own Python).
ITERATIONS = 600_000


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, ITERATIONS)
    b64 = lambda b: base64.b64encode(b).decode()  # noqa: E731
    return f"pbkdf2_sha256${ITERATIONS}${b64(salt)}${b64(digest)}"


def verify_password(password: str, stored: str) -> bool:
    try:
        algo, iterations, salt, digest = stored.split("$")
        if algo != "pbkdf2_sha256":
            return False
        got = hashlib.pbkdf2_hmac("sha256", password.encode(), base64.b64decode(salt), int(iterations))
        expected = base64.b64decode(digest)
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(got, expected)


def password_problem(password: str) -> Optional[str]:
    if len(password) < 8:
        return "Password must be at least 8 characters."
    if len(password) > 200:
        return "Password must be at most 200 characters."
    if not re.search(r"[A-Za-z]", password) or not re.search(r"\d", password):
        return "Password must contain a letter and a number."
    return None


def normalize_email(email: str) -> str:
    return email.strip().lower()


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def start_session(db: Session, user: User) -> str:
    token = secrets.token_urlsafe(32)
    db.add(AuthSession(user_id=user.id, token_hash=_token_hash(token),
                       expires_at=datetime.now(timezone.utc) + timedelta(days=SESSION_DAYS)))
    db.commit()
    return token


def _session(db: Session, authorization: str) -> AuthSession:
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(401, "Please sign in.", headers={"WWW-Authenticate": "Bearer"})
    row = db.query(AuthSession).filter_by(token_hash=_token_hash(token)).one_or_none()
    expires = row and (row.expires_at if row.expires_at.tzinfo else row.expires_at.replace(tzinfo=timezone.utc))  # SQLite drops tz
    if row is None or expires <= datetime.now(timezone.utc):
        raise HTTPException(401, "Your session has ended. Please sign in again.", headers={"WWW-Authenticate": "Bearer"})
    return row


def current_session(authorization: str = Header(default=""), db: Session = Depends(get_db)) -> AuthSession:
    return _session(db, authorization)


def current_user(session: AuthSession = Depends(current_session)) -> User:
    return session.user


def is_admin(user: User) -> bool:
    return bool(user.is_owner)


def require_admin(user: User = Depends(current_user)) -> User:
    if not is_admin(user):
        raise HTTPException(403, "Only the workspace owner can do this.")
    return user


def owner_id(db: Session) -> Optional[str]:
    return db.query(User.id).filter(User.is_owner.is_(True)).limit(1).scalar()


def make_owner(db: Session, email: str) -> dict:
    """Marks this account as the only owner and gives it the rows made before accounts existed (no owner yet)."""
    user = db.query(User).filter_by(email=normalize_email(email)).one_or_none()
    if user is None:
        raise LookupError("No account with that email. Register it in the app first.")
    db.query(User).filter(User.id != user.id).update({"is_owner": False}, synchronize_session=False)
    user.is_owner = True
    claimed = {
        model.__tablename__: db.query(model).filter(model.user_id.is_(None)).update({"user_id": user.id}, synchronize_session=False)
        for model in (KnowledgeBase, Conversation)
    }
    db.commit()
    return claimed
