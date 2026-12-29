"""Register, sign in, sign out, password resets, and who is signed in."""

import html
import logging
import re
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth import (
    _token_hash, current_session, current_user, hash_password, is_admin, normalize_email, password_problem,
    start_session, verify_password,
)
from app.config import settings
from app.db import get_db
from app.models import AuthSession, LoginFailure, PasswordReset, User
from app.schemas import ForgotIn, LoginIn, PasswordIn, ProfileIn, RegisterIn, ResetIn
from app.services import mailer

router = APIRouter(prefix="/auth", tags=["auth"])
log = logging.getLogger("cortexai.auth")

RESET_VALID = timedelta(hours=1)
RESET_COOLDOWN = timedelta(minutes=1)  # one email a minute per account, so the form can't be used to flood an inbox

MAX_FAILURES = 10
FAILURE_WINDOW = timedelta(minutes=15)
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
# Checked against when the email is unknown, so a wrong email takes as long as a wrong password.
_DUMMY_HASH = hash_password("not-a-real-password-1")


def user_out(user: User) -> dict:
    return {"id": user.id, "name": user.name, "email": user.email, "is_admin": is_admin(user)}


def _signed_in(db: Session, user: User) -> dict:
    user.last_login_at = datetime.now(timezone.utc)  # start_session commits it
    return {"token": start_session(db, user), "user": user_out(user)}


@router.post("/register", status_code=201)
def register(body: RegisterIn, db: Session = Depends(get_db)):
    email, name = normalize_email(body.email), body.name.strip()
    if not name:
        raise HTTPException(422, "Please enter your name.")
    if not EMAIL.match(email):
        raise HTTPException(422, "Please enter a valid email address.")
    if problem := password_problem(body.password):
        raise HTTPException(422, problem)
    user = User(email=email, name=name[:120], password_hash=hash_password(body.password))
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "An account with this email already exists. Sign in instead.")
    return _signed_in(db, user)


def _count_attempt(db: Session, email: str) -> datetime:
    """Record a password attempt before the slow check, so parallel guesses can't all slip under the limit."""
    since = datetime.now(timezone.utc) - FAILURE_WINDOW
    db.add(LoginFailure(email=email))
    db.commit()
    if db.query(LoginFailure).filter(LoginFailure.email == email, LoginFailure.created_at > since).count() > MAX_FAILURES:
        raise HTTPException(429, "Too many failed sign-ins. Wait 15 minutes and try again.")
    return since


def _check_current_password(db: Session, user: User, password: str) -> None:
    """Confirms a signed-in user's password; wrong guesses count toward the same limit as sign-in."""
    _count_attempt(db, user.email)
    if not verify_password(password, user.password_hash):
        raise HTTPException(400, "Your current password is wrong.")  # not 401: the session itself is fine
    db.query(LoginFailure).filter_by(email=user.email).delete()


@router.post("/login")
def login(body: LoginIn, db: Session = Depends(get_db)):
    email = normalize_email(body.email)
    since = _count_attempt(db, email)
    user = db.query(User).filter_by(email=email).one_or_none()
    if not verify_password(body.password, user.password_hash if user else _DUMMY_HASH) or user is None:
        db.query(LoginFailure).filter(LoginFailure.created_at <= since).delete()  # keep the table small
        db.commit()
        raise HTTPException(401, "Wrong email or password.")
    db.query(LoginFailure).filter_by(email=email).delete()  # signed in: clear this email's count, this attempt included
    return _signed_in(db, user)


@router.post("/logout", status_code=204)
def logout(session: AuthSession = Depends(current_session), db: Session = Depends(get_db)):
    db.delete(session)
    db.commit()


@router.get("/me")
def me(user: User = Depends(current_user)):
    return user_out(user)


