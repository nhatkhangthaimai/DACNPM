import asyncio
import logging
import smtplib
from email.message import EmailMessage
from urllib.parse import quote

import httpx

from app.core.config import settings

logger = logging.getLogger("hiresense.email")


def is_smtp_configured() -> bool:
    """Return True when SMTP credentials are configured."""
    return bool(
        settings.SMTP_HOST
        and settings.SMTP_USER.strip()
        and settings.SMTP_PASSWORD.strip()
    )


def _build_reset_email_content(to_email: str, full_name: str, reset_token: str) -> tuple[str, str, str, str]:
    base_url = (settings.FRONTEND_URL or "http://localhost:5173").rstrip("/")
    reset_link = f"{base_url}/reset-password?token={quote(reset_token, safe='')}"
    subject = "[HireSense AI] Yêu cầu đặt lại mật khẩu (hiệu lực 15 phút)"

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
    return subject, plain_body, html_body, reset_link


async def _send_via_https_providers(
    to_email: str, full_name: str, subject: str, plain_body: str, html_body: str, reset_link: str, reset_token: str
) -> bool:
    """Send email over HTTPS (port 443) for cloud platforms like Render Free that block SMTP ports."""
    sender_email = settings.SMTP_FROM_EMAIL.strip() or settings.SMTP_USER.strip() or "onboarding@resend.dev"

    # 1. Google Apps Script / Custom HTTPS Email Webhook
    webhook_url = settings.EMAIL_WEBHOOK_URL.strip()
    if webhook_url:
        try:
            async with httpx.AsyncClient(timeout=12.0, follow_redirects=True) as client:
                resp = await client.post(
                    webhook_url,
                    json={
                        "to": to_email,
                        "subject": subject,
                        "text": plain_body,
                        "html": html_body,
                        "reset_link": reset_link,
                        "token": reset_token,
                    },
                )
            if resp.status_code < 300:
                logger.info(f"[Email Webhook] Password reset email sent to {to_email}")
                return True
            logger.error(f"[Email Webhook] HTTP {resp.status_code}: {resp.text[:200]}")
        except Exception as exc:
            logger.error(f"[Email Webhook] Failed: {exc}")

    # 2. Brevo Transactional Email API (HTTPS 443)
    brevo_key = settings.BREVO_API_KEY.strip()
    if brevo_key:
        try:
            async with httpx.AsyncClient(timeout=12.0) as client:
                resp = await client.post(
                    "https://api.brevo.com/v3/smtp/email",
                    headers={"api-key": brevo_key, "Content-Type": "application/json"},
                    json={
                        "sender": {"name": "HireSense AI", "email": sender_email},
                        "to": [{"email": to_email, "name": full_name or to_email}],
                        "subject": subject,
                        "htmlContent": html_body,
                        "textContent": plain_body,
                    },
                )
            if resp.status_code < 300:
                logger.info(f"[Brevo] Password reset email sent to {to_email}")
                return True
            logger.error(f"[Brevo] HTTP {resp.status_code}: {resp.text[:200]}")
        except Exception as exc:
            logger.error(f"[Brevo] Failed: {exc}")

    # 3. Resend Email API (HTTPS 443)
    resend_key = settings.RESEND_API_KEY.strip()
    if resend_key:
        try:
            async with httpx.AsyncClient(timeout=12.0) as client:
                resp = await client.post(
                    "https://api.resend.com/emails",
                    headers={"Authorization": f"Bearer {resend_key}", "Content-Type": "application/json"},
                    json={
                        "from": f"HireSense AI <{sender_email}>",
                        "to": [to_email],
                        "subject": subject,
                        "html": html_body,
                        "text": plain_body,
                    },
                )
            if resp.status_code < 300:
                logger.info(f"[Resend] Password reset email sent to {to_email}")
                return True
            logger.error(f"[Resend] HTTP {resp.status_code}: {resp.text[:200]}")
        except Exception as exc:
            logger.error(f"[Resend] Failed: {exc}")

    return False


