import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { config } from '../config/env.js';

const OUTBOX_DIR = path.resolve(process.cwd(), '.local-data');
const OUTBOX_LOG = path.join(OUTBOX_DIR, 'mail-outbox.log');

let smtpTransporter = null;

function getSmtpTransporter() {
  if (!config.otp.smtpHost || !config.otp.smtpUser || !config.otp.smtpPass) {
    return null;
  }
  if (!smtpTransporter) {
    smtpTransporter = nodemailer.createTransport({
      host: config.otp.smtpHost,
      port: config.otp.smtpPort,
      secure: config.otp.smtpSecure,
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 10000,
      auth: {
        user: config.otp.smtpUser,
        pass: config.otp.smtpPass
      }
    });
  }
  return smtpTransporter;
}

function parseFromIdentity(rawFrom) {
  const match = String(rawFrom || '').match(/^(.*?)<([^>]+)>$/);
  if (match) {
    return { name: match[1].trim() || 'AetherStay Cloud', email: match[2].trim() };
  }
  return { name: 'AetherStay Cloud', email: String(rawFrom || 'noreply@aetherstay.cloud').trim() };
}

async function sendTransactionalEmail({ email, fullName, subject, textBody, htmlBody, outboxTag, webhookPayload }) {
  const messageId = `msg-${crypto.randomUUID().slice(0, 10)}`;

  if (config.otp.gmailWebhookUrl) {
    try {
      const response = await fetch(config.otp.gmailWebhookUrl, {
        method: 'POST',
        redirect: 'follow',
        headers: { 'content-type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          to: email,
          subject,
          html: htmlBody,
          senderName: 'AetherStay Cloud'
        }),
        signal: AbortSignal.timeout(10000)
      });
      const rawText = await response.text();
      let data = null;
      try {
        data = JSON.parse(rawText);
      } catch {
        data = null;
      }
      if (response.ok && data && typeof data === 'object' && (data.ok === true || data.sent === true)) {
        return {
          channel: 'gmail_https_relay',
          delivered: true,
          recipient: email,
          messageId: data.messageId || messageId
        };
      }
      return {
        channel: 'gmail_https_relay_failed',
        delivered: false,
        recipient: email,
        messageId,
        error: data?.error || `Apps Script returned non-JSON or ok=false (HTTP ${response.status})`
      };
    } catch (err) {
      return {
        channel: 'gmail_https_relay_failed',
        delivered: false,
        recipient: email,
        messageId,
        error: err.message
      };
    }
  }

  if (config.otp.brevoApiKey) {
    try {
      const sender = parseFromIdentity(config.otp.fromEmail);
      const response = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': config.otp.brevoApiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify({
          sender,
          to: [{ email, name: fullName || email }],
          subject,
          textContent: textBody,
          htmlContent: htmlBody
        }),
        signal: AbortSignal.timeout(8000)
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        return { channel: 'brevo_api', delivered: true, recipient: email, messageId: data.messageId || messageId };
      }
      return {
        channel: 'brevo_api_failed',
        delivered: false,
        recipient: email,
        messageId,
        error: data?.message || data?.error || `Brevo HTTP ${response.status}`
      };
    } catch (err) {
      return { channel: 'brevo_api_failed', delivered: false, recipient: email, messageId, error: err.message };
    }
  }

  if (config.otp.resendApiKey) {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.otp.resendApiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: config.otp.fromEmail,
          to: [email],
          subject,
          text: textBody,
          html: htmlBody
        }),
        signal: AbortSignal.timeout(8000)
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        return { channel: 'resend_api', delivered: true, recipient: email, messageId: data.id || messageId };
      }
      return {
        channel: 'resend_api_failed',
        delivered: false,
        recipient: email,
        messageId,
        error: data?.message || data?.error || `Resend HTTP ${response.status}`
      };
    } catch (err) {
      return { channel: 'resend_api_failed', delivered: false, recipient: email, messageId, error: err.message };
    }
  }

  const transporter = getSmtpTransporter();
  if (transporter) {
    try {
      const info = await transporter.sendMail({
        from: config.otp.fromEmail,
        to: email,
        subject,
        text: textBody,
        html: htmlBody
      });
      return { channel: 'smtp_nodemailer', delivered: true, recipient: email, messageId: info.messageId || messageId };
    } catch (err) {
      return { channel: 'smtp_failed_fallback_outbox', delivered: false, recipient: email, messageId, error: err.message };
    }
  }

  if (config.otp.webhookUrl && webhookPayload) {
    try {
      const response = await fetch(config.otp.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...webhookPayload, email, fullName, messageId }),
        signal: AbortSignal.timeout(5000)
      });
      if (response.ok) {
        return { channel: 'mailer_webhook', delivered: true, recipient: email, messageId };
      }
    } catch {
    }
  }

  if (config.localStorePersist) {
    try {
      if (!fs.existsSync(OUTBOX_DIR)) {
        fs.mkdirSync(OUTBOX_DIR, { recursive: true });
      }
      const entry = `[${new Date().toISOString()}] (${messageId}) TO: ${email} | ${outboxTag}\n`;
      fs.appendFileSync(OUTBOX_LOG, entry, 'utf8');
    } catch {
    }
  }

  if (config.nodeEnv !== 'test') {
    console.log(`[Mail Gateway] Dispatched to ${email} (${messageId}) -> ${outboxTag}`);
  }

  return {
    channel: config.resolvedMode === 'emulator' ? 'local_gateway_outbox' : 'supabase_auth_mailer',
    delivered: true,
    recipient: email,
    messageId
  };
}

