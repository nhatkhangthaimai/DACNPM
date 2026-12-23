import asyncio
import logging
import smtplib
from email.message import EmailMessage
from urllib.parse import quote

from app.core.config import settings

logger = logging.getLogger("hiresense.email")


def is_smtp_configured() -> bool:
    """Return True when SMTP credentials are configured."""
    return bool(
        settings.SMTP_HOST
        and settings.SMTP_USER.strip()
        and settings.SMTP_PASSWORD.strip()
    )


def _send_password_reset_sync(to_email: str, full_name: str, reset_token: str) -> bool:
    if not is_smtp_configured():
        logger.info("[SMTP] Skipped email delivery (SMTP_USER/SMTP_PASSWORD not configured).")
        return False

    base_url = (settings.FRONTEND_URL or "http://localhost:5173").rstrip("/")
    reset_link = f"{base_url}/reset-password?token={quote(reset_token, safe='')}"
    from_addr = settings.SMTP_FROM_EMAIL.strip() or settings.SMTP_USER.strip()

    msg = EmailMessage()
    msg["Subject"] = "[HireSense AI] Yêu cầu đặt lại mật khẩu (hiệu lực 15 phút)"
    msg["From"] = f"HireSense AI <{from_addr}>"
    msg["To"] = to_email

    plain_body = (
        f"Xin chào {full_name or to_email},\n\n"
        f"Hệ thống HireSense AI vừa nhận được yêu cầu đặt lại mật khẩu cho tài khoản của bạn.\n\n"
        f"Nhấp vào liên kết sau để đặt lại mật khẩu (hiệu lực 15 phút):\n"
        f"{reset_link}\n\n"
        f"Hoặc sao chép mã xác nhận dưới đây:\n"
        f"{reset_token}\n\n"
        f"Nếu bạn không thực hiện yêu cầu này, vui lòng bỏ qua email này.\n"
        f"Trân trọng,\nHireSense AI Team"
    )

    html_body = f"""
    <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 16px; color: #0c1a2d;">
      <h2 style="margin-top: 0; color: #0c1a2d;">HireSense AI — Đặt lại mật khẩu</h2>
      <p>Xin chào <strong>{full_name or to_email}</strong>,</p>
      <p>Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản của bạn. Liên kết dưới đây có hiệu lực trong <strong>15 phút</strong>:</p>
      <p style="margin: 24px 0;">
        <a href="{reset_link}" style="background-color: #c9f16a; color: #0c1a2d; padding: 12px 20px; border-radius: 10px; text-decoration: none; font-weight: bold; display: inline-block;">
          Đặt lại mật khẩu ngay
        </a>
      </p>
      <p style="font-size: 13px; color: #475569;">Hoặc sao chép mã xác nhận này vào trang Đặt lại mật khẩu:</p>
      <div style="background: #f8fafc; border: 1px solid #cbd5e1; padding: 10px 12px; border-radius: 8px; font-family: monospace; font-size: 12px; word-break: break-all;">
        {reset_token}
      </div>
      <p style="font-size: 12px; color: #64748b; margin-top: 24px;">
        Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua email này.
      </p>
    </div>
    """

    msg.set_content(plain_body)
    msg.add_alternative(html_body, subtype="html")

    try:
        with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=12) as server:
            server.ehlo()
            server.starttls()
            server.ehlo()
            server.login(settings.SMTP_USER.strip(), settings.SMTP_PASSWORD.strip())
            server.send_message(msg)
        logger.info(f"[SMTP] Password reset email sent to {to_email}")
        return True
    except Exception as exc:
        logger.error(f"[SMTP] Failed to send reset email to {to_email}: {exc}")
        return False


async def send_password_reset_email(to_email: str, full_name: str, reset_token: str) -> bool:
    """Send password reset email without blocking the async event loop."""
    return await asyncio.to_thread(_send_password_reset_sync, to_email, full_name, reset_token)
