import logging
from email.message import EmailMessage
from urllib.parse import quote

import aiosmtplib

from app.config.settings import get_settings

logger = logging.getLogger(__name__)


async def send_email(to_email: str, subject: str, body_text: str) -> bool:
    """Return True only for SMTP submission. Development logging is not delivery."""
    settings = get_settings()
    smtp_host = (settings.smtp_host or "").strip()

    if not smtp_host:
        if settings.allow_insecure_defaults:
            logger.warning(
                "SMTP is not configured (dev mode). Email to=%s subject=%r:\n%s",
                to_email,
                subject,
                body_text,
            )
            return False
        raise RuntimeError("SMTP is not configured")

    sender = (settings.smtp_from or settings.smtp_user or "noreply@localhost").strip()
    message = EmailMessage()
    message["From"] = sender
    message["To"] = to_email
    message["Subject"] = subject
    message.set_content(body_text)

    use_implicit_tls = settings.smtp_port == 465 and settings.smtp_use_tls
    use_starttls = settings.smtp_port != 465 and settings.smtp_use_tls

    await aiosmtplib.send(
        message,
        hostname=smtp_host,
        port=settings.smtp_port,
        username=settings.smtp_user or None,
        password=settings.smtp_password or None,
        use_tls=use_implicit_tls,
        start_tls=use_starttls,
    )
    return True


async def send_verification_email(to_email: str, raw_token: str) -> bool:
    """Send an email address verification link."""
    settings = get_settings()
    base_url = settings.webapp_url.rstrip("/")
    verify_url = f"{base_url}/verify-email?token={quote(raw_token, safe='')}"
    subject = "Подтверждение email — Football Platform"
    body_text = (
        "Привет!\n\n"
        "Чтобы подтвердить ваш email-адрес, перейдите по ссылке:\n"
        f"{verify_url}\n\n"
        "Ссылка действительна 24 часа. Если вы не регистрировались, просто проигнорируйте это письмо."
    )
    return await send_email(to_email, subject, body_text)


async def send_password_reset_email(to_email: str, raw_token: str) -> None:
    """Send a password reset link."""
    settings = get_settings()
    base_url = settings.webapp_url.rstrip("/")
    reset_url = f"{base_url}/reset-password?token={quote(raw_token, safe='')}"
    subject = "Сброс пароля — Football Platform"
    body_text = (
        "Привет!\n\n"
        "Вы запросили сброс пароля. Для установки нового пароля перейдите по ссылке:\n"
        f"{reset_url}\n\n"
        "Ссылка действительна 1 час. Если вы не запрашивали сброс пароля, проигнорируйте это письмо."
    )
    await send_email(to_email, subject, body_text)
