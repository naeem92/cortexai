"""Sends email over SMTP with SSL (Gmail by default). Used for password reset links."""

import smtplib
from email.message import EmailMessage

from app.config import settings


class MailError(Exception):
    pass


def configured() -> bool:
    return bool(settings.smtp_user and settings.smtp_password)


def send_email(to: str, subject: str, text: str, html: str) -> None:
    msg = EmailMessage()
    msg["From"] = f"DocsBrain <{settings.smtp_user}>"
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(text)
    msg.add_alternative(html, subtype="html")
    try:
        with smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, timeout=20) as smtp:
            smtp.login(settings.smtp_user, settings.smtp_password.replace(" ", ""))  # Google shows app passwords in groups of 4
            smtp.send_message(msg)
    except (smtplib.SMTPException, OSError) as exc:
        raise MailError(type(exc).__name__) from exc
