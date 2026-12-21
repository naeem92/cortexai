import hmac

from fastapi import Header, HTTPException

from app.config import settings


def require_password(authorization: str = Header(default="")) -> None:
    """Every API route needs `Authorization: Bearer <APP_PASSWORD>`, unless no password is set locally."""
    if not settings.app_password:
        if settings.vercel:  # never serve company documents from the internet without a password
            raise HTTPException(503, "APP_PASSWORD is not set on the server.")
        return
    scheme, _, token = authorization.partition(" ")
    # shortcut: no rate limit on guesses; use a long random password, add rate limiting before sharing widely.
    if scheme.lower() != "bearer" or not hmac.compare_digest(token.encode(), settings.app_password.encode()):
        raise HTTPException(401, "Wrong or missing password.", headers={"WWW-Authenticate": "Bearer"})