@router.patch("/me")
def update_me(body: ProfileIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    email, name = normalize_email(body.email), body.name.strip()
    if not name:
        raise HTTPException(422, "Please enter your name.")
    if not EMAIL.match(email):
        raise HTTPException(422, "Please enter a valid email address.")
    if email != user.email:
        # the email is the sign-in name, so changing it needs the password, not just an open session
        _check_current_password(db, user, body.current_password)
        if db.query(User).filter(User.email == email, User.id != user.id).count():
            raise HTTPException(409, "Another account already uses this email.")
    user.name, user.email = name, email
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Another account already uses this email.")
    return user_out(user)


@router.post("/password")
def change_password(
    body: PasswordIn, session: AuthSession = Depends(current_session), db: Session = Depends(get_db)
):
    user = session.user
    _check_current_password(db, user, body.current_password)
    if problem := password_problem(body.new_password):
        raise HTTPException(422, problem)
    user.password_hash = hash_password(body.new_password)
    # sign out every other device; this one stays signed in
    db.query(AuthSession).filter(AuthSession.user_id == user.id, AuthSession.id != session.id).delete()
    db.commit()
    return {"ok": True}


def _reset_email(user: User, link: str) -> tuple:
    name = html.escape(user.name)
    text = (f"Hi {user.name},\n\nSomeone asked to reset the password for your DocsBrain account. To choose a new one, "
            f"open this link within an hour:\n\n{link}\n\nIf it wasn't you, ignore this email: your password stays the same.")
    body = f"""<div style="font-family:Inter,Arial,sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;color:#171717">
  <p style="font-size:20px;font-weight:700;margin:0 0 24px">DocsBrain</p>
  <p style="margin:0 0 16px">Hi {name},</p>
  <p style="margin:0 0 24px">Someone asked to reset the password for your DocsBrain account. To choose a new one, use the button below within an hour.</p>
  <a href="{html.escape(link)}" style="display:inline-block;background:#171717;color:#fff;text-decoration:none;padding:12px 22px;border-radius:12px;font-weight:600">Reset password</a>
  <p style="margin:24px 0 0;font-size:13px;color:#737373">If it wasn't you, ignore this email: your password stays the same.</p>
</div>"""
    return text, body


@router.post("/forgot-password")
def forgot_password(body: ForgotIn, db: Session = Depends(get_db)):
    """Emails a one-time reset link. Answers the same whether or not the email has an account."""
    if not mailer.configured():
        raise HTTPException(503, "Password reset by email isn't set up on this server yet. Ask the workspace owner.")
    sent = {"ok": True}
    user = db.query(User).filter_by(email=normalize_email(body.email)).one_or_none()
    if user is None:
        return sent
    now = datetime.now(timezone.utc)
    last = db.query(PasswordReset.created_at).filter_by(user_id=user.id).order_by(PasswordReset.created_at.desc()).first()
    if last and (last[0] if last[0].tzinfo else last[0].replace(tzinfo=timezone.utc)) > now - RESET_COOLDOWN:
        return sent  # an email went out a moment ago
    token = secrets.token_urlsafe(32)
    db.add(PasswordReset(user_id=user.id, token_hash=_token_hash(token), expires_at=now + RESET_VALID))
    db.commit()
    link = f"{settings.frontend_url.rstrip('/')}/reset-password?token={token}"
    try:
        mailer.send_email(user.email, "Reset your DocsBrain password", *_reset_email(user, link))
    except mailer.MailError as exc:
        log.warning("reset email failed: %s", exc)
        raise HTTPException(502, "We couldn't send the email right now. Try again in a few minutes.")
    return sent


@router.post("/reset-password")
def reset_password(body: ResetIn, db: Session = Depends(get_db)):
    row = db.query(PasswordReset).filter_by(token_hash=_token_hash(body.token)).one_or_none()
    if row is None:
        raise HTTPException(400, "This reset link is invalid or was already used. Request a new one.")
    expires = row.expires_at if row.expires_at.tzinfo else row.expires_at.replace(tzinfo=timezone.utc)  # SQLite drops tz
    if expires <= datetime.now(timezone.utc):
        raise HTTPException(400, "This reset link has expired. Request a new one.")
    if problem := password_problem(body.password):
        raise HTTPException(422, problem)
    user = db.get(User, row.user_id)
    user.password_hash = hash_password(body.password)
    # every link for this account is now spent, every device signed out, and the sign-in lockout lifted
    db.query(PasswordReset).filter_by(user_id=user.id).delete()
    db.query(AuthSession).filter_by(user_id=user.id).delete()
    db.query(LoginFailure).filter_by(email=user.email).delete()
    db.commit()
    return {"ok": True}