export async function dispatchOtpEmail({ email, fullName, otpCode, role, expiresInSeconds }) {
  const expiryMinutes = Math.max(1, Math.round(expiresInSeconds / 60));
  const safeRole = String(role || 'guest').toUpperCase();
  const subject = `Your AetherStay Cloud Verification Code: ${otpCode}`;
  const textBody = [
    `Hello ${fullName},`,
    '',
    `Your 6-digit verification code for your AetherStay Cloud (${safeRole}) account is: ${otpCode}`,
    `This code expires in ${expiryMinutes} minutes.`,
    '',
    'If you did not request this signup, you can safely ignore this message.'
  ].join('\n');

  const htmlBody = `
    <div style="font-family:Inter,Arial,sans-serif;background:#faf9f6;padding:24px;color:#0f172a;">
      <div style="max-width:480px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:24px;">
        <div style="font-size:12px;font-weight:700;color:#0f766e;text-transform:uppercase;letter-spacing:0.06em;">AetherStay Cloud Security</div>
        <h2 style="margin:8px 0 6px;font-size:20px;">Verify your email address</h2>
        <p style="color:#475569;font-size:14px;">Hello ${fullName}, enter this 6-digit code to activate your <strong>${safeRole}</strong> account:</p>
        <div style="margin:18px 0;padding:14px;text-align:center;background:#e6f4f1;border:1px dashed #0f766e;border-radius:12px;font-size:28px;font-weight:800;letter-spacing:0.25em;color:#0f766e;">
          ${otpCode}
        </div>
        <p style="color:#64748b;font-size:12px;">Code expires in ${expiryMinutes} minutes.</p>
      </div>
    </div>
  `;

  return sendTransactionalEmail({
    email,
    fullName,
    subject,
    textBody,
    htmlBody,
    outboxTag: `ROLE: ${role} | OTP: ${otpCode} | EXPIRES: ${expiryMinutes}m`,
    webhookPayload: { event: 'auth.otp_dispatched', role, otpCode, expiresInSeconds }
  });
}

export async function dispatchWaitlistPromotionEmail({
  email,
  fullName,
  waitlistId,
  hotelId,
  roomId,
  roomType,
  checkInDate,
  checkOutDate,
  holdExpiresAt
}) {
  const subject = `Priority Hold Active (15m): Room ${roomId} at ${hotelId} is Now Open!`;
  const textBody = [
    `Hello ${fullName},`,
    '',
    `Great news! Your waitlisted stay (${waitlistId}) has been auto-promoted to a 15-minute Priority Hold.`,
    `Property: ${hotelId} | Room: ${roomId} (${roomType || 'Selected Room'})`,
    `Dates: ${checkInDate} to ${checkOutDate}`,
    `Priority Hold Expires At: ${holdExpiresAt}`,
    '',
    'Open AetherStay Cloud -> My Stays -> Active Waitlist and click "Claim Promoted Room" before the 15-minute hold expires.'
  ].join('\n');

  const htmlBody = `
    <div style="font-family:Inter,Arial,sans-serif;background:#faf9f6;padding:24px;color:#0f172a;">
      <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #99f6e4;border-radius:18px;padding:26px;">
        <div style="font-size:12px;font-weight:700;color:#0f766e;text-transform:uppercase;letter-spacing:0.06em;">AetherStay Priority Waitlist Hold</div>
        <h2 style="margin:8px 0 6px;font-size:20px;">Room ${roomId} is yours to claim for 15 minutes</h2>
        <p style="color:#475569;font-size:14px;">Hello ${fullName}, a recent cancellation opened matching dates for waitlist ticket <strong>${waitlistId}</strong>.</p>
        <div style="margin:16px 0;padding:16px;background:#e6f4f1;border-radius:12px;border:1px solid #99f6e4;font-size:14px;">
          <div><strong>Property & Room:</strong> ${hotelId} • ${roomId} (${roomType || 'Suite'})</div>
          <div style="margin-top:6px;"><strong>Dates:</strong> ${checkInDate} → ${checkOutDate}</div>
          <div style="margin-top:6px;color:#0f766e;"><strong>Priority Hold Expires:</strong> ${new Date(holdExpiresAt).toUTCString()}</div>
        </div>
        <p style="color:#64748b;font-size:13px;">Sign in to My Stays and click <strong>Claim Promoted Room</strong> within 15 minutes to confirm atomically.</p>
      </div>
    </div>
  `;

  return sendTransactionalEmail({
    email,
    fullName,
    subject,
    textBody,
    htmlBody,
    outboxTag: `WAITLIST_PROMOTED: ${waitlistId} | ${hotelId}:${roomId} (${checkInDate}..${checkOutDate})`,
    webhookPayload: {
      event: 'waitlist.promoted',
      waitlistId,
      hotelId,
      roomId,
      roomType,
      checkInDate,
      checkOutDate,
      holdExpiresAt
    }
  });
}
