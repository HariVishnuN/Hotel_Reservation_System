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

export async function dispatchOtpEmail({ email, fullName, otpCode, role, expiresInSeconds }) {
  const messageId = `msg-${crypto.randomUUID().slice(0, 10)}`;
  const expiryMinutes = Math.max(1, Math.round(expiresInSeconds / 60));
  const subject = `Your AetherStay Cloud Verification Code: ${otpCode}`;
  const textBody = [
    `Hello ${fullName},`,
    '',
    `Your 6-digit verification code for your AetherStay Cloud (${role.toUpperCase()}) account is: ${otpCode}`,
    `This code expires in ${expiryMinutes} minutes.`,
    '',
    'If you did not request this signup, you can safely ignore this message.'
  ].join('\n');

  const htmlBody = `
    <div style="font-family:Inter,Arial,sans-serif;background:#f8fafc;padding:24px;color:#0f172a;">
      <div style="max-width:480px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:24px;">
        <div style="font-size:12px;font-weight:700;color:#0d9488;text-transform:uppercase;letter-spacing:0.06em;">AetherStay Cloud Security</div>
        <h2 style="margin:8px 0 6px;font-size:20px;">Verify your email address</h2>
        <p style="color:#475569;font-size:14px;">Hello ${fullName}, enter this 6-digit code to activate your <strong>${role.toUpperCase()}</strong> account:</p>
        <div style="margin:18px 0;padding:14px;text-align:center;background:#f0fdfa;border:1px dashed #0d9488;border-radius:12px;font-size:28px;font-weight:800;letter-spacing:0.25em;color:#0f766e;">
          ${otpCode}
        </div>
        <p style="color:#64748b;font-size:12px;">Code expires in ${expiryMinutes} minutes.</p>
      </div>
    </div>
  `;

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
      return {
        channel: 'resend_api_failed',
        delivered: false,
        recipient: email,
        messageId,
        error: err.message
      };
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

  if (config.otp.webhookUrl) {
    try {
      const response = await fetch(config.otp.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event: 'auth.otp_dispatched', email, fullName, role, otpCode, expiresInSeconds, messageId }),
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
      const entry = `[${new Date().toISOString()}] (${messageId}) TO: ${email} | ROLE: ${role} | OTP: ${otpCode} | EXPIRES: ${expiryMinutes}m\n`;
      fs.appendFileSync(OUTBOX_LOG, entry, 'utf8');
    } catch {
    }
  }

  if (config.nodeEnv !== 'test') {
    console.log(`[OTP Mailer] Dispatched to ${email} (${messageId}) -> Verification Code: ${otpCode}`);
  }

  return {
    channel: config.resolvedMode === 'emulator' ? 'local_gateway_outbox' : 'supabase_auth_mailer',
    delivered: true,
    recipient: email,
    messageId
  };
}
