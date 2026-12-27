"""Outgoing email, over plain SMTP.

Call `send` from a background task: a mail server can take seconds, and the
password-reset endpoints must answer in the same time whether or not the
address exists.
"""

from __future__ import annotations

import logging
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr

from app.config import settings

logger = logging.getLogger("app.mail")

TIMEOUT_SECONDS = 20


def is_enabled() -> bool:
    """Whether email can be offered. Development counts as able: the message is
    written to the log instead. Never in production, where the log would then
    hold working reset links."""
    return bool(settings.smtp_host) or settings.env != "production"


def send(to: str, subject: str, body: str) -> None:
    """Send one plain-text message. Failures are logged, not raised: there is no
    request left to report them to."""
    if not settings.smtp_host:
        if settings.env != "production":
            logger.warning("No SMTP host set. Would have emailed %s: %s\n%s", to, subject, body)
        return

    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = formataddr((settings.mail_from_name, settings.mail_from))
    message["To"] = to
    message.set_content(body)

    context = ssl.create_default_context()
    try:
        # 465 is TLS from the first byte; every other port upgrades with STARTTLS.
        if settings.smtp_port == 465:
            client = smtplib.SMTP_SSL(
                settings.smtp_host, settings.smtp_port, timeout=TIMEOUT_SECONDS, context=context
            )
        else:
            client = smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=TIMEOUT_SECONDS)
        with client:
            if settings.smtp_port != 465 and settings.smtp_use_tls:
                client.starttls(context=context)
            if settings.smtp_username:
                client.login(settings.smtp_username, settings.smtp_password or "")
            client.send_message(message)
    except (OSError, smtplib.SMTPException):
        logger.exception("Could not send %r", subject)