def _send_password_reset_sync(to_email: str, subject: str, plain_body: str, html_body: str) -> bool:
    if not is_smtp_configured():
        logger.info("[SMTP] Skipped email delivery (SMTP_USER/SMTP_PASSWORD not configured).")
        return False

    from_addr = settings.SMTP_FROM_EMAIL.strip() or settings.SMTP_USER.strip()
    smtp_pass = settings.SMTP_PASSWORD.replace(" ", "").strip()

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = f"HireSense AI <{from_addr}>"
    msg["To"] = to_email
    msg.set_content(plain_body)
    msg.add_alternative(html_body, subtype="html")

    try:
        if settings.SMTP_PORT == 465:
            with smtplib.SMTP_SSL(settings.SMTP_HOST, settings.SMTP_PORT, timeout=5) as server:
                server.login(settings.SMTP_USER.strip(), smtp_pass)
                server.send_message(msg)
        else:
            with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=5) as server:
                server.ehlo()
                server.starttls()
                server.ehlo()
                server.login(settings.SMTP_USER.strip(), smtp_pass)
                server.send_message(msg)
        logger.info(f"[SMTP] Password reset email sent to {to_email}")
        return True
    except Exception as exc:
        logger.error(f"[SMTP] Failed to send reset email to {to_email}: {exc}")
        return False


async def send_password_reset_email(to_email: str, full_name: str, reset_token: str) -> bool:
    """Send password reset email via HTTPS APIs first, falling back to SMTP."""
    subject, plain_body, html_body, reset_link = _build_reset_email_content(to_email, full_name, reset_token)

    if await _send_via_https_providers(to_email, full_name, subject, plain_body, html_body, reset_link, reset_token):
        return True

    return await asyncio.to_thread(_send_password_reset_sync, to_email, subject, plain_body, html_body)


async def send_interview_invitation_email(
    to_email: str,
    full_name: str,
    job_title: str,
    company_name: str,
    scheduled_at_text: str,
    mode: str,
    location_or_link: str,
    note: str = "",
) -> bool:
    """Send interview schedule invitation email via HTTPS providers or SMTP."""
    if not to_email:
        return False

    mode_label = "Phỏng vấn Trực tuyến (Online)" if mode == "online" else "Phỏng vấn Trực tiếp (Offline)"
    subject = f"[HireSense AI] Thư mời phỏng vấn: {job_title} - {company_name}"
    plain_body = (
        f"Xin chào {full_name or to_email},\n\n"
        f"{company_name} trân trọng mời bạn tham gia phỏng vấn vị trí {job_title}.\n"
        f"- Thời gian: {scheduled_at_text}\n"
        f"- Hình thức: {mode_label}\n"
        f"- Địa điểm / Link họp: {location_or_link}\n"
        + (f"- Ghi chú từ HR: {note}\n" if note else "")
        + "\nChúc bạn có buổi phỏng vấn thành công!\nTrân trọng,\nHireSense AI"
    )
    html_body = f"""
    <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 16px; color: #0c1a2d;">
      <h2 style="margin-top: 0; color: #0c1a2d;">Thư mời phỏng vấn — {company_name}</h2>
      <p>Xin chào <strong>{full_name or to_email}</strong>,</p>
      <p>Chúc mừng hồ sơ của bạn đã được chọn cho vị trí <strong>{job_title}</strong>. Chi tiết lịch phỏng vấn:</p>
      <div style="background: #f8fafc; border: 1px solid #cbd5e1; padding: 14px 16px; border-radius: 12px; margin: 16px 0; line-height: 1.7;">
        <div><strong>Thời gian:</strong> {scheduled_at_text}</div>
        <div><strong>Hình thức:</strong> {mode_label}</div>
        <div><strong>Địa điểm / Link:</strong> {location_or_link}</div>
        {f'<div><strong>Ghi chú:</strong> {note}</div>' if note else ''}
      </div>
      <p style="font-size: 13px; color: #475569;">Bạn có thể xem lại lịch hẹn bất kỳ lúc nào trong mục <strong>Việc đã nộp</strong> trên HireSense AI.</p>
    </div>
    """

    if await _send_via_https_providers(to_email, full_name, subject, plain_body, html_body, "", ""):
        return True

    return await asyncio.to_thread(_send_password_reset_sync, to_email, subject, plain_body, html_body)
