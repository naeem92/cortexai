"""Encrypts users' WhatsApp Agent API Keys at rest. The secret lives only in the server's environment."""

import base64
import hashlib
import hmac

from cryptography.fernet import Fernet, InvalidToken

from app.config import settings


class KeysUnavailable(Exception):
    """AGENT_KEY_SECRET isn't set, so keys can't be stored or read."""


def _secret() -> bytes:
    if len(settings.agent_key_secret) < 16:
        raise KeysUnavailable("AGENT_KEY_SECRET is not set on the server.")
    return settings.agent_key_secret.encode()


def _fernet() -> Fernet:
    # any long random string works as the secret: derive the 32-byte key Fernet needs from it
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(b"cortexai-agent-key:" + _secret()).digest()))


def encrypt(key: str) -> str:
    return _fernet().encrypt(key.encode()).decode()


def decrypt(token: str) -> str:
    try:
        return _fernet().decrypt(token.encode()).decode()
    except InvalidToken as exc:
        raise KeysUnavailable("A saved key can't be read: AGENT_KEY_SECRET changed. Connect the agent again.") from exc


def fingerprint(key: str) -> str:
    """The same key always gives the same fingerprint, without the fingerprint revealing the key."""
    return hmac.new(_secret(), key.encode(), hashlib.sha256).hexdigest()
