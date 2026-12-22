"""Register, sign in, sign out, and who is signed in."""

import re
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth import (
    current_session, current_user, hash_password, is_admin, normalize_email, password_problem, start_session,
    verify_password,
)
from app.db import get_db
from app.models import AuthSession, LoginFailure, User
from app.schemas import LoginIn, PasswordIn, ProfileIn, RegisterIn

router = APIRouter(prefix="/auth", tags=["auth"])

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
